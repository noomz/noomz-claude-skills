import { describe, expect, test } from 'claude-code/testing'

import { Assembler } from '../core/assembly'
import { segmentHash } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import { indexRoot, log, MAX_DEPTH, prune, trace, type TraceStep } from '../core/reader'
import { rollbackReceipt } from '../core/rollback'
import { chainDir, notObservable, openReceipt, type Coverage, type Harness } from '../core/session'
import { Writer, type ReceiptBody } from '../core/writer'

const ROOT = 'root'
const AT = '2026-12-11T00:00:00Z'
const coverage = (): Coverage => ({
  observation: { status: 'observable' },
  'context assembly': { status: 'partly', reason: 'sections' },
  compaction: { status: 'observable' },
  'memory write': { status: 'partly', reason: 'file tools only' },
  consolidation: { status: 'not_observable', reason: 'no consolidation event' },
  action: { status: 'observable' },
  rollback: { status: 'observable' },
  delegation: { status: 'partly', reason: 'child side not linked' },
})
const h = (s: string) => segmentHash([{ t: 'text', s }])
const lab = (origin: string, integrity = 'trusted', conf = 'private') => ({ origin, integrity, conf })
const seg = async (ref: string, text: string, origin = 'model') => ({ ref, hash: await h(text), label: lab(origin) })
const hex = (c: string) => c.repeat(32)

type Opts = { harness?: Harness; session?: string; from?: { chain: string; seq: unknown; reason: string }; parent?: unknown; now?: () => number }

/** A chain on a MemoryPort: open receipt first, then body() receipts. */
function chain(port: MemoryPort, id: string, o: Opts = {}) {
  const harness = o.harness ?? 'claude-code'
  const session = o.session ?? 's1'
  const dir = chainDir(ROOT, harness, session, id)
  const w = new Writer(port, { dir, chain: id, beatMs: 0, now: o.now ?? (() => 0) })
  const open = openReceipt({ chain: id, harness, session, at: AT, coverage: coverage() }) as ReceiptBody
  const meta = open.meta as Record<string, unknown>
  if (o.from) meta.from = o.from
  if (o.parent) meta.parent = o.parent
  w.enqueue(open)
  const body = (r: ReceiptBody): ReceiptBody => ({ v: 1, chain: id, at: AT, harness, session, in: [], out: [], checks: [], pinned: [], meta: {}, ...r })
  return {
    dir, w,
    add: (r: ReceiptBody) => w.enqueue(body(r)),
    obs: (out: unknown[], extra: ReceiptBody = {}) => w.enqueue(body({ handoff: 'observation', from: 'environment', to: 'working context', actor: 'harness', out, ...extra })),
    act: (inn: unknown[], extra: ReceiptBody = {}) => w.enqueue(body({ handoff: 'action', from: 'working context', to: 'environment', actor: 'model', in: inn, ...extra })),
    step: (inn: unknown[], out: unknown[], extra: ReceiptBody = {}) => w.enqueue(body({ handoff: 'context assembly', from: 'session history', to: 'working context', actor: 'harness', in: inn, out, ...extra })),
  }
}
const warnCheck = (name: string, subject: string) => ({ name, result: 'warn', kind: 'code', subject })
const roundTrip = (x: unknown) => expect(JSON.parse(JSON.stringify(x))).toStrictEqual(x)
const shape = (s: TraceStep) => [s.chain.slice(0, 2), s.seq, s.ref, s.parent, s.rewrite]

