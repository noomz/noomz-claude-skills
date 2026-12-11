import { describe, expect, test } from 'claude-code/testing'

import { Assembler, listOrder, replay } from '../core/assembly'
import { Approvals } from '../core/auth'
import { delegationReceipt } from '../core/delegation'
import { originLabel, type Label } from '../core/label'
import { MemoryPort } from '../core/memory-port'
import { Window } from '../core/memory'
import { keptOrder, recordRollback, rollbackReceipt, rolledBack, type KeptItem } from '../core/rollback'
import { readChain } from '../core/verify'
import { Writer, type ReceiptBody } from '../core/writer'

const CHAIN = 'c0ffee00c0ffee00c0ffee00c0ffee00'
const DIR = 'root/claude-code/s1/' + CHAIN
const AT = '2026-12-11T00:00:00Z'
const h = (n: number) => n.toString(16).padStart(64, '0')
const base = { chain: CHAIN, at: AT, harness: 'claude-code' as const, session: 's1' }
const trusted: Label = originLabel('person')
const web: Label = originLabel('web')
const kept = (ref: string, n = 1, label: Label = trusted): KeptItem => ({ ref, hash: h(n), label })
const asmBody = (): ReceiptBody => ({ v: 1, ...base, from: 'session history', to: 'working context' })
const obs = (ref: string, n = 1, extra: ReceiptBody = {}): ReceiptBody =>
  ({ v: 1, ...base, handoff: 'observation', in: [], out: [{ ref, hash: h(n), label: trusted }], ...extra })

function setup() {
  const port = new MemoryPort()
  const w = new Writer(port, { dir: DIR, chain: CHAIN, writer: 'a'.repeat(16), beatMs: 0 })
  return { port, w }
}
const all = async (port: MemoryPort) => (await readChain(port, DIR)).receipts
const rb = (r: ReceiptBody) => (r.meta as { rollback: Record<string, unknown> }).rollback

describe('rollback receipt (I.rollback, I.snapshot)', () => {
  test('shape: session history to working context, no in or out, refs-only order, snapshot claims no files', async () => {
    const r = await rollbackReceipt({ ...base, source: 'session.load', kept: ['msg:1', 'tool:t1'], dropped: 3, leaf: 'u-7', actor: 'person' })
    expect(r).toMatchObject({ handoff: 'rollback', from: 'session history', to: 'working context', actor: 'person', principal: 'person', in: [], out: [], checks: [], pinned: [] })
    expect(rb(r)).toEqual({ source: 'session.load', cut: 'tool:t1', kept: 2, dropped: 3, order: 'cd1ace7f585aec0993bfcfdaf14ce296f002779f7b6858deec87cfcc457bd36e' })
    expect(r.snapshot).toEqual({
      transcript: 'u-7',
      env: { not_observable: 'harness does not restore files' },
      memory: { not_observable: 'harness does not restore files' },
      cache: { not_observable: 'hosted API' },
    })
    expect(r.agent).toBeUndefined()
  })

  test('meta.rollback.order hashes refs only, never the [ref, hash] assembly order', async () => {
    const refs = ['msg:1', 'tool:t1']
    expect(await keptOrder(refs)).not.toBe(await listOrder(refs.map(ref => ({ ref, hash: h(1) }))))
  })

  test('nothing kept: cut is the not-observable sentinel, never null or absent', async () => {
    const r = await rollbackReceipt({ ...base, source: 'tree', kept: [], dropped: 2, actor: 'person' })
    expect(rb(r)).toEqual({ source: 'tree', cut: { not_observable: 'nothing kept' }, kept: 0, dropped: 2, order: '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945' })
    expect((r.snapshot as { transcript: unknown }).transcript).toEqual({ not_observable: 'leaf not seen' })
  })

  test('an actor the harness does not name leaves the principal not observable; bad input throws', async () => {
    const r = await rollbackReceipt({ ...base, source: 'tree', kept: ['entry:1'], dropped: 0, actor: { not_observable: 'no actor' } })
    expect(r.principal).toEqual({ not_observable: 'principal not seen' })
    await expect(rollbackReceipt({ ...base, source: 'rewind' as 'tree', kept: [], dropped: 0, actor: 'person' })).rejects.toThrow()
    await expect(rollbackReceipt({ ...base, source: 'tree', kept: [], dropped: -1, actor: 'person' })).rejects.toThrow()
    await expect(rollbackReceipt({ ...base, source: 'tree', kept: [''], dropped: 0, actor: 'person' })).rejects.toThrow()
  })
})

