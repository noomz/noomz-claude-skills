import { describe, expect, test } from 'claude-code/testing'

import { Approvals, crossedResult, grantReceipt, noGrantAuth, tallyUses, type Citation } from '../core/auth'
import { receiptHash } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import { readChain } from '../core/verify'
import { Writer, type SealHooks } from '../core/writer'

const DIR = '/root/claude-code/s1/c1'
const CHAIN = 'c1'
const NO = (reason: string) => ({ not_observable: reason })
/** [name, result, subject] of each stored check entry. */
const nrs = (cs: unknown) => (cs as { name: string; result: unknown; subject: string }[]).map(c => [c.name, c.result, c.subject])
const base = { chain: CHAIN, harness: 'claude-code' as const, session: 's1', at: '2026-12-11T00:00:00Z' }
const allowPerson = { mode: 'default', decision: 'allow' as const, by: 'person' as const }

function setup(opts: { maxQueue?: number } = {}) {
  const port = new MemoryPort()
  const w = new Writer(port, { dir: DIR, chain: CHAIN, beatMs: 0, writer: 'aaaaaaaaaaaaaaaa', ...opts })
  return { port, w, ap: new Approvals() }
}

/** An action receipt whose auth and checks come from the citation at seal time. */
const action = (c: Citation, ref: string, a = allowPerson) => () => ({
  ...base, handoff: 'action', from: 'working context', to: 'environment', actor: 'model', meta: { ref }, ...c.fields(a),
})

async function receipts(port: MemoryPort) {
  return (await readChain(port, DIR)).receipts
}

describe('grant receipt shape (I.auth)', () => {
  test('action by the person, no approval of its own, meta.grant', () => {
    const r = grantReceipt({ ...base, mode: 'default', scope: 'once', ref: 'tool:t1' })
    expect(r).toMatchObject({
      handoff: 'action', actor: 'person', principal: 'person',
      auth: { mode: 'default', decision: 'allow', by: 'person' },
      meta: { grant: { scope: 'once', ref: 'tool:t1' } },
    })
    expect('approval' in (r.auth as object)).toBe(false)
    expect('agent' in ((r.meta as { grant: object }).grant)).toBe(false)
  })
  test('a subagent grant names the agent; a missing ref is not observable', () => {
    const r = grantReceipt({ ...base, mode: NO('pi'), scope: 'session', for: 'ag1' })
    expect((r.meta as { grant: unknown }).grant).toEqual({ scope: 'session', agent: 'ag1', ref: NO('no tool ref') })
  })
  test('a bad scope throws in the builder', () => {
    expect(() => grantReceipt({ ...base, mode: 'default', scope: 'forever' as 'once' })).toThrow()
  })
})

describe('approval id and uses (V24)', () => {
  test('approval id is the hash of the stored grant line, enqueued before its action', async () => {
    const { port, w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once', ref: 'tool:t1' })
    w.enqueue(action(ap.cite(g, undefined), 'tool:t1'))
    await w.flush()
    const [grant, act] = await receipts(port)
    expect(grant!.seq).toBe(0)
    expect(act!.seq).toBe(1)
    const id = await receiptHash(grant!)
    expect(act!.auth).toEqual({ ...allowPerson, approval: { id, scope: 'once', uses: 1 } })
    const aid = (act!.auth as { approval: { id: string } }).approval.id
    expect(nrs(act!.checks)).toEqual([['approval.reuse', 'pass', aid], ['approval.crossed', 'pass', aid]])
    expect(JSON.stringify(grant)).not.toContain(id)
    expect(g.status).toBe('written')
    expect(ap.get(id)).toBe(g)
  })

  test('the id covers meta.gap when the grant is the first receipt after a drop', async () => {
    const { port, w, ap } = setup()
    let fail = true
    port.failWrite = p => fail && p.endsWith('.jsonl')
    w.enqueue({ ...base, handoff: 'observation' })
    await w.flush()
    fail = false
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once' })
    w.enqueue(action(ap.cite(g, undefined), 'tool:t1'))
    await w.flush()
    const [grant, act] = await receipts(port)
    expect((grant!.meta as { gap?: unknown }).gap).toEqual({ dropped: 1, reason: 'write failed' })
    expect((act!.auth as { approval: { id: string } }).approval.id).toBe(await receiptHash(grant!))
  })

  test('uses is fixed per attempt: two cites before one flush record 1 then 2', async () => {
    const { port, w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'session' })
    const c1 = ap.cite(g, undefined), c2 = ap.cite(g, undefined)
    w.enqueue(action(c1, 'tool:a'))
    w.enqueue(action(c2, 'tool:b'))
    await w.flush()
    const rs = await receipts(port)
    expect(rs.slice(1).map(r => (r.auth as { approval: { uses: number } }).approval.uses)).toEqual([1, 2])
  })

  test('uses survive a rollback receipt in the same chain', async () => {
    const { port, w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once' })
    w.enqueue(action(ap.cite(g, undefined), 'tool:a'))
    w.enqueue({ ...base, handoff: 'rollback', from: 'session history', to: 'working context' })
    w.enqueue(action(ap.cite(g, undefined), 'tool:a'))
    await w.flush()
    const last = (await receipts(port)).at(-1)!
    expect((last.auth as { approval: { uses: number } }).approval.uses).toBe(2)
  })

  test('a grant whose batch fails reads as grant lost in a later batch', async () => {
    const { port, w, ap } = setup()
    let fail = true
    port.failWrite = p => fail && p.endsWith('.jsonl')
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once' })
    await w.flush()
    fail = false
    expect(g.status).toBe('lost')
    w.enqueue(action(ap.cite(g, undefined), 'tool:a'))
    await w.flush()
    const [act] = await receipts(port)
    expect((act!.auth as { approval: unknown }).approval).toEqual(NO('grant lost'))
    expect(nrs(act!.checks)).toEqual([['approval.reuse', NO('grant lost'), 'grant lost'], ['approval.crossed', NO('grant lost'), 'grant lost'], ['chain.gap', 'note', CHAIN]])
  })

  test('a grant dropped by queue overflow reads as grant lost', async () => {
    const { port, w, ap } = setup({ maxQueue: 1 })
    w.enqueue({ ...base, handoff: 'observation' })
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'once' })
    expect(g.status).toBe('lost')
    await w.flush()
    w.enqueue(action(ap.cite(g, undefined), 'tool:a'))
    await w.flush()
    const act = (await receipts(port)).at(-1)!
    expect((act.auth as { approval: unknown }).approval).toEqual(NO('grant lost'))
  })

  test('a grant with a bad scope never throws from the hook; it is a drop and reads as lost', async () => {
    const { w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'bogus' as 'once' })
    await w.flush()
    expect(g.status).toBe('lost')
  })

  test('no grant seen: approval is not observable, never omitted', () => {
    expect(noGrantAuth({ mode: 'auto', decision: 'allow', by: 'mode' })).toEqual({
      mode: 'auto', decision: 'allow', by: 'mode', approval: NO('no grant seen'),
    })
  })
})

