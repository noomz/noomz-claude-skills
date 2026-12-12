import { describe, expect, test } from 'claude-code/testing'

import { applyOps, Assembler, diffOps, listOrder, replay, type Item } from '../core/assembly'
import { MemoryPort } from '../core/memory-port'
import { readChain } from '../core/verify'
import { Writer, type ReceiptBody } from '../core/writer'

const SEG = '9612bb798d0bb1892bda11db25eae732f900cd0b9f1ad71ed92f534d601ec334'
const DIR = 'root/pi/s1/c0ffee00c0ffee00c0ffee00c0ffee00'
const h = (n: number) => n.toString(16).padStart(64, '0')
const it = (ref: string, n = 1): Item => ({ ref, hash: h(n) })
const body = (): ReceiptBody => ({ v: 1, chain: 'c0ffee00c0ffee00c0ffee00c0ffee00', at: '2026-12-11T00:00:00Z', harness: 'pi', session: 's1', from: 'session history', to: 'working context' })

function setup(o: { maxQueue?: number } = {}) {
  const port = new MemoryPort()
  const w = new Writer(port, { dir: DIR, chain: 'c0ffee00c0ffee00c0ffee00c0ffee00', writer: 'a'.repeat(16), beatMs: 0, ...o })
  return { port, w }
}
const all = async (port: MemoryPort) => (await readChain(port, DIR)).receipts
const meta = (r: ReceiptBody) => r.meta as Record<string, unknown>

// Deterministic PRNG for the round-trip property.
function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

describe('order hash and full list (I.assembly, I.chain vector)', () => {
  test('a full list of the segment vector carries the spec order hash', async () => {
    expect(await listOrder([{ ref: 'msg:1', hash: SEG }])).toBe('e4f908c6178e98f2f9aa87976b04aa41a8f153e464384b49e83f9622b7a33121')
    const r = (await new Assembler({ tap: 'context' }).next([{ ref: 'msg:1', hash: SEG }], body()))({ seq: 3, epoch: 0 })
    expect(r.handoff).toBe('context assembly')
    expect(r.agent).toBeUndefined()
    expect(r.meta).toEqual({
      tap: 'context', full: true, order: 'e4f908c6178e98f2f9aa87976b04aa41a8f153e464384b49e83f9622b7a33121',
      ops: [{ op: 'ins', at: 0, ref: 'msg:1', hash: SEG }],
    })
  })

  test('tap is required and items must be ref plus 64-hex hash', async () => {
    expect(() => new Assembler({ tap: '' })).toThrow()
    await expect(new Assembler({ tap: 't' }).next([{ ref: 'msg:1', hash: 'xyz' }], body())).rejects.toThrow()
    await expect(new Assembler({ tap: 't' }).next([{ ref: '', hash: h(1) }], body())).rejects.toThrow()
  })
})

describe('diffOps and applyOps', () => {
  test('append is only ins at the tail; an edited segment is a set; removal is a del', () => {
    const a = [it('msg:1'), it('msg:2')]
    expect(diffOps(a, [...a, it('msg:3')])).toEqual([{ op: 'ins', at: 2, ref: 'msg:3', hash: h(1) }])
    expect(diffOps(a, [it('msg:1'), it('msg:2', 9)])).toEqual([{ op: 'set', at: 1, hash: h(9) }])
    expect(diffOps(a, [it('msg:2')])).toEqual([{ op: 'del', at: 0 }])
    expect(diffOps(a, a)).toEqual([])
  })

  test('random lists round-trip: applying the ops gives the new list and its order hash', async () => {
    const r = rng(42)
    for (let n = 0; n < 300; n++) {
      const pool = Array.from({ length: 12 }, (_, i) => 'msg:' + i)
      const pick = () => pool.filter(() => r() < 0.5).sort(() => r() - 0.5).map(ref => it(ref, 1 + Math.floor(r() * 3)))
      const prev = pick(), next = pick()
      const ops = diffOps(prev, next)!
      expect(applyOps(prev, ops)).toEqual(next)
      expect(await listOrder(applyOps(prev, ops))).toBe(await listOrder(next))
    }
  })

  test('applyOps rejects malformed ops and positions out of range', () => {
    const a = [it('msg:1')]
    expect(() => applyOps(a, [{ op: 'del', at: 1 }])).toThrow()
    expect(() => applyOps(a, [{ op: 'ins', at: 2, ref: 'x', hash: h(1) }])).toThrow()
    expect(() => applyOps(a, [{ op: 'set', at: 0, hash: 'nothex' }])).toThrow()
    expect(() => applyOps(a, [{ op: 'del', at: 0, extra: 1 }])).toThrow()
    expect(() => applyOps(a, [{ op: 'del', at: -1 }])).toThrow()
    expect(() => applyOps(a, 'x')).toThrow()
  })

  test('lists too large to diff give no delta', () => {
    const a = Array.from({ length: 2001 }, (_, i) => it('a:' + i))
    const b = Array.from({ length: 2001 }, (_, i) => it('b:' + i))
    expect(diffOps(a, b)).toBeUndefined()
  })
})