describe('recordRollback on a Writer (V12, V19)', () => {
  test('the rollback is followed by a full assembly of the kept list; replay passes', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'prompt.context' })
    w.enqueue(await asm.next([kept('msg:1'), kept('msg:2'), kept('msg:3')], asmBody()))
    await recordRollback(w, { ...base, source: 'session.load', kept: [kept('msg:1')], dropped: 2, leaf: 'msg-1', actor: 'person' }, asm, undefined, asmBody())
    w.enqueue(await asm.next([kept('msg:1'), kept('msg:4')], asmBody()))
    await w.flush()
    const rs = await all(port)
    expect(rs.map(r => r.handoff)).toEqual(['context assembly', 'rollback', 'context assembly', 'context assembly'])
    expect((rs[2]!.meta as { full?: boolean }).full).toBe(true)
    expect((rs[3]!.meta as { base?: number }).base).toBe(2)
    expect((await replay(port, DIR)).results.every(r => r.result === 'pass')).toBe(true)
  })

  test('the window resets to the kept list: a rolled-back untrusted segment no longer taints a delegation', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'prompt.context' })
    const win = new Window()
    win.add('msg:1', trusted)
    win.add('tool:web', web)
    expect(win.taint().integrity).toBe('untrusted')
    await recordRollback(w, { ...base, source: 'session.load', kept: [kept('msg:1')], dropped: 1, actor: 'person' }, asm, win, asmBody())
    w.enqueue(delegationReceipt({ ...base, ref: 'tool:a1', hash: h(5), child: { agent: 'sub1', type: 'Explore' } }, win))
    await w.flush()
    const d = (await all(port)).find(r => r.handoff === 'delegation')!
    expect((d.out as { label: Label }[])[0]!.label).toEqual({ origin: 'model', integrity: 'trusted', conf: 'private' })
    expect((d.meta as { window: unknown }).window).toEqual({ integrity: 'trusted', conf: 'private', via: [] })
  })

  test('approval uses survive a rollback (V12, V24)', async () => {
    const { port, w } = setup()
    const ap = new Approvals()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once', ref: 'tool:t1' })
    const action = (c: ReturnType<Approvals['cite']>) => () =>
      ({ v: 1, ...base, handoff: 'action', in: [], out: [], ...c.fields({ mode: 'default', decision: 'allow', by: 'person' }) })
    w.enqueue(action(ap.cite(g, undefined)))
    await recordRollback(w, { ...base, source: 'session.load', kept: [], dropped: 4, actor: 'person' }, new Assembler({ tap: 't' }), undefined, asmBody())
    w.enqueue(action(ap.cite(g, undefined)))
    await w.flush()
    const uses = (await all(port)).filter(r => r.handoff === 'action' && !(r.meta as { grant?: unknown } | undefined)?.grant)
      .map(r => ((r.auth as { approval: { uses: number } }).approval).uses)
    expect(uses).toEqual([1, 2])
  })

  test('a build failure never throws and becomes a gap on the next receipt (V1, V6)', async () => {
    const { port, w } = setup()
    await recordRollback(w, { ...base, source: 'bogus' as 'tree', kept: [], dropped: 0, actor: 'person' }, new Assembler({ tap: 't' }), undefined, asmBody())
    w.enqueue(obs('msg:9', 1, { meta: {} }))
    await w.flush()
    const rs = await all(port)
    expect(rs.map(r => r.handoff)).toEqual(['observation'])
    expect((rs[0]!.meta as { gap: unknown }).gap).toEqual({ dropped: 1, reason: 'invalid receipt' })
  })
})

describe('rolledBack read-time mark (V12)', () => {
  test('marks earlier segments not kept, leaves kept and later ones alone, stores nothing', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'prompt.context' })
    w.enqueue({ v: 1, ...base, handoff: 'session', meta: {} })
    w.enqueue(obs('msg:1'))
    w.enqueue(obs('tool:web', 2))
    w.enqueue(obs('msg:3', 3))
    w.enqueue(obs('tool:sub', 4, { agent: 'sub1' }))
    await recordRollback(w, { ...base, source: 'session.load', kept: [kept('msg:1')], dropped: 2, actor: 'person' }, asm, undefined, asmBody())
    w.enqueue(obs('msg:5', 5))
    await w.flush()
    const before = port.writes.length
    const reads = await rolledBack(await all(port))
    expect(port.writes.length).toBe(before)
    expect(reads).toEqual([{ seq: 5, kept: { assembly: 6 }, rolledBack: [{ seq: 2, ref: 'tool:web' }, { seq: 3, ref: 'msg:3' }] }])
  })

  test('per rollback: a later /tree back to the dropped branch keeps what the first dropped', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'context' })
    w.enqueue(obs('entry:1'))
    w.enqueue(obs('entry:2', 2))
    await recordRollback(w, { ...base, source: 'tree', kept: [kept('entry:1')], dropped: 1, actor: 'person' }, asm, undefined, asmBody())
    w.enqueue(obs('entry:3', 3))
    await recordRollback(w, { ...base, source: 'tree', kept: [kept('entry:1'), kept('entry:2', 2)], dropped: 1, actor: 'person' }, asm, undefined, asmBody())
    await w.flush()
    const reads = await rolledBack(await all(port))
    expect(reads.map(r => [r.seq, r.rolledBack])).toEqual([
      [2, [{ seq: 1, ref: 'entry:2' }]],
      [5, [{ seq: 4, ref: 'entry:3' }]],
    ])
  })

  test('skips a full assembly of another tap or length and finds the matching one', async () => {
    const { port, w } = setup()
    w.enqueue(obs('msg:1'))
    w.enqueue(obs('msg:2', 2))
    w.enqueue(await rollbackReceipt({ ...base, source: 'session.load', kept: ['msg:1'], dropped: 1, actor: 'person' }))
    w.enqueue(await new Assembler({ tap: 'context' }).next([kept('msg:1'), kept('sys:1')], asmBody()))
    w.enqueue(await new Assembler({ tap: 'before_provider_request' }).next([kept('msg:1')], asmBody()))
    await w.flush()
    expect((await rolledBack(await all(port)))[0]).toEqual({ seq: 2, kept: { assembly: 4 }, rolledBack: [{ seq: 1, ref: 'msg:2' }] })
  })

  test('no matching full assembly (dropped or never written): kept is not observable and nothing is marked', async () => {
    const { port, w } = setup()
    w.enqueue(obs('msg:1'))
    w.enqueue(obs('msg:2', 2))
    w.enqueue(await rollbackReceipt({ ...base, source: 'session.load', kept: ['msg:1'], dropped: 1, actor: 'person' }))
    w.enqueue(await new Assembler({ tap: 'context' }).next([kept('msg:2')], asmBody()))
    await w.flush()
    expect(await rolledBack(await all(port))).toEqual([{ seq: 2, kept: { not_observable: 'kept list not found' }, rolledBack: [] }])
  })
})
