import { describe, expect, test } from 'claude-code/testing'

import { GENESIS_PREV, receiptHash } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import { Writer, type Head } from '../core/writer'

const DIR = 'root/pi/s1/c0ffee00c0ffee00c0ffee00c0ffee00'
const CHAIN = 'c0ffee00c0ffee00c0ffee00c0ffee00'
const body = (n: number, extra: Record<string, unknown> = {}) => ({
  v: 1, chain: CHAIN, session: 's1', harness: 'pi', handoff: 'observation', at: '2026-12-11T00:00:0' + (n % 10) + 'Z', ...extra,
})

function setup(opts: Partial<ConstructorParameters<typeof Writer>[1]> = {}) {
  const port = new MemoryPort()
  const debug: string[] = []
  let clock = 1_000_000
  let tick: (() => void) | undefined
  let stopped = false
  const w = new Writer(port, {
    dir: DIR, chain: CHAIN, writer: 'aaaaaaaaaaaaaaaa', now: () => clock, debug: l => debug.push(l),
    every: fn => { tick = fn; return () => { stopped = true } }, ...opts,
  })
  return { port, w, debug, advance: (ms: number) => { clock += ms }, tick: () => tick?.(), stopped: () => stopped }
}

const lines = (port: MemoryPort, name: string) => port.files.get(DIR + '/' + name)!.trim().split('\n').map(l => JSON.parse(l))
const batches = (port: MemoryPort) => [...port.files.keys()].filter(k => k.endsWith('.jsonl')).sort()
const head = (port: MemoryPort) => JSON.parse(port.files.get(DIR + '/head.json')!) as Head

describe('Writer: FIFO queue and batches (V4)', () => {
  test('a burst becomes one batch file with contiguous seq and a verifiable prev chain', async () => {
    const { port, w } = setup()
    for (let i = 0; i < 5; i++) w.enqueue(body(i))
    await w.flush()
    expect(batches(port)).toEqual([DIR + '/0-4-aaaaaaaaaaaaaaaa.jsonl'])
    const rs = lines(port, '0-4-aaaaaaaaaaaaaaaa.jsonl')
    expect(rs.map(r => r.seq)).toEqual([0, 1, 2, 3, 4])
    expect(rs[0].prev).toBe(GENESIS_PREV)
    for (let i = 1; i < rs.length; i++) expect(rs[i].prev).toBe(await receiptHash(rs[i - 1]))
    expect(rs.map(r => r.at)).toEqual([0, 1, 2, 3, 4].map(i => body(i).at))
  })

  test('each line is the canonical (JCS) form', async () => {
    const { port, w } = setup()
    w.enqueue({ z: 1, a: 2, handoff: 'session' })
    await w.flush()
    expect(port.files.get(DIR + '/0-0-aaaaaaaaaaaaaaaa.jsonl')!.startsWith('{"a":2,"handoff":"session","prev":"')).toBe(true)
  })

  test('receipts enqueued while a flush is in flight form the next batch and chain on', async () => {
    const { port, w } = setup()
    let open!: () => void
    let entered!: () => void
    const inWrite = new Promise<void>(r => (entered = r))
    port.gate = new Promise<void>(r => (open = r))
    port.onWrite = () => entered()
    w.enqueue(body(0))
    await inWrite
    w.enqueue(body(1))
    w.enqueue(body(2))
    port.gate = undefined
    port.onWrite = undefined
    open()
    await w.flush()
    expect(batches(port)).toEqual([DIR + '/0-0-aaaaaaaaaaaaaaaa.jsonl', DIR + '/1-2-aaaaaaaaaaaaaaaa.jsonl'])
    const a = lines(port, '0-0-aaaaaaaaaaaaaaaa.jsonl')[0]
    expect(lines(port, '1-2-aaaaaaaaaaaaaaaa.jsonl')[0].prev).toBe(await receiptHash(a))
  })

  test('flush on an idle writer resolves and writes nothing', async () => {
    const { port, w } = setup()
    await w.flush()
    expect(port.files.size).toBe(0)
  })

  test('resume continues after a verified tail', async () => {
    const { port, w } = setup({ resume: { seq: 9, hash: 'b'.repeat(64) } })
    w.enqueue(body(0))
    await w.flush()
    const r = lines(port, '10-10-aaaaaaaaaaaaaaaa.jsonl')[0]
    expect(r.seq).toBe(10)
    expect(r.prev).toBe('b'.repeat(64))
  })

  test('writer id is random 64-bit hex when not given', () => {
    const a = new Writer(new MemoryPort(), { dir: DIR, chain: CHAIN, beatMs: 0 })
    const b = new Writer(new MemoryPort(), { dir: DIR, chain: CHAIN, beatMs: 0 })
    expect(/^[0-9a-f]{16}$/.test(a.writer)).toBe(true)
    expect(a.writer).not.toBe(b.writer)
  })
})

