import { describe, expect, test } from 'claude-code/testing'

import { Approvals } from '../core/auth'
import { delegationReceipt, delegationResult } from '../core/delegation'
import { segmentHash } from '../core/hash'
import { originLabel } from '../core/label'
import { MemoryPort } from '../core/memory-port'
import { Window } from '../core/memory'
import { readChain } from '../core/verify'
import { Writer } from '../core/writer'

const CHAIN = 'c0ffee00c0ffee00c0ffee00c0ffee00'
const DIR = 'root/claude-code/s1/' + CHAIN
const base = { chain: CHAIN, at: '2026-12-11T00:00:00Z', harness: 'claude-code' as const, session: 's1' }
const h = (n: number) => n.toString(16).padStart(64, '0')
const child = { agent: 'sub1', type: 'Explore' }

describe('delegation receipt (I.delegation, V15)', () => {
  test('clean window: one model-written prompt segment, trusted and private, empty via', () => {
    const w = new Window()
    w.add('msg:1', originLabel('person'))
    const r = delegationReceipt({ ...base, ref: 'tool:a1', hash: h(1), child }, w)
    expect(r).toMatchObject({ handoff: 'delegation', from: 'working context', to: 'working context', actor: 'model', in: [], checks: [], pinned: [] })
    expect(r.out).toEqual([{ ref: 'tool:a1', hash: h(1), label: { origin: 'model', integrity: 'trusted', conf: 'private' } }])
    expect(r.meta).toEqual({ child, window: { integrity: 'trusted', conf: 'private', via: [] } })
    expect(r.agent).toBeUndefined()
  })

  test('the prompt takes the worst integrity and highest conf in the parent window, naming the refs', () => {
    const w = new Window()
    w.add('msg:1', originLabel('person'))
    w.add('tool:web', originLabel('web'))
    w.add('tool:env', { origin: 'local', integrity: 'trusted', conf: 'secret' })
    const r = delegationReceipt({ ...base, agent: 'parent2', ref: 'tool:a1', hash: h(1), child: { agent: { not_observable: 'no agent id' }, type: 'general' } }, w)
    expect((r.out as { label: unknown }[])[0]!.label).toEqual({ origin: 'model', integrity: 'untrusted', conf: 'secret' })
    expect((r.meta as { window: unknown }).window).toEqual({ integrity: 'untrusted', conf: 'secret', via: ['tool:web', 'tool:env'] })
    expect(r.agent).toBe('parent2')
  })

  test('a bad ref or hash throws', () => {
    expect(() => delegationReceipt({ ...base, ref: '', hash: h(1), child }, new Window())).toThrow()
    expect(() => delegationReceipt({ ...base, ref: 'tool:a1', hash: 'abc', child }, new Window())).toThrow()
    expect(() => delegationResult({ ...base, ref: 'tool:a1', hash: 'abc', child })).toThrow()
  })

  test('the result is an observation from the subagent: origin subagent, integrity not observable', () => {
    const r = delegationResult({ ...base, ref: 'tool:a1', hash: h(2), child })
    expect(r).toMatchObject({ handoff: 'observation', from: 'environment', to: 'working context', actor: 'subagent', in: [], meta: { child } })
    expect(r.out).toEqual([{ ref: 'tool:a1', hash: h(2), label: { origin: 'subagent', integrity: { not_observable: 'subagent result' }, conf: 'private' } }])
  })

  test('the prompt text is never stored, only its hash (V2)', async () => {
    const port = new MemoryPort()
    const wr = new Writer(port, { dir: DIR, chain: CHAIN, writer: 'a'.repeat(16), beatMs: 0 })
    const text = 'Find every caller of retryPolicy in src'
    const hash = await segmentHash([{ t: 'text', s: text }])
    wr.enqueue(delegationReceipt({ ...base, ref: 'tool:a1', hash, child }, new Window()))
    wr.enqueue(delegationResult({ ...base, ref: 'tool:a1', hash: h(3), child }))
    await wr.flush()
    expect((await readChain(port, DIR)).receipts.length).toBe(2)
    for (const body of port.files.values()) expect(body.includes('retryPolicy')).toBe(false)
  })

  test('approvals do not cross: a child citing the main agent grant gets approval.crossed warn', async () => {
    const port = new MemoryPort()
    const wr = new Writer(port, { dir: DIR, chain: CHAIN, writer: 'a'.repeat(16), beatMs: 0 })
    const ap = new Approvals()
    const g = ap.grant(wr, { ...base, mode: 'default', scope: 'session', ref: 'tool:t1' })
    wr.enqueue(delegationReceipt({ ...base, ref: 'tool:a1', hash: h(1), child }, new Window()))
    const c = ap.cite(g, 'sub1')
    wr.enqueue(() => ({ v: 1, ...base, agent: 'sub1', handoff: 'action', ...c.fields({ mode: 'default', decision: 'allow', by: 'person' }) }))
    await wr.flush()
    const act = (await readChain(port, DIR)).receipts.at(-1)!
    expect((act.checks as { name: string; result: unknown }[]).map(c => [c.name, c.result])).toEqual([['approval.reuse', 'pass'], ['approval.crossed', 'warn']])
  })
})