describe('approval.crossed (V15)', () => {
  test('main on both sides passes; same subagent passes', () => {
    expect(crossedResult(undefined, undefined)).toBe('pass')
    expect(crossedResult('ag1', 'ag1')).toBe('pass')
  })
  test('a child citing a main grant, or another child, warns', () => {
    expect(crossedResult(undefined, 'ag1')).toBe('warn')
    expect(crossedResult('ag1', undefined)).toBe('warn')
    expect(crossedResult('ag1', 'ag2')).toBe('warn')
  })
  test('an agent that is not observable gives not observable, never pass', () => {
    expect(crossedResult(NO('x'), undefined)).toEqual(NO('agent not observable'))
    expect(crossedResult(undefined, NO('x'))).toEqual(NO('agent not observable'))
  })
  test('written on the citing action: a child action under a main grant records warn', async () => {
    const { port, w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'session' })
    w.enqueue(action(ap.cite(g, 'ag1'), 'tool:a'))
    await w.flush()
    const act = (await receipts(port)).at(-1)!
    expect(nrs(act.checks).map(c => c.slice(0, 2))).toEqual([['approval.reuse', 'pass'], ['approval.crossed', 'warn']])
  })
})

describe('resume and the reader', () => {
  test('hydrate recomputes ids, keeps the grant agent and continues uses', async () => {
    const { port, w, ap } = setup()
    const g = ap.grant(w, { ...base, mode: 'default', scope: 'session', for: 'ag1' })
    w.enqueue(action(ap.cite(g, 'ag1'), 'tool:a'))
    w.enqueue(action(ap.cite(g, 'ag1'), 'tool:b'))
    await w.flush()
    const ap2 = await new Approvals().hydrate(await receipts(port))
    const g2 = ap2.get(g.id!)!
    expect(g2).toBeDefined()
    expect(g2.uses).toBe(2)
    expect(g2.agent).toBe('ag1')
    const c = ap2.cite(g2, undefined)
    expect(c.uses).toBe(3)
    expect(c.fields(allowPerson).checks.find(x => x.name === 'approval.crossed')!.result).toBe('warn')
  })

  test('tallyUses sums each linked chain\'s highest count', () => {
    const ap = (chain: string, id: string, uses: number) => ({ chain, auth: { approval: { id, scope: 'once', uses } } })
    const t = tallyUses([ap('A', 'g', 1), ap('A', 'g', 2), ap('B', 'g', 1), ap('A', 'h', 1), { chain: 'A', auth: { approval: NO('grant lost') } }])
    expect(t.get('g')).toEqual({ scope: 'once', uses: 3, chains: ['A', 'B'] })
    expect(t.get('h')).toEqual({ scope: 'once', uses: 1, chains: ['A'] })
    expect(t.size).toBe(2)
  })
})

describe('Writer seal hooks', () => {
  const rec = () => {
    const log: string[] = []
    const h: SealHooks = { sealed: (s, hash) => log.push('sealed ' + s + ' ' + hash.length), settled: ok => log.push('settled ' + ok) }
    return { log, h }
  }
  test('sealed then settled true on a written batch', async () => {
    const { w } = setup()
    const { log, h } = rec()
    w.enqueue({ ...base, handoff: 'observation' }, h)
    await w.flush()
    expect(log).toEqual(['sealed 0 64', 'settled true'])
  })
  test('settled false on a closed writer, a throwing body and a failed batch', async () => {
    const { port, w } = setup()
    const a = rec(), b = rec(), c = rec()
    w.enqueue(() => { throw new Error('bad') }, a.h)
    port.failWrite = () => true
    w.enqueue({ ...base, handoff: 'observation' }, b.h)
    await w.flush()
    await w.close()
    w.enqueue({ ...base, handoff: 'observation' }, c.h)
    expect(a.log).toEqual(['settled false'])
    expect(b.log).toEqual(['sealed 0 64', 'settled false'])
    expect(c.log).toEqual(['settled false'])
  })
  test('a throwing hook never breaks the write', async () => {
    const { port, w } = setup()
    w.enqueue({ ...base, handoff: 'observation' }, { sealed: () => { throw new Error('x') }, settled: () => { throw new Error('y') } })
    w.enqueue({ ...base, handoff: 'observation' })
    await w.flush()
    expect((await receipts(port)).length).toBe(2)
  })
})