describe('StoragePort.list (I.port)', () => {
  test('MemoryPort lists files and directories directly inside dir', async () => {
    const p = new MemoryPort()
    await p.write('r/a/x.jsonl', '')
    await p.write('r/a/b/c/y.jsonl', '')
    await p.write('r/a/d/z', '')
    expect(await p.list('r/a')).toEqual(['b', 'd', 'x.jsonl'])
    expect(await p.list('r')).toEqual(['a'])
  })

  test('indexRoot finds chains of both harnesses, pi no-session included, and skips config.json', async () => {
    const port = new MemoryPort()
    await port.write(ROOT + '/config.json', '{}')
    const a = chain(port, hex('a'))
    const b = chain(port, hex('b'), { harness: 'pi', session: 'no-session' })
    await Promise.all([a.w.flush(), b.w.flush()])
    const idx = await indexRoot(port, ROOT)
    expect([...idx.keys()].sort()).toEqual([hex('a'), hex('b')])
    expect(idx.get(hex('b'))).toEqual({ chain: hex('b'), harness: 'pi', session: 'no-session', dir: ROOT + '/pi/no-session/' + hex('b') })
  })
})

describe('trace (V29, I.trace)', () => {
  test('action back to a web origin: one step, an origin end, JSON-safe', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const web = await seg('tool:w', 'page', 'web')
    c.obs([web])
    c.act([web], { checks: [warnCheck('action.trifecta', 'tool:w|file:/k')] })
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.target).toMatchObject({ chain: hex('a'), seq: 2, handoff: 'action' })
    expect(t.steps.map(shape)).toEqual([['aa', 1, 'tool:w', -1, false]])
    expect(t.steps[0]!).toMatchObject({ in: 'tool:w', handoff: 'observation', actor: 'harness', label: lab('web'), rolledBack: false })
    expect(t.ends).toEqual([{ reason: 'origin', parent: 0, ref: 'tool:w' }])
    roundTrip(t)
  })

  test('a model segment is walked through to its sources; a tool with no in is an origin', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const res = await seg('tool:r', 'result', 'tool:Read')
    const msg = await seg('msg:m', 'reply')
    c.obs([res])
    c.step([res], [msg], { actor: 'model' })
    c.act([msg])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.map(shape)).toEqual([['aa', 2, 'msg:m', -1, false], ['aa', 1, 'tool:r', 0, false]])
    expect(t.ends).toEqual([{ reason: 'origin', parent: 1, ref: 'tool:r' }])
  })

  test('same ref, different hash is a rewrite; a recorded rewrite passes through', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const before = await seg('tool:b', 'rm -rf x', 'tool:Bash')
    const after = await seg('tool:b', 'rm -rf y', 'tool:Bash')
    c.obs([before])
    c.act([after])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.map(shape)).toEqual([['aa', 1, 'tool:b', -1, true]])

    const port2 = new MemoryPort()
    const d = chain(port2, hex('a'))
    d.obs([before])
    d.step([before], [after], { actor: 'plugin:rtk' })
    d.act([after])
    await d.w.flush()
    const t2 = await trace(port2, ROOT, d.dir)
    expect(t2.steps.map(shape)).toEqual([['aa', 2, 'tool:b', -1, false], ['aa', 1, 'tool:b', 0, false]])
    expect(t2.steps[0]!.actor).toBe('plugin:rtk')
  })

  test('eq aliases match both ways; containment matches and is never a rewrite', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    c.obs([await seg('entry:9', 'out', 'web')], { meta: { aliases: [{ eq: ['entry:9', 'tool:9'] }] } })
    c.obs([await seg('msg:Y', 'whole message', 'web')], { meta: { aliases: [{ part: 'tool:X', of: 'msg:Y' }] } })
    c.act([await seg('tool:9', 'other text'), await seg('tool:X', 'part text')])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.map(s => [s.in, s.ref, s.rewrite])).toEqual([['tool:9', 'entry:9', true], ['tool:X', 'msg:Y', false]])
  })

  test('no source and a not observable in item end not observable', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    c.act([await seg('tool:ghost', 'x'), notObservable('input not seen')])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps).toEqual([])
    expect(t.ends).toEqual([
      { reason: 'not observable', parent: -1, ref: 'tool:ghost' },
      { reason: 'not observable', parent: -1, ref: { not_observable: 'input not seen' } },
    ])
  })

  test('a non-origin segment whose receipt has no in ends not observable, never origin (C10)', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const m = await seg('msg:m', 'reply', 'model')
    c.step([], [m], { actor: 'model' })
    c.act([m])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.length).toBe(1)
    expect(t.ends).toEqual([{ reason: 'not observable', parent: 0, ref: 'msg:m' }])
  })

  test('a subagent result ends child chain not linked (V30)', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const sub = { ref: 'tool:agent', hash: await h('summary'), label: { origin: 'subagent', integrity: notObservable('child'), conf: 'private' } }
    c.obs([sub], { actor: 'subagent', in: [await seg('msg:prompt', 'do it')] })
    c.act([sub])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.length).toBe(1)
    expect(t.ends).toEqual([{ reason: 'child chain not linked', parent: 0, ref: 'tool:agent' }])
  })

  test('stops at depth 64', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    c.obs([await seg('msg:0', 't0', 'web')])
    for (let i = 1; i < 70; i++) c.step([await seg('msg:' + (i - 1), 't' + (i - 1))], [await seg('msg:' + i, 't' + i)], { actor: 'model' })
    c.act([await seg('msg:69', 't69')])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.length).toBe(MAX_DEPTH)
    expect(t.ends).toEqual([{ reason: 'depth', parent: MAX_DEPTH - 1, ref: 'msg:5' }])
  })

  test('a source reached twice is listed once', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const web = await seg('tool:w', 'page', 'web')
    c.obs([web])
    c.step([web], [await seg('msg:a', 'a')], { actor: 'model' })
    c.step([web], [await seg('msg:b', 'b')], { actor: 'model' })
    c.act([await seg('msg:a', 'a'), await seg('msg:b', 'b')])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.map(s => [s.seq, s.ref])).toEqual([[2, 'msg:a'], [1, 'tool:w'], [3, 'msg:b']])
    expect(t.ends.length).toBe(1)
  })

  test('at a chain start it follows the resume link, only up to the linked seq', async () => {
    const port = new MemoryPort()
    const a = chain(port, hex('a'))
    a.obs([await seg('tool:w', 'page', 'web')])
    a.obs([await seg('tool:w', 'later page', 'web')])
    const b = chain(port, hex('b'), { from: { chain: hex('a'), seq: 1, reason: 'writer live' } })
    b.act([await seg('tool:w', 'page')])
    await Promise.all([a.w.flush(), b.w.flush()])
    const t = await trace(port, ROOT, b.dir)
    expect(t.steps.map(shape)).toEqual([['aa', 1, 'tool:w', -1, false]])
  })

  test('a fork link with no seq is not observable; a missing linked chain is pruned (V28)', async () => {
    const port = new MemoryPort()
    const b = chain(port, hex('b'), { from: { chain: hex('a'), seq: notObservable('no receipts'), reason: 'fork' } })
    b.act([await seg('tool:w', 'x')])
    const c = chain(port, hex('c'), { session: 's2', from: { chain: hex('d'), seq: 4, reason: 'fork' } })
    c.act([await seg('tool:w', 'x'), await seg(hex('e') + '/tool:q', 'y')])
    await Promise.all([b.w.flush(), c.w.flush()])
    expect((await trace(port, ROOT, b.dir)).ends.map(e => e.reason)).toEqual(['not observable'])
    expect((await trace(port, ROOT, c.dir)).ends.map(e => e.reason)).toEqual(['pruned', 'pruned'])
  })

  test('a <chain>/<ref> in segment is looked up in that chain', async () => {
    const port = new MemoryPort()
    const a = chain(port, hex('a'), { session: 'sa' })
    a.obs([await seg('file:/r/a.md', 'doc', 'repo')])
    const b = chain(port, hex('b'))
    b.act([await seg(hex('a') + '/file:/r/a.md', 'doc')])
    await Promise.all([a.w.flush(), b.w.flush()])
    const t = await trace(port, ROOT, b.dir)
    expect(t.steps.map(shape)).toEqual([['aa', 1, 'file:/r/a.md', -1, false]])
    expect(t.ends[0]!.reason).toBe('origin')
  })

  test('segments a rollback dropped are marked rolledBack (V12)', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const a = await seg('msg:a', 'a', 'person')
    const b = await seg('msg:b', 'b', 'person')
    c.obs([a])
    c.obs([b])
    c.w.enqueue(await rollbackReceipt({ chain: hex('a'), harness: 'claude-code', session: 's1', at: AT, source: 'session.load', kept: ['msg:a'], dropped: 1, actor: 'person' }))
    c.w.enqueue(await new Assembler({ tap: 'prompt.context' }).next([{ ref: 'msg:a', hash: a.hash }], { v: 1, chain: hex('a'), at: AT, harness: 'claude-code', session: 's1', in: [], out: [], checks: [], pinned: [] }))
    c.act([a, b])
    await c.w.flush()
    const t = await trace(port, ROOT, c.dir)
    expect(t.steps.map(s => [s.ref, s.rolledBack])).toEqual([['msg:a', false], ['msg:b', true]])
  })

  test('a later rollback that keeps a dropped segment unmarks it (V12, per rollback)', async () => {
    const port = new MemoryPort()
    const c = chain(port, hex('a'))
    const a = await seg('msg:a', 'a', 'person')
    const b = await seg('msg:b', 'b', 'person')
    const base = { v: 1, chain: hex('a'), at: AT, harness: 'claude-code', session: 's1', in: [], out: [], checks: [], pinned: [] }
    const rb = (kept: typeof a[]) => rollbackReceipt({ chain: hex('a'), harness: 'claude-code', session: 's1', at: AT, source: 'tree', kept: kept.map(k => k.ref), dropped: 1, actor: 'person' })
    const asm = new Assembler({ tap: 'prompt.context' })
    c.obs([a])
    c.obs([b])
    c.w.enqueue(await rb([a]))
    asm.reset()
    c.w.enqueue(await asm.next([{ ref: 'msg:a', hash: a.hash }], base))
    c.act([b])
    c.w.enqueue(await rb([a, b]))
    asm.reset()
    c.w.enqueue(await asm.next([a, b].map(s => ({ ref: s.ref, hash: s.hash })), base))
    c.act([b])
    await c.w.flush()
    expect((await trace(port, ROOT, c.dir, 5)).steps.map(s => [s.ref, s.rolledBack])).toEqual([['msg:b', true]])
    expect((await trace(port, ROOT, c.dir, 8)).steps.map(s => [s.ref, s.rolledBack])).toEqual([['msg:b', false]])
  })

  describe('targets (I.command)', () => {
    async function setup() {
      const port = new MemoryPort()
      const c = chain(port, hex('a'))
      let grantId = ''
      c.obs([await seg('tool:w', 'page', 'web')])
      c.act([await seg('tool:w', 'page')], { checks: [warnCheck('memory.taint', 'file:/m.md')] })
      c.w.enqueue({ v: 1, chain: hex('a'), at: AT, harness: 'claude-code', session: 's1', handoff: 'action', actor: 'person', in: [], out: [], checks: [], meta: { grant: { scope: 'once', ref: 'tool:t' } } }, { sealed: (_s, hash) => { grantId = hash } })
      c.act([await seg('tool:t', 'cmd', 'model')])
      c.w.enqueue({ v: 1, chain: hex('a'), at: AT, harness: 'claude-code', session: 's1', handoff: 'action', actor: 'person', in: [], out: [], checks: [], meta: { grant: { scope: 'once', ref: 'tool:z' } } })
      await c.w.flush()
      return { port, dir: c.dir, grantId }
    }
    const seqOf = (t: Awaited<ReturnType<typeof trace>>) => (t.target as { seq: number }).seq

    test('default: latest warned action, never a grant receipt', async () => {
      const { port, dir } = await setup()
      expect(seqOf(await trace(port, ROOT, dir))).toBe(2)
    })
    test('seq as number or digits, tool ref, approval id, warning', async () => {
      const { port, dir, grantId } = await setup()
      expect(seqOf(await trace(port, ROOT, dir, 1))).toBe(1)
      expect(seqOf(await trace(port, ROOT, dir, '4'))).toBe(4)
      expect(seqOf(await trace(port, ROOT, dir, 'tool:t'))).toBe(4)
      expect(seqOf(await trace(port, ROOT, dir, grantId))).toBe(3)
      expect(seqOf(await trace(port, ROOT, dir, 'memory.taint:file:/m.md'))).toBe(2)
      expect(seqOf(await trace(port, ROOT, dir, 'memory.taint'))).toBe(2)
    })
    test('an unknown target or a chain with no action is not observable', async () => {
      const { port, dir } = await setup()
      expect((await trace(port, ROOT, dir, 'pin.foreign:x')).target).toEqual({ not_observable: 'target not found' })
      const p2 = new MemoryPort()
      const c = chain(p2, hex('a'))
      await c.w.flush()
      const t = await trace(p2, ROOT, c.dir)
      expect(t).toEqual({ target: { not_observable: 'no action receipt' }, steps: [], ends: [] })
    })
    test('with no warned action the default is the latest action', async () => {
      const port = new MemoryPort()
      const c = chain(port, hex('a'))
      c.act([])
      c.act([])
      await c.w.flush()
      expect(seqOf(await trace(port, ROOT, c.dir))).toBe(2)
    })
  })
})

