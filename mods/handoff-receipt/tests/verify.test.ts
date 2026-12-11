import { describe, expect, test } from 'claude-code/testing'

import { MemoryPort } from '../core/memory-port'
import { readChain, verify } from '../core/verify'
import { Writer } from '../core/writer'

const CHAIN = 'c0ffee00c0ffee00c0ffee00c0ffee00'
const DIR = 'root/pi/s1/' + CHAIN
const NOW = 5_000_000
const rc = (handoff: string, meta?: Record<string, unknown>) => ({
  v: 1, chain: CHAIN, session: 's1', harness: 'pi', handoff, at: '2026-12-11T00:00:00Z', ...(meta ? { meta } : {}),
})

async function build(handoffs: string[], opts: { writer?: string; closed?: boolean; beat?: number } = {}) {
  const port = new MemoryPort()
  const w = new Writer(port, { dir: DIR, chain: CHAIN, writer: opts.writer ?? 'aaaaaaaaaaaaaaaa', beatMs: 0, now: () => opts.beat ?? NOW })
  for (const h of handoffs) w.enqueue(rc(h))
  if (opts.closed) w.enqueue(rc('session', { closed: true }))
  await w.flush()
  return { port, w }
}
const v = (port: MemoryPort, now = NOW) => verify(port, DIR, { now: () => now })
const file = (name: string) => DIR + '/' + name
const edited = (port: MemoryPort, name: string, fn: (lines: string[]) => string[]) =>
  port.files.set(file(name), fn(port.files.get(file(name))!.trim().split('\n')).join('\n') + '\n')

describe('verify: integrity axis', () => {
  test('an untouched chain is intact with no notes and no gaps', async () => {
    const { port } = await build(['session', 'observation', 'action'], { closed: true })
    const r = await v(port)
    expect(r.integrity).toEqual({ status: 'intact' })
    expect(r.notes).toEqual([])
    expect(r.gaps).toEqual({ receipts: 0, dropped: 0, head: 0 })
    expect(r.receipts).toBe(4)
    expect(r.tail?.seq).toBe(3)
  })

  test('editing a middle receipt breaks the next prev link', async () => {
    const { port } = await build(['session', 'observation', 'action'])
    edited(port, '0-2-aaaaaaaaaaaaaaaa.jsonl', l => [l[0]!, l[1]!.replace('observation', 'action'), l[2]!])
    expect((await v(port)).integrity).toEqual({ status: 'tampered', reason: 'hash mismatch', seq: 2 })
  })

  test('editing the tail receipt is caught by the head hash', async () => {
    const { port } = await build(['session', 'observation'])
    edited(port, '0-1-aaaaaaaaaaaaaaaa.jsonl', l => [l[0]!, l[1]!.replace('observation', 'action')])
    expect((await v(port)).integrity).toEqual({ status: 'tampered', reason: 'head hash mismatch', seq: 1 })
  })

  test('a wrong genesis prev is tampering', async () => {
    const { port } = await build(['session'])
    edited(port, '0-0-aaaaaaaaaaaaaaaa.jsonl', l => [l[0]!.replace('"prev":"' + '0'.repeat(64), '"prev":"' + '1' + '0'.repeat(63))])
    expect((await v(port)).integrity).toMatchObject({ status: 'tampered', reason: 'bad genesis', seq: 0 })
  })

  test('a deleted middle batch is a missing seq', async () => {
    const { port, w } = await build(['session'])
    w.enqueue(rc('observation'))
    await w.flush()
    w.enqueue(rc('action'))
    await w.flush()
    port.files.delete(file('1-1-aaaaaaaaaaaaaaaa.jsonl'))
    expect((await v(port)).integrity).toEqual({ status: 'tampered', reason: 'missing seq', seq: 1 })
  })

  test('a deleted tail batch with head still ahead is truncated', async () => {
    const { port, w } = await build(['session'])
    w.enqueue(rc('observation'))
    await w.flush()
    port.files.delete(file('1-1-aaaaaaaaaaaaaaaa.jsonl'))
    expect((await v(port)).integrity).toEqual({ status: 'tampered', reason: 'truncated', seq: 0 })
  })

  test('all batches deleted but head left is truncated', async () => {
    const { port } = await build(['session', 'observation'])
    port.files.delete(file('0-1-aaaaaaaaaaaaaaaa.jsonl'))
    expect((await v(port)).integrity).toMatchObject({ status: 'tampered', reason: 'truncated' })
  })

  test('a torn last line is a torn batch; a wrong range is a batch mismatch', async () => {
    const a = await build(['session', 'observation'])
    a.port.files.set(file('0-1-aaaaaaaaaaaaaaaa.jsonl'), a.port.files.get(file('0-1-aaaaaaaaaaaaaaaa.jsonl'))!.slice(0, -20))
    expect((await v(a.port)).integrity).toMatchObject({ status: 'tampered', reason: 'torn batch 0-1-aaaaaaaaaaaaaaaa.jsonl' })
    const b = await build(['session', 'observation'])
    b.port.files.set(file('0-5-aaaaaaaaaaaaaaaa.jsonl'), b.port.files.get(file('0-1-aaaaaaaaaaaaaaaa.jsonl'))!)
    b.port.files.delete(file('0-1-aaaaaaaaaaaaaaaa.jsonl'))
    expect((await v(b.port)).integrity).toMatchObject({ status: 'tampered', reason: 'batch mismatch 0-5-aaaaaaaaaaaaaaaa.jsonl' })
  })

  test('a receipt from another chain is foreign', async () => {
    const { port } = await build(['session'])
    edited(port, '0-0-aaaaaaaaaaaaaaaa.jsonl', l => [l[0]!.replace(CHAIN, 'd'.repeat(32))])
    expect((await v(port)).integrity).toMatchObject({ status: 'tampered', reason: 'foreign receipt' })
  })

  test('the same seq twice under one writer is tampering', async () => {
    const { port } = await build(['session', 'observation'])
    const second = port.files.get(file('0-1-aaaaaaaaaaaaaaaa.jsonl'))!.split('\n')[1]!
    port.files.set(file('1-1-aaaaaaaaaaaaaaaa.jsonl'), second + '\n')
    expect((await v(port)).integrity).toEqual({ status: 'tampered', reason: 'duplicate seq', seq: 1 })
  })
})