describe('Writer: write order and head (V5, I.head)', () => {
  test('batch file is written before head.json', async () => {
    const { port, w } = setup()
    w.enqueue(body(0))
    w.enqueue(body(1))
    await w.flush()
    expect(port.writes).toEqual([DIR + '/0-1-aaaaaaaaaaaaaaaa.jsonl', DIR + '/head.json'])
  })

  test('head carries chain, last seq, last hash, dropped 0, writer and beat', async () => {
    const { port, w } = setup()
    w.enqueue(body(0))
    w.enqueue(body(1))
    await w.flush()
    const last = lines(port, '0-1-aaaaaaaaaaaaaaaa.jsonl')[1]
    expect(head(port)).toEqual({ chain: CHAIN, seq: 1, hash: await receiptHash(last), dropped: 0, writer: 'aaaaaaaaaaaaaaaa', beat: 1_000_000 })
  })

  test('heartbeat refreshes beat on an idle writer, and not before the first write', async () => {
    const { port, w, advance, tick } = setup()
    tick()
    await w.flush()
    expect(port.files.has(DIR + '/head.json')).toBe(false)
    w.enqueue(body(0))
    await w.flush()
    advance(30_000)
    tick()
    await w.flush()
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(head(port).beat).toBe(1_030_000)
    expect(head(port).seq).toBe(0)
  })

  test('close stops the timer', async () => {
    const { w, stopped } = setup()
    await w.close()
    expect(stopped()).toBe(true)
  })

  test('a head write failure does not lose the batch', async () => {
    const { port, w, debug } = setup()
    port.failWrite = p => p.endsWith('head.json')
    w.enqueue(body(0))
    await w.flush()
    expect(batches(port).length).toBe(1)
    expect(debug.some(l => l.startsWith('head:'))).toBe(true)
  })
})

describe('Writer: never disturbs the hook (V1)', () => {
  test('enqueue is synchronous: nothing is written before the caller yields', () => {
    const { port, w } = setup()
    w.enqueue(body(0))
    expect(port.writes.length).toBe(0)
  })

  test('async and synchronous port failures never throw from enqueue or flush', async () => {
    for (const sync of [false, true]) {
      const { port, w } = setup()
      port.failSync = sync
      port.failWrite = () => true
      w.enqueue(body(0))
      await w.flush()
      expect(port.files.size).toBe(0)
    }
  })

  test('a hostile debug sink does not break the writer', async () => {
    const { port, w } = setup({ debug: () => { throw new Error('boom') } })
    port.failWrite = () => true
    w.enqueue(body(0))
    await w.flush()
  })
})

