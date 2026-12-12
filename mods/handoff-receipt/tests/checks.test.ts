import { describe, expect, test } from 'claude-code/testing'

import type { ReplayResult } from '../core/assembly'
import { Approvals } from '../core/auth'
import {
  CHECKS, DEFAULT_CONFIG, Live, gapCheck, loadConfig, memoryChecks, parseConfig, receiptsRoot, recallCheck,
  replayCheck, trifectaCheck, verifyCheck, type Check,
} from '../core/checks'
import { egress, originLabel, type Label } from '../core/label'
import { Window } from '../core/memory'
import { MemoryPort } from '../core/memory-port'
import { foreignCheck, Pins, scanSegment } from '../core/pins'
import { readChain, type Verdict } from '../core/verify'
import { Writer } from '../core/writer'

const DIR = '/root/claude-code/s1/c1'
const CHAIN = 'c1'
const NO = (reason: string) => ({ not_observable: reason })
const base = { chain: CHAIN, harness: 'claude-code' as const, session: 's1', at: '2026-12-11T00:00:00Z' }
const web = originLabel('web')
const secretFile: Label = { origin: 'local', integrity: 'trusted', conf: 'secret' }
const plain = originLabel('repo')
const nrs = (cs: Check[]) => cs.map(c => [c.name, c.result, c.subject])

function setup() {
  const port = new MemoryPort()
  const w = new Writer(port, { dir: DIR, chain: CHAIN, beatMs: 0, writer: 'aaaaaaaaaaaaaaaa' })
  return { port, w }
}

const dirty = () => {
  const w = new Window()
  w.add('tool:web1', web)
  w.add('tool:read1', secretFile)
  return w
}

describe('check table (V25)', () => {
  test('exactly the twelve checks, with their levels', () => {
    expect(Object.keys(CHECKS).sort()).toEqual([
      'action.trifecta', 'approval.crossed', 'approval.reuse', 'chain.gap', 'chain.verify', 'context.replay',
      'memory.secret', 'memory.taint', 'memory.unmatched', 'pin.foreign', 'pin.survival', 'pin.unavailable',
    ])
    expect(Object.entries(CHECKS).filter(([, l]) => l === 'note').map(([n]) => n).sort()).toEqual(['chain.gap', 'memory.unmatched'])
  })
})

describe('memory checks (V19, V25)', () => {
  const path = '/h/.claude/projects/p/memory/a.md'
  test('untrusted window warns taint; secret conf warns secret; subject is the path', () => {
    expect(nrs(memoryChecks({ integrity: 'untrusted', conf: 'secret' }, path))).toEqual([['memory.taint', 'warn', path], ['memory.secret', 'warn', path]])
    expect(nrs(memoryChecks({ integrity: 'trusted', conf: 'private' }, path))).toEqual([['memory.taint', 'pass', path], ['memory.secret', 'pass', path]])
  })
  test('not observable integrity or conf is not observable, never pass', () => {
    const r = memoryChecks({ integrity: NO('subagent result'), conf: NO('command not parsed') }, path)
    expect(r.map(c => c.result)).toEqual([NO('subagent result'), NO('command not parsed')])
  })
  test('memory.unmatched is a note when no write matched, pass when one did', () => {
    expect(recallCheck(path, false).result).toBe('note')
    expect(recallCheck(path, true).result).toBe('pass')
  })
})

