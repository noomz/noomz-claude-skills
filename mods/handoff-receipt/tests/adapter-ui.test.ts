import { describe, expect, test } from 'claude-code/testing'

import { ClaudeAdapter, type Host } from '../adapter/claude-code'
import { segmentHash } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import { trace } from '../core/reader'
import { readChain, verify } from '../core/verify'

const ROOT = '/state/handoff-receipt'
const HOME = '/home/p'
const S = 'S1'

function setup(over: Partial<Host> = {}) {
  const port = new MemoryPort()
  const written: Record<string, unknown>[] = []
  const notices: string[] = []
  const a = new ClaudeAdapter({ port, root: ROOT, home: HOME, vars: { HOME }, now: () => Date.parse('2026-12-11T00:00:00Z'), beatMs: 0, ledger: r => written.push(r), notice: c => notices.push(c.name), ...over })
  a.start({ session: S, cwd: '/ws', root: '/ws' })
  a.classicSessionStart({ session_id: S, source: 'startup', cwd: '/ws', transcript_path: '/cfg/S1.jsonl' })
  return { port, a, written, notices }
}
const text = (s: string) => [{ type: 'text', text: s }]
const prompt = (uuid: string, s: string) => ({ message: { type: 'user', role: 'user', content: text(s) }, door: 'prompt', origin: { kind: 'composer' }, uuid })
function call(a: ClaudeAdapter, n: number, tool: string, input: Record<string, unknown>, out: string) {
  const id = 't' + n
  a.append({ message: { type: 'assistant', role: 'assistant', content: [...text('calling'), { type: 'tool_use', id, name: tool, input }] }, door: 'response', origin: { kind: 'model' }, uuid: 'r' + n })
  a.toolCall({ tool, input, tool_use_id: id })
  a.toolCheck({ tool_use_id: id }, { decision: 'allow' })
  a.toolDone({ tool_use_id: id, tool_name: tool, tool_input: input, tool_response: out })
}
async function chain(port: MemoryPort) {
  const dirs = await port.list(ROOT + '/claude-code/' + S)
  expect(dirs.length).toBe(1)
  const dir = ROOT + '/claude-code/' + S + '/' + dirs[0]
  return { dir, receipts: (await readChain(port, dir)).receipts }
}

describe('ledger feed (I.ui)', () => {
  test('every written receipt of the chain reaches the ledger; stats count them', async () => {
    const { port, a, written } = setup()
    a.append(prompt('p1', 'hi'))
    call(a, 1, 'Bash', { command: 'ls' }, 'files')
    await a.drain()
    const { receipts } = await chain(port)
    expect(written.map(r => r.seq)).toEqual(receipts.map(r => r.seq))
    expect(a.stats()).toEqual({ receipts: receipts.length, warns: 0, pins: 0 })
  })
  test('a warn counts while it stands; a muted warn neither shows nor counts (V27)', async () => {
    const run = async (mute: string[]) => {
      const port = new MemoryPort()
      await port.write(ROOT + '/config.json', JSON.stringify({ mute }))
      const s = setup({ port })
      s.a.append(prompt('p1', 'x'))
      call(s.a, 1, 'WebFetch', { url: 'https://e.test', prompt: 'p' }, 'page')
      const path = HOME + '/.claude/projects/-ws/memory/note.md'
      call(s.a, 2, 'Write', { file_path: path, content: 'one' }, 'ok')
      call(s.a, 3, 'Write', { file_path: path, content: 'two' }, 'ok')
      await s.a.drain()
      return s
    }
    const shown = await run([])
    expect(shown.notices.filter(n => n === 'memory.taint')).toEqual(['memory.taint'])
    expect(shown.a.stats().warns).toBe(1)
    const muted = await run(['memory.taint'])
    expect(muted.notices).not.toContain('memory.taint')
    expect(muted.a.stats().warns).toBe(0)
  })
})

describe('/receipts unpin and restore (I.pin, V23)', () => {
  const PROMPT = 'do the work\nreceipt-pin: never push to main\n  receipt-pin: ask before rm'
  test('unpin writes one session receipt by the person with the drop op; the default trace target stays the action', async () => {
    const { port, a } = setup()
    a.append(prompt('p1', PROMPT))
    call(a, 1, 'Bash', { command: 'ls' }, 'files')
    await a.drain()
    expect(a.pinsList().map(p => p.text)).toEqual(['never push to main', 'ask before rm'])
    const before = await trace(port, ROOT, (await chain(port)).dir)
    expect(await a.unpin(9)).toContain('no pin 9')
    expect(await a.unpin(1)).toBe('unpinned 1: never push to main')
    await a.drain()
    const { dir, receipts } = await chain(port)
    const last = receipts[receipts.length - 1]!
    const pin = a.pinsList()
    expect(pin.map(p => p.text)).toEqual(['ask before rm'])
    expect(last).toMatchObject({ handoff: 'session', actor: 'person', principal: 'person', meta: { unpin: true } })
    expect((last.pinned as { op: string; pin: string }[])[0]!.op).toBe('drop')
    expect((last.pinned as { op: string; pin: string }[])[0]!.pin.endsWith(':2')).toBe(true)
    const after = await trace(port, ROOT, dir)
    expect(after.target).toEqual(before.target)
    expect((await verify(port, dir)).integrity).toEqual({ status: 'intact' })
  })
  test('restore: one context-assembly receipt (tap receipts.restore) with msg:<uuid>; its own appended row gets no second receipt', async () => {
    const { port, a } = setup()
    a.append(prompt('p1', PROMPT))
    await a.drain()
    const r = (await a.restoreBlock())!
    expect(r.text).toBe('Pinned rules (restored by handoff-receipt):\nnever push to main\nask before rm')
    // The row comes back through the mod's own session.append hook first, then the uuid lands.
    a.append({ message: { type: 'user', role: 'user', content: text(r.text) }, door: 'plugin', origin: { kind: 'plugin' }, uuid: 'R1' })
    a.restored('R1', r)
    await a.drain()
    const { receipts } = await chain(port)
    const hash = await segmentHash([{ t: 'text', s: r.text }])
    const holding = receipts.filter(x => JSON.stringify(x.out ?? []).includes(hash))
    expect(holding.length).toBe(1)
    expect(holding[0]).toMatchObject({ handoff: 'context assembly', actor: 'plugin:handoff-receipt', principal: 'person', meta: { tap: 'receipts.restore' } })
    expect((holding[0]!.out as { ref: string }[])[0]!.ref).toBe('msg:R1')
    expect((holding[0]!.pinned as { op: string }[]).map(o => o.op)).toEqual(['restore', 'restore'])
    expect(JSON.stringify(receipts).includes('Pinned rules')).toBe(false)
  })
  test('a refused append records nothing', async () => {
    const { port, a } = setup()
    a.append(prompt('p1', PROMPT))
    await a.drain()
    const n = (await chain(port)).receipts.length
    a.restored(undefined, (await a.restoreBlock())!)
    await a.drain()
    expect((await chain(port)).receipts.length).toBe(n)
  })
  test('nothing pinned: nothing to restore', async () => {
    const { a } = setup()
    expect(await a.restoreBlock()).toBe(undefined)
  })
})