describe('Writer: gaps (V6)', () => {
  test('a failed batch is dropped; the next written receipt carries meta.gap and head.dropped resets', async () => {
    const { port, w } = setup()
    w.enqueue(body(0))
    await w.flush()
    let fail = true
    port.failWrite = p => fail && p.endsWith('.jsonl')
    w.enqueue(body(1))
    w.enqueue(body(2))
    await w.flush()
    expect(batches(port).length).toBe(1)
    expect(head(port).dropped).toBe(2)
    expect(head(port).seq).toBe(0)
    fail = false
    w.enqueue(body(3, { meta: { x: 1 } }))
    await w.flush()
    const r = lines(port, '1-1-aaaaaaaaaaaaaaaa.jsonl')[0]
    expect(r.seq).toBe(1)
    expect(r.meta).toEqual({ x: 1, gap: { dropped: 2, reason: 'write failed' } })
    expect(head(port).dropped).toBe(0)
    w.enqueue(body(4))
    await w.flush()
    expect(lines(port, '2-2-aaaaaaaaaaaaaaaa.jsonl')[0].meta).toBeUndefined()
  })

  test('a dropped batch before any write still yields a gap on the first receipt', async () => {
    const { port, w } = setup()
    let fail = true
    port.failWrite = () => fail
    w.enqueue(body(0))
    await w.flush()
    expect(port.files.size).toBe(0)
    fail = false
    w.enqueue(body(1))
    await w.flush()
    const r = lines(port, '0-0-aaaaaaaaaaaaaaaa.jsonl')[0]
    expect(r.seq).toBe(0)
    expect(r.prev).toBe(GENESIS_PREV)
    expect(r.meta.gap).toEqual({ dropped: 1, reason: 'write failed' })
  })

  test('failed retries accumulate into one gap count', async () => {
    const { port, w } = setup()
    let fail = true
    port.failWrite = () => fail
    w.enqueue(body(0))
    await w.flush()
    w.enqueue(body(1))
    await w.flush()
    fail = false
    w.enqueue(body(2))
    await w.flush()
    expect(lines(port, '0-0-aaaaaaaaaaaaaaaa.jsonl')[0].meta.gap).toEqual({ dropped: 2, reason: 'write failed' })
  })

  test('queue overflow drops and counts; the next written receipt carries the gap', async () => {
    const { port, w } = setup({ maxQueue: 2 })
    for (let i = 0; i < 5; i++) w.enqueue(body(i))
    await w.flush()
    const rs = lines(port, '0-1-aaaaaaaaaaaaaaaa.jsonl')
    expect(rs.length).toBe(2)
    expect(rs[0].meta.gap).toEqual({ dropped: 3, reason: 'queue overflow' })
    expect(rs[1].meta).toBeUndefined()
    expect(head(port).dropped).toBe(0)
  })

  test('an unserializable receipt is dropped alone; seq stays contiguous and the gap is reported', async () => {
    const { port, w } = setup()
    w.enqueue(body(0))
    w.enqueue(body(1, { score: 1.5 }))
    w.enqueue(body(2))
    await w.flush()
    const rs = lines(port, '0-1-aaaaaaaaaaaaaaaa.jsonl')
    expect(rs.map(r => r.seq)).toEqual([0, 1])
    expect(head(port).dropped).toBe(1)
    w.enqueue(body(3))
    await w.flush()
    expect(lines(port, '2-2-aaaaaaaaaaaaaaaa.jsonl')[0].meta.gap).toEqual({ dropped: 1, reason: 'invalid receipt' })
  })

  test('missed() counts one drop; the next receipt carries its reason merged with real drops (V34 via V6)', async () => {
    const { port, w } = setup({ maxQueue: 1 })
    w.missed('no before_provider_request after context_with_system')
    w.enqueue(body(0))
    w.enqueue(body(1))
    await w.flush()
    const r = lines(port, '0-0-aaaaaaaaaaaaaaaa.jsonl')[0]
    expect(r.meta.gap).toEqual({ dropped: 2, reason: 'no before_provider_request after context_with_system, queue overflow' })
    expect(r.checks).toEqual([{ name: 'chain.gap', result: 'note', kind: 'code', subject: CHAIN }])
    expect(head(port).dropped).toBe(0)
  })

  test('mixed reasons are listed, sorted', async () => {
    const { port, w } = setup({ maxQueue: 1 })
    w.enqueue(body(0, { score: 0.5 }))
    w.enqueue(body(1))
    await w.flush()
    w.enqueue(body(2))
    await w.flush()
    expect(lines(port, '0-0-aaaaaaaaaaaaaaaa.jsonl')[0].meta.gap).toEqual({ dropped: 2, reason: 'invalid receipt, queue overflow' })
  })
})

describe('MemoryPort', () => {
  test('list, read, write, remove', async () => {
    const p = new MemoryPort()
    await p.write('a/b/1.jsonl', 'x')
    await p.write('a/b/2.jsonl', 'y')
    await p.write('a/b/c/3.jsonl', 'z')
    expect(await p.list('a/b')).toEqual(['1.jsonl', '2.jsonl', 'c'])
    expect(await p.list('nope')).toEqual([])
    expect(await p.read('a/b/1.jsonl')).toBe('x')
    expect(await p.read('a/b/9')).toBeUndefined()
    await p.remove('a/b')
    expect(p.files.size).toBe(0)
    await p.remove('a/b')
  })
})