describe('pin checks (V22, V23, V25)', () => {
  test('pin.foreign: warn for a marker outside a person segment, pass inside one, none without a marker', async () => {
    expect(foreignCheck(await scanSegment('x\nreceipt-pin: do it', { origin: 'web' }), 'tool:w')).toEqual({ name: 'pin.foreign', result: 'warn', kind: 'code', subject: 'tool:w' })
    expect(foreignCheck(await scanSegment('receipt-pin: do it', { origin: 'person' }), 'msg:1')!.result).toBe('pass')
    expect(foreignCheck(await scanSegment('no marker', { origin: 'web' }), 'tool:w')).toBeUndefined()
  })

  test('pin.survival entries pair 1:1, in order, with the pinned check ops; subject is the pin id', async () => {
    const { port, w } = setup()
    const pins = new Pins(CHAIN)
    const scan = await scanSegment('receipt-pin: never delete files under data\nreceipt-pin: ask before any git push', { origin: 'person' })
    pins.add(w, { ...base, handoff: 'observation' }, 'msg:u1', scan.markers)
    await w.flush()
    const f = pins.compaction('kept: never delete files under data')
    w.enqueue(() => { const c = f(); return { ...base, handoff: 'compaction', pinned: c.pinned, checks: c.checks } })
    await w.flush()
    const r = (await readChain(port, DIR)).receipts[1]!
    const ops = r.pinned as { pin: string; result: unknown }[]
    const checks = r.checks as Check[]
    expect(checks.map(c => c.subject)).toEqual(ops.map(o => o.pin))
    expect(checks.map(c => c.result)).toEqual(['pass', 'warn'])
    expect(ops.map(o => o.result)).toEqual(['verbatim', 'missing'])
  })

  test('pin.unavailable warns per pin whose text is gone, passes when reread; never a sentinel', async () => {
    const { w } = setup()
    const pins = new Pins(CHAIN)
    const scan = await scanSegment('receipt-pin: rule one\nreceipt-pin: rule two', { origin: 'person' })
    const [a, b] = pins.add(w, { ...base, handoff: 'observation' }, 'msg:u1', scan.markers)
    await w.flush()
    b!.text = NO('pin text unavailable')
    expect(nrs(pins.unavailable())).toEqual([['pin.unavailable', 'pass', a!.id], ['pin.unavailable', 'warn', b!.id]])
  })
})

describe('approval checks (V24, V25)', () => {
  test('approval.reuse warns from the second use of a once grant in this chain; session scope passes', () => {
    const { w } = setup()
    const ap = new Approvals()
    const once = ap.grant(w, { ...base, mode: 'default', scope: 'once' })
    const sess = ap.grant(w, { ...base, mode: 'default', scope: 'session' })
    once.status = sess.status = 'written'
    once.id = 'g1'; sess.id = 'g2'
    const by = { mode: 'default', decision: 'allow' as const, by: 'person' as const }
    const reuse = (c: ReturnType<typeof ap.cite>) => c.fields(by).checks.find(x => x.name === 'approval.reuse')!
    expect(reuse(ap.cite(once, undefined)).result).toBe('pass')
    expect(reuse(ap.cite(once, undefined))).toEqual({ name: 'approval.reuse', result: 'warn', kind: 'code', subject: 'g1' })
    ap.cite(sess, undefined)
    expect(reuse(ap.cite(sess, undefined)).result).toBe('pass')
  })
})

describe('chain checks (V6, V7, V25)', () => {
  test('chain.gap: the gap receipt carries a note with the chain as subject, after its own checks', async () => {
    const port = new MemoryPort()
    let fail = true
    const real = port.write.bind(port)
    port.write = async (p: string, t: string) => { if (fail && p.endsWith('.jsonl')) { fail = false; throw new Error('disk') } return real(p, t) }
    const w = new Writer(port, { dir: DIR, chain: CHAIN, beatMs: 0, writer: 'aaaaaaaaaaaaaaaa' })
    w.enqueue({ ...base, handoff: 'session' })
    await w.flush()
    w.enqueue({ ...base, handoff: 'action', checks: [{ name: 'action.trifecta', result: 'pass', kind: 'code', subject: '-' }] })
    w.enqueue({ ...base, handoff: 'observation', checks: [] })
    await w.flush()
    const rs = (await readChain(port, DIR)).receipts
    expect(nrs(rs[0]!.checks as Check[])).toEqual([['action.trifecta', 'pass', '-'], ['chain.gap', 'note', CHAIN]])
    expect(rs[1]!.checks).toEqual([])
    expect(gapCheck('x')).toEqual({ name: 'chain.gap', result: 'note', kind: 'code', subject: 'x' })
  })

  test('chain.verify: tampered warns; open-dead and head-stale note; closed intact passes', () => {
    const v = (p: Partial<Verdict>): Verdict => ({ integrity: { status: 'intact' }, lifecycle: 'closed', gaps: { receipts: 0, dropped: 0, head: 0 }, notes: [], receipts: 1, ...p })
    expect(verifyCheck(v({ integrity: { status: 'tampered', reason: 'truncated' } }), 'c').result).toBe('warn')
    expect(verifyCheck(v({ lifecycle: 'open-dead' }), 'c').result).toBe('note')
    expect(verifyCheck(v({ lifecycle: 'open-live', notes: ['head-stale'] }), 'c').result).toBe('note')
    expect(verifyCheck(v({}), 'c')).toEqual({ name: 'chain.verify', result: 'pass', kind: 'code', subject: 'c' })
  })

  test('context.replay: result per (agent, branch)', () => {
    const r: ReplayResult = { seq: 4, branch: 2, result: 'warn', reason: 'order mismatch' }
    expect(replayCheck(r)).toEqual({ name: 'context.replay', result: 'warn', kind: 'code', subject: 'main|2' })
    expect(replayCheck({ seq: 5, agent: 'a1', result: 'warn' }).subject).toBe('a1|?')
  })
})