describe('Assembler on a Writer (V27, I.assembly)', () => {
  test('first assembly is full; the next is a delta citing the base seq; replay passes', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ agent: 'sub1', tap: 'prompt.context' })
    w.enqueue({ v: 1, handoff: 'session' })
    w.enqueue(await asm.next([it('msg:1')], body()))
    w.enqueue(await asm.next([it('msg:1'), it('tool:t1')], { ...body(), meta: { x: 1 } }))
    await w.flush()
    const rs = await all(port)
    expect(meta(rs[1]!)).toMatchObject({ full: true, tap: 'prompt.context' })
    expect(meta(rs[1]!).base).toBeUndefined()
    expect(rs[1]!.agent).toBe('sub1')
    expect(meta(rs[2]!)).toEqual({ x: 1, tap: 'prompt.context', base: 1, ops: [{ op: 'ins', at: 1, ref: 'tool:t1', hash: h(1) }], order: await listOrder([it('msg:1'), it('tool:t1')]) })
    const { results, lists } = await replay(port, DIR)
    expect(results).toEqual([
      { seq: 1, agent: 'sub1', tap: 'prompt.context', branch: 1, result: 'pass' },
      { seq: 2, agent: 'sub1', tap: 'prompt.context', branch: 1, result: 'pass' },
    ])
    expect(lists.get(2)).toEqual([it('msg:1'), it('tool:t1')])
  })

  test('reset() after compaction or rollback makes the next assembly full and a new branch', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'context' })
    w.enqueue(await asm.next([it('msg:1')], body()))
    w.enqueue(await asm.next([it('msg:1'), it('msg:2')], body()))
    asm.reset()
    w.enqueue(await asm.next([it('entry:summary'), it('msg:2')], body()))
    w.enqueue(await asm.next([it('entry:summary'), it('msg:2'), it('msg:3')], body()))
    await w.flush()
    const rs = await all(port)
    expect(rs.map(r => meta(r).full === true)).toEqual([true, false, true, false])
    expect(meta(rs[3]!).base).toBe(2)
    expect((await replay(port, DIR)).results.map(r => [r.result, r.branch])).toEqual([['pass', 0], ['pass', 0], ['pass', 2], ['pass', 2]])
  })

  test('a failed batch holding the base makes the next assembly full with no base (gap)', async () => {
    const { port, w } = setup()
    const asm = new Assembler({ tap: 'context' })
    w.enqueue(await asm.next([it('msg:1')], body()))
    await w.flush()
    let fail = true
    port.failWrite = p => fail && p.endsWith('.jsonl')
    w.enqueue(await asm.next([it('msg:1'), it('msg:2')], body()))
    await w.flush()
    fail = false
    w.enqueue(await asm.next([it('msg:1'), it('msg:2'), it('msg:3')], body()))
    await w.flush()
    const rs = await all(port)
    expect(rs.length).toBe(2)
    expect(rs[1]!.seq).toBe(1)
    expect(meta(rs[1]!)).toMatchObject({ full: true, gap: { dropped: 1, reason: 'write failed' } })
    expect(meta(rs[1]!).base).toBeUndefined()
    expect((await replay(port, DIR)).results.every(r => r.result === 'pass')).toBe(true)
  })

  test('an assembly dropped on queue overflow makes the next one full', async () => {
    const { port, w } = setup({ maxQueue: 1 })
    const asm = new Assembler({ tap: 'context' })
    w.enqueue(await asm.next([it('msg:1')], body()))
    await w.flush()
    let release!: () => void
    port.gate = new Promise<void>(res => { release = res })
    w.enqueue({ v: 1, handoff: 'observation' })
    await Promise.resolve(); await Promise.resolve()
    w.enqueue({ v: 1, handoff: 'observation' })
    w.enqueue(await asm.next([it('msg:1'), it('msg:2')], body()))
    port.gate = undefined
    release()
    w.enqueue(await asm.next([it('msg:1'), it('msg:2'), it('msg:3')], body()))
    await w.flush()
    const rs = await all(port)
    const last = rs[rs.length - 1]!
    expect(rs.filter(r => r.handoff === 'context assembly').length).toBe(2)
    expect(meta(last).full).toBe(true)
    expect(rs.some(r => (r.meta as { gap?: { reason: string } } | undefined)?.gap?.reason === 'queue overflow')).toBe(true)
    expect(meta(last).base).toBeUndefined()
    expect((await replay(port, DIR)).results.every(r => r.result === 'pass')).toBe(true)
  })

  test('a lazy body that throws is a drop and a gap; the receipt after it carries meta.gap', async () => {
    const { port, w } = setup()
    w.enqueue(() => { throw new Error('boom') })
    w.enqueue({ v: 1, handoff: 'observation' })
    await w.flush()
    w.enqueue({ v: 1, handoff: 'observation', meta: {} })
    await w.flush()
    const rs = await all(port)
    expect(rs.map(r => r.seq)).toEqual([0, 1])
    expect(rs[0]!.meta).toBeUndefined()
    expect(meta(rs[1]!).gap).toEqual({ dropped: 1, reason: 'invalid receipt' })
  })

  test('results enqueued out of call order go out full, never as a delta on the wrong base', async () => {
    const asm = new Assembler({ tap: 'context' })
    const f1 = await asm.next([it('msg:1')], body())
    const f2 = await asm.next([it('msg:1'), it('msg:2')], body())
    const f3 = await asm.next([it('msg:1'), it('msg:2'), it('msg:3')], body())
    f1({ seq: 0, epoch: 0 })
    expect(meta(f3({ seq: 1, epoch: 0 })).full).toBe(true)
    expect(meta(f2({ seq: 2, epoch: 0 })).full).toBe(true)
  })
})