describe('verify: head notes', () => {
  test('head behind the tail is a head-stale note, not tampering', async () => {
    const { port, w } = await build(['session'])
    const staleHead = port.files.get(file('head.json'))!
    w.enqueue(rc('observation'))
    await w.flush()
    port.files.set(file('head.json'), staleHead)
    const r = await v(port)
    expect(r.integrity).toEqual({ status: 'intact' })
    expect(r.notes).toEqual(['head-stale'])
    expect(r.tail?.seq).toBe(1)
  })

  test('no head.json is a no-head note; a torn head counts as no head', async () => {
    const { port } = await build(['session'])
    port.files.delete(file('head.json'))
    expect(await v(port)).toMatchObject({ integrity: { status: 'intact' }, notes: ['no-head'], lifecycle: 'open-dead' })
    port.files.set(file('head.json'), '{"chain":')
    expect((await v(port)).notes).toEqual(['no-head'])
  })

  test('an empty folder is intact with notes, not an error', async () => {
    const r = await v(new MemoryPort())
    expect(r.integrity).toEqual({ status: 'intact' })
    expect(r.notes).toEqual(['no-head', 'no receipts'])
    expect(r.receipts).toBe(0)
    expect(r.tail).toBeUndefined()
  })

  test('two writers continuing one tail: concurrent writers note, chain intact', async () => {
    const { port, w } = await build(['session'])
    const tail = (await v(port)).tail!
    const b = new Writer(port, { dir: DIR, chain: CHAIN, writer: 'bbbbbbbbbbbbbbbb', beatMs: 0, resume: tail, now: () => NOW })
    w.enqueue(rc('observation'))
    b.enqueue(rc('action'))
    await Promise.all([w.flush(), b.flush()])
    w.enqueue(rc('observation'))
    await w.flush()
    const r = await v(port)
    expect(r.integrity).toEqual({ status: 'intact' })
    expect(r.notes).toContain('concurrent writers')
    expect(r.tail?.seq).toBe(2)
  })
})

describe('verify: lifecycle axis', () => {
  test('a close receipt as the last receipt is closed, even with a dead head', async () => {
    const { port } = await build(['session'], { closed: true, beat: 0 })
    expect((await v(port)).lifecycle).toBe('closed')
  })

  test('a receipt after the close reopens the chain', async () => {
    const { port, w } = await build(['session'], { closed: true })
    w.enqueue(rc('session', { resumed: true }))
    await w.flush()
    expect((await v(port)).lifecycle).toBe('open-live')
  })

  test('open-live while the beat is under 90 s old, open-dead from 90 s', async () => {
    const { port } = await build(['session'])
    expect((await v(port, NOW + 89_999)).lifecycle).toBe('open-live')
    expect((await v(port, NOW + 90_000)).lifecycle).toBe('open-dead')
  })

  test('lifecycle is independent of integrity', async () => {
    const { port } = await build(['session', 'observation'], { closed: false })
    edited(port, '0-1-aaaaaaaaaaaaaaaa.jsonl', l => [l[0]!.replace('session', 'action'), l[1]!])
    const r = await v(port)
    expect(r.integrity.status).toBe('tampered')
    expect(r.lifecycle).toBe('open-live')
  })
})

describe('verify: gaps axis', () => {
  test('counts gap receipts, their dropped sum and drops still held by head', async () => {
    const { port, w } = await build(['session'])
    let fail = true
    port.failWrite = p => fail && p.endsWith('.jsonl')
    w.enqueue(rc('observation'))
    w.enqueue(rc('observation'))
    await w.flush()
    expect((await v(port)).gaps).toEqual({ receipts: 0, dropped: 0, head: 2 })
    fail = false
    w.enqueue(rc('action'))
    await w.flush()
    expect((await v(port)).gaps).toEqual({ receipts: 1, dropped: 2, head: 0 })
    expect((await v(port)).integrity).toEqual({ status: 'intact' })
  })
})

describe('readChain order (V5)', () => {
  test('batch files are read by first seq as a number, not as text', async () => {
    const port = new MemoryPort()
    const w = new Writer(port, { dir: DIR, chain: CHAIN, writer: 'aaaaaaaaaaaaaaaa', beatMs: 0, now: () => NOW })
    for (let i = 0; i < 12; i++) {
      w.enqueue(rc(i ? 'observation' : 'session'))
      await w.flush()
    }
    expect((await port.list(DIR)).filter(n => n.endsWith('.jsonl')).length).toBe(12)
    expect((await readChain(port, DIR)).receipts.map(r => r.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect((await verify(port, DIR, { now: () => NOW })).integrity).toEqual({ status: 'intact' })
  })
})