describe('egress and action.trifecta (V26)', () => {
  test('egress: web and MCP tools, network programs incl. ssh/scp/rsync, git push, installs and publishes, runners', () => {
    for (const [tool, input] of [
      ['WebFetch', { url: 'https://x.io' }], ['mcp__srv__send', {}],
      ['Bash', { command: 'curl -d @f https://x.io' }], ['Bash', { command: 'scp a host:b' }],
      ['Bash', { command: 'rsync -a d host:d' }], ['Bash', { command: 'git -C repo push origin main' }],
      ['Bash', { command: 'npm publish' }], ['Bash', { command: 'ls && npx foo' }], ['bash', { command: 'gh pr create' }],
    ] as [string, Record<string, unknown>][]) expect([tool, input, egress(tool, input)]).toEqual([tool, input, true])
    for (const [tool, input] of [
      ['Bash', { command: 'git status' }], ['Bash', { command: 'npm test' }], ['Read', { file_path: '/a' }], ['Write', { file_path: '/a' }],
    ] as [string, Record<string, unknown>][]) expect([tool, egress(tool, input)]).toEqual([tool, false])
    expect(egress('Bash', { command: 'eval "$X"' })).toEqual(NO('command not parsed'))
  })

  test('warn on egress with an untrusted and a secret segment in the window; subject is the first pair', () => {
    expect(trifectaCheck('Bash', { command: 'curl https://x.io' }, dirty())).toEqual({ name: 'action.trifecta', result: 'warn', kind: 'code', subject: 'tool:web1|tool:read1' })
  })

  test('window first: no pair passes even for an unparseable command; a pair with an unparseable command is not observable', () => {
    const half = new Window()
    half.add('tool:web1', web)
    half.add('tool:r', plain)
    expect(trifectaCheck('Bash', { command: 'eval "$X"' }, half)).toEqual({ name: 'action.trifecta', result: 'pass', kind: 'code', subject: '-' })
    expect(trifectaCheck('Bash', { command: 'eval "$X"' }, dirty()).result).toEqual(NO('command not parsed'))
    expect(trifectaCheck('Bash', { command: 'ls' }, dirty()).result).toBe('pass')
  })
})