describe('replay warns (V27 context.replay)', () => {
  async function chainOf(build: (w: Writer) => Promise<void>) {
    const { port, w } = setup()
    await build(w)
    await w.flush()
    return port
  }
  // Edit receipts by seq across every batch file, in place.
  const rewrite = (port: MemoryPort, f: (bySeq: ReceiptBody[]) => void) => {
    const names = [...port.files.keys()].filter(p => p.endsWith('.jsonl'))
    const files = names.map(n => port.files.get(n)!.trim().split('\n').map(l => JSON.parse(l) as ReceiptBody))
    const bySeq: ReceiptBody[] = []
    for (const rs of files) for (const r of rs) bySeq[r.seq as number] = r
    f(bySeq)
    names.forEach((n, i) => port.files.set(n, files[i]!.map(r => JSON.stringify(r)).join('\n') + '\n'))
  }

  test('an edited op is an order mismatch and its descendants are not replayable', async () => {
    const asm = new Assembler({ tap: 'context' })
    const port = await chainOf(async w => {
      w.enqueue(await asm.next([it('msg:1')], body()))
      w.enqueue(await asm.next([it('msg:1'), it('msg:2')], body()))
      w.enqueue(await asm.next([it('msg:1'), it('msg:2'), it('msg:3')], body()))
    })
    rewrite(port, rs => { (rs[1]!.meta as { ops: { hash: string }[] }).ops[0]!.hash = h(7) })
    const { results } = await replay(port, DIR)
    expect(results.map(r => [r.seq, r.result, r.reason])).toEqual([[0, 'pass', undefined], [1, 'warn', 'order mismatch'], [2, 'warn', 'base not replayable']])
  })

  test('a delta whose base is another tap, a missing seq or a non-assembly receipt warns', async () => {
    const a = new Assembler({ tap: 'context' })
    const b = new Assembler({ tap: 'before_provider_request' })
    const port = await chainOf(async w => {
      w.enqueue({ v: 1, handoff: 'session' })
      w.enqueue(await a.next([it('msg:1')], body()))
      w.enqueue(await b.next([it('msg:1')], body()))
      w.enqueue(await b.next([it('msg:1'), it('msg:2')], body()))
      w.enqueue(await a.next([it('msg:1'), it('msg:2')], body()))
    })
    expect((await replay(port, DIR)).results.every(r => r.result === 'pass')).toBe(true)
    rewrite(port, rs => {
      (rs[3]!.meta as { base: number }).base = 1
      ;(rs[4]!.meta as { base: number }).base = 0
    })
    let res = (await replay(port, DIR)).results
    expect(res.map(r => r.reason)).toEqual([undefined, undefined, 'base of another agent or tap', 'base of another agent or tap'])
    rewrite(port, rs => { (rs[4]!.meta as { base: number }).base = 4 })
    res = (await replay(port, DIR)).results
    expect(res[3]!.reason).toBe('bad base')
  })

  test('replay writes nothing', async () => {
    const asm = new Assembler({ tap: 'context' })
    const port = await chainOf(async w => { w.enqueue(await asm.next([it('msg:1')], body())) })
    const before = port.writes.length
    await replay(port, DIR)
    expect(port.writes.length).toBe(before)
  })
})