describe('log (V31, V24, V30)', () => {
  async function setup() {
    const port = new MemoryPort()
    const now = () => 1_000_000
    const a = chain(port, hex('a'), { now })
    const id = hex('f').repeat(2)
    a.act([], { auth: { approval: { id, scope: 'once', uses: 1 } }, checks: [warnCheck('memory.taint', 'file:/m.md')] })
    a.act([], { checks: [warnCheck('memory.taint', 'file:/m.md'), warnCheck('action.trifecta', 'u|s'), { name: 'chain.gap', result: 'note', kind: 'code', subject: hex('a') }, { name: 'pin.unavailable', result: notObservable('x'), kind: 'code', subject: 'p' }] })
    a.add({ handoff: 'context assembly', meta: { tap: 'prompt.context', full: true, ops: [], order: '0'.repeat(64) } })
    const b = chain(port, hex('b'), { from: { chain: hex('a'), seq: 3, reason: 'writer live' }, now })
    b.act([], { auth: { approval: { id, scope: 'once', uses: 1 } } })
    const child = chain(port, hex('c'), { harness: 'pi', session: 'p1', parent: { harness: 'claude-code', session: 's1' }, now })
    const other = chain(port, hex('d'), { session: 's9', now })
    await Promise.all([a.w.flush(), b.w.flush(), child.w.flush(), other.w.flush()])
    return { port, a, b, id }
  }

  test('verdicts, repeated warns, notes, muted, approvals summed across linked chains, children', async () => {
    const { port, b, id } = await setup()
    const l = await log(port, ROOT, b.dir, { mute: ['action.trifecta'] }, { now: () => 1_000_000 })
    expect(l.chains.map(c => [c.chain, c.verdict.integrity.status, c.verdict.lifecycle])).toEqual([[hex('b'), 'intact', 'open-live'], [hex('a'), 'intact', 'open-live']])
    expect(l.chains[0]!.link).toEqual({ chain: hex('a'), seq: 3, reason: 'writer live' })
    const warns = Object.fromEntries(l.warns.map(w => [w.check + ' ' + w.subject, [w.count, w.muted]]))
    expect(warns).toEqual({ 'memory.taint file:/m.md': [2, false], 'action.trifecta u|s': [1, true], ['context.replay main|3']: [1, false] })
    expect(l.warns.find(w => w.check === 'memory.taint')).toMatchObject({ first: { chain: hex('a'), seq: 1 }, last: { chain: hex('a'), seq: 2 } })
    expect(l.notes.map(n => n.check)).toEqual(['chain.gap'])
    expect(l.muted).toEqual([{ check: 'action.trifecta', count: 1 }])
    expect(l.approvals).toEqual([{ id, scope: 'once', uses: 2, chains: [hex('a'), hex('b')], result: 'warn' }])
    expect(l.children).toEqual([{ chain: hex('c'), harness: 'pi', session: 'p1' }])
    expect(l.missing).toEqual([])
    roundTrip(l)
  })

  test('chain.verify is read-time: a dead open chain is a note; a missing ancestor is listed as pruned', async () => {
    const { port, a } = await setup()
    const l = await log(port, ROOT, a.dir, { mute: [] }, { now: () => 1_000_000 + 200_000 })
    expect(l.notes.filter(n => n.check === 'chain.verify').map(n => n.subject).sort()).toEqual([hex('a'), hex('b')])
    await port.remove(a.dir)
    const p = new MemoryPort()
    const c = chain(p, hex('c'), { from: { chain: hex('a'), seq: 1, reason: 'writer live' } })
    await c.w.flush()
    expect((await log(p, ROOT, c.dir, { mute: [] })).missing).toEqual([{ chain: hex('a'), reason: 'pruned' }])
  })
})