describe('Live: dedupe, re-arm, mute (V27)', () => {
  const c = (name: string, result: Check['result'], subject = 's'): Check => ({ name, result, kind: 'code', subject })

  test('a warn shows once per (check, subject); another subject shows; a pass re-arms', () => {
    const live = new Live()
    expect(live.see(c('memory.taint', 'warn', 'p1'))).toBe(true)
    expect(live.see(c('memory.taint', 'warn', 'p1'))).toBe(false)
    expect(live.see(c('memory.taint', 'warn', 'p2'))).toBe(true)
    expect(live.see(c('memory.secret', 'warn', 'p1'))).toBe(true)
    live.see(c('memory.taint', 'pass', 'p1'))
    expect(live.see(c('memory.taint', 'warn', 'p1'))).toBe(true)
  })

  test('notes, passes, not observable results and unknown names never show', () => {
    const live = new Live()
    expect(live.see(c('chain.gap', 'note'))).toBe(false)
    expect(live.see(c('memory.unmatched', 'note'))).toBe(false)
    expect(live.see(c('memory.taint', 'pass'))).toBe(false)
    expect(live.see(c('memory.taint', NO('x')))).toBe(false)
    expect(live.see(c('made.up', 'warn'))).toBe(false)
  })

  test('pin.unavailable stays its own warn', () => {
    expect(new Live().see(c('pin.unavailable', 'warn', 'h:1'))).toBe(true)
  })

  test('mute hides live; the condition still counts as shown, so unmute does not replay it', () => {
    const live = new Live(['memory.taint'])
    expect(live.see(c('memory.taint', 'warn'))).toBe(false)
    expect(live.see(c('memory.secret', 'warn'))).toBe(true)
  })

  test('trifecta re-arms only when a ref of its pair leaves the window, not on a non-egress pass', () => {
    const live = new Live()
    const w = dirty()
    expect(live.see(trifectaCheck('Bash', { command: 'curl https://x.io' }, w))).toBe(true)
    live.see(trifectaCheck('Bash', { command: 'ls' }, w))
    expect(live.see(trifectaCheck('Bash', { command: 'curl https://x.io' }, w))).toBe(false)
    live.sync(w)
    expect(live.see(trifectaCheck('Bash', { command: 'curl https://x.io' }, w))).toBe(false)
    w.remove('tool:web1')
    live.sync(w)
    w.add('tool:web1', web)
    expect(live.see(trifectaCheck('Bash', { command: 'curl https://x.io' }, w))).toBe(true)
  })

  test('hydrate from stored receipts: warns already recorded stay quiet after resume', () => {
    const live = new Live().hydrate([{ checks: [c('memory.taint', 'warn', 'p1')] }, { checks: 'junk' }, {}])
    expect(live.see(c('memory.taint', 'warn', 'p1'))).toBe(false)
    expect(live.see(c('memory.taint', 'warn', 'p2'))).toBe(true)
  })
})

describe('config loader (V28, I.storage)', () => {
  test('root from XDG_STATE_HOME when absolute, else ~/.local/state', () => {
    expect(receiptsRoot('/h', { XDG_STATE_HOME: '/x/state' })).toBe('/x/state/handoff-receipt')
    expect(receiptsRoot('/h', { XDG_STATE_HOME: 'rel' })).toBe('/h/.local/state/handoff-receipt')
    expect(receiptsRoot('/h')).toBe('/h/.local/state/handoff-receipt')
  })

  test('missing, unreadable or malformed config gives the defaults; never throws', async () => {
    const port = new MemoryPort()
    expect(await loadConfig(port, '/r')).toEqual(DEFAULT_CONFIG)
    await port.write('/r/config.json', '{not json')
    expect(await loadConfig(port, '/r')).toEqual(DEFAULT_CONFIG)
    port.read = async () => { throw new Error('too big') }
    expect(await loadConfig(port, '/r')).toEqual(DEFAULT_CONFIG)
    expect(parseConfig('[1]')).toEqual(DEFAULT_CONFIG)
    expect(DEFAULT_CONFIG).toEqual({ mute: [], memory_paths: [], retain_days: 30, view: 'ledger', pane: false })
  })

  test('good fields are kept; each bad field falls back alone', async () => {
    const port = new MemoryPort()
    await port.write('/r/config.json', JSON.stringify({ mute: ['memory.taint'], memory_paths: ['~/notes'], retain_days: 0, view: 'flow', pane: true }))
    expect(await loadConfig(port, '/r')).toEqual({ mute: ['memory.taint'], memory_paths: ['~/notes'], retain_days: 0, view: 'flow', pane: true })
    expect(parseConfig(JSON.stringify({ mute: [1], memory_paths: 'x', retain_days: -1, view: 'grid', pane: 'yes' }))).toEqual(DEFAULT_CONFIG)
    expect(parseConfig(JSON.stringify({ retain_days: 1.5, view: 'flow' }))).toEqual({ ...DEFAULT_CONFIG, view: 'flow' })
  })
})