describe('prune (V28)', () => {
  const DAY = 86_400_000
  const NOW = Date.parse(AT) + 40 * DAY
  async function setup() {
    const port = new MemoryPort()
    await port.write(ROOT + '/config.json', '{}')
    const old = chain(port, hex('a'), { session: 'old', now: () => Date.parse(AT) })
    const recent = chain(port, hex('b'), { session: 'recent', now: () => NOW - 2 * DAY })
    const live = chain(port, hex('c'), { session: 'live', now: () => NOW - 1000 })
    const mixed1 = chain(port, hex('d'), { session: 'mixed', now: () => Date.parse(AT) })
    const mixed2 = chain(port, hex('e'), { session: 'mixed', now: () => NOW - DAY })
    const lone = chain(port, hex('f'), { harness: 'pi', session: 'no-session', now: () => Date.parse(AT) })
    const lone2 = chain(port, hex('1'), { harness: 'pi', session: 'no-session', now: () => NOW })
    for (const c of [old, recent, live, mixed1, mixed2, lone, lone2]) await c.w.flush()
    await port.write(ROOT + '/claude-code/odd/' + hex('9') + '/notes.txt', 'x')
    // live writer whose receipts are old: beat fresh, at old
    const stale = chain(port, hex('2'), { session: 'busy', now: () => NOW - 1000 })
    await stale.w.flush()
    await port.write(stale.dir + '/0-0-ab.jsonl', (await port.read(stale.dir + '/' + (await port.list(stale.dir)).find(n => n.endsWith('.jsonl'))))!)
    return port
  }

  test('removes session folders past retain_days; keeps recent, live, mixed and unknown-age ones', async () => {
    const port = await setup()
    const r = await prune(port, ROOT, { retain_days: 30 }, NOW)
    expect(r.removed.sort()).toEqual([ROOT + '/claude-code/old', ROOT + '/pi/no-session/' + hex('f')])
    const kept = Object.fromEntries(r.kept.map(k => [k.dir.slice(ROOT.length + 1), k.reason]))
    expect(kept).toEqual({
      'claude-code/busy': 'open-live',
      'claude-code/live': 'open-live',
      'claude-code/mixed': 'recent',
      'claude-code/odd': 'age unknown',
      'claude-code/recent': 'recent',
      ['pi/no-session/' + hex('1')]: 'open-live',
    })
    expect(await port.read(ROOT + '/config.json')).toBe('{}')
    expect(await port.list(ROOT + '/claude-code')).toEqual(['busy', 'live', 'mixed', 'odd', 'recent'])
  })

  test('retain_days 0 keeps everything', async () => {
    const port = await setup()
    const before = port.files.size
    expect(await prune(port, ROOT, { retain_days: 0 }, NOW)).toEqual({ removed: [], kept: [] })
    expect(port.files.size).toBe(before)
  })

  test('a failing remove is kept, never thrown', async () => {
    const port = await setup()
    port.remove = async () => { throw new Error('rm failed') }
    const r = await prune(port, ROOT, { retain_days: 30 }, NOW)
    expect(r.removed).toEqual([])
    expect(r.kept.filter(k => k.reason === 'remove failed').length).toBe(2)
  })
})
