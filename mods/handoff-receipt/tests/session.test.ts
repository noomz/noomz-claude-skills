import { describe, expect, test } from 'claude-code/testing'

import { seal } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import {
  chainDir, checkCoverage, closeReceipt, forkReceipt, HANDOFFS, newChainId, openReceipt,
  parentFromEnv, planResume, resumeChain, startChain, type Coverage,
} from '../core/session'
import { readChain, verify } from '../core/verify'

const ROOT = 'root'
const AT = '2026-12-11T00:00:00Z'
const coverage = (): Coverage => ({
  observation: { status: 'observable' },
  'context assembly': { status: 'partly', reason: 'sections and instruction files, not the sent bytes' },
  compaction: { status: 'observable' },
  'memory write': { status: 'partly', reason: 'file tools only' },
  consolidation: { status: 'not_observable', reason: 'no consolidation event' },
  action: { status: 'observable' },
  rollback: { status: 'observable' },
  delegation: { status: 'partly', reason: 'child side not linked' },
})

function clock(start = 10_000_000) {
  let t = start
  return { now: () => t, advance: (ms: number) => { t += ms } }
}
const wopts = (c: { now: () => number }, writer: string) => ({ writer, beatMs: 0, now: c.now })
const receipts = async (port: MemoryPort, dir: string) => (await readChain(port, dir)).receipts

describe('open receipt (V9, I.session, I.coverage)', () => {
  test('builder key set matches the I.chain session vector', async () => {
    const r = openReceipt({ chain: 'c0ffee00c0ffee00c0ffee00c0ffee00', harness: 'pi', session: 's1', at: AT, coverage: coverage() })
    const { meta, pinned, ...bare } = r
    expect(pinned).toEqual([])
    expect((meta as { coverage: unknown }).coverage).toEqual(coverage())
    expect((await seal(bare, 0)).hash).toBe('dbdfd605377bfdb4a1db6210e8d0ae7dbe06a814695dffcc26e409ae0727b58c')
  })

  test('startChain mints a 128-bit chain id and writes the open receipt first at seq 0', async () => {
    const port = new MemoryPort()
    const c = clock()
    const s = startChain(port, ROOT, { harness: 'claude-code', session: 'S1', at: AT, coverage: coverage() }, wopts(c, 'a'.repeat(16)))
    expect(s.chain).toMatch(/^[0-9a-f]{32}$/)
    expect(s.dir).toBe('root/claude-code/S1/' + s.chain)
    s.writer.enqueue({ v: 1, chain: s.chain, handoff: 'observation', at: AT })
    await s.writer.flush()
    const rs = await receipts(port, s.dir)
    expect(rs[0]!.seq).toBe(0)
    expect(rs[0]!.handoff).toBe('session')
    expect((rs[0]!.meta as { coverage: unknown }).coverage).toEqual(coverage())
    expect((await verify(port, s.dir, { now: c.now })).integrity).toEqual({ status: 'intact' })
  })

  test('newChainId is 16 random bytes', () => {
    const a = newChainId()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(newChainId()).not.toBe(a)
  })

  test('coverage must name exactly the eight hand-offs; partly and not_observable need a reason', () => {
    expect(HANDOFFS.length).toBe(8)
    expect(() => checkCoverage(coverage())).not.toThrow()
    const missing = coverage() as Record<string, unknown>
    delete missing.rollback
    expect(() => checkCoverage(missing)).toThrow()
    expect(() => checkCoverage({ ...coverage(), session: { status: 'observable' } })).toThrow()
    expect(() => checkCoverage({ ...coverage(), consolidation: { status: 'not_observable' } })).toThrow()
    expect(() => checkCoverage({ ...coverage(), action: { status: 'maybe', reason: 'x' } })).toThrow()
    expect(() => openReceipt({ chain: 'c', harness: 'pi', session: 's', at: AT, coverage: {} as Coverage })).toThrow()
  })

  test('pi without a session lives under no-session and records the session as not observable', () => {
    expect(chainDir(ROOT, 'pi', undefined, 'abc')).toBe('root/pi/no-session/abc')
    expect(() => chainDir(ROOT, 'claude-code', undefined, 'abc')).toThrow()
    expect(() => chainDir(ROOT, 'pi', '../x', 'abc')).toThrow()
    const r = openReceipt({ chain: 'abc', harness: 'pi', at: AT, coverage: coverage() })
    expect(r.session).toEqual({ not_observable: 'no session' })
  })

  test('close receipt carries meta.closed and verifies as closed', async () => {
    const port = new MemoryPort()
    const c = clock()
    const s = startChain(port, ROOT, { harness: 'pi', session: 's1', at: AT, coverage: coverage() }, wopts(c, 'a'.repeat(16)))
    s.writer.enqueue(closeReceipt({ chain: s.chain, harness: 'pi', session: 's1', at: AT }))
    await s.writer.close()
    expect((await verify(port, s.dir, { now: c.now })).lifecycle).toBe('closed')
  })
})

describe('child link from the environment (V30)', () => {
  test('a child of Claude Code names its parent session', () => {
    expect(parentFromEnv({ CLAUDE_CODE_SESSION_ID: 'P' }, 'me')).toEqual({ harness: 'claude-code', session: 'P' })
  })
  test('a child of pi names its parent session', () => {
    expect(parentFromEnv({ PI_SESSION_ID: 'P', PI_SESSION_FILE: '/x.jsonl' }, 'me')).toEqual({ harness: 'pi', session: 'P' })
  })
  test('the process own session id is never its parent', () => {
    expect(parentFromEnv({ CLAUDE_CODE_SESSION_ID: 'me' }, 'me')).toBeUndefined()
    expect(parentFromEnv({})).toBeUndefined()
  })
  test('both harness variables from other sessions: ambiguous, not guessed (C10)', () => {
    expect(parentFromEnv({ CLAUDE_CODE_SESSION_ID: 'A', PI_SESSION_ID: 'B' }, 'me')).toEqual({ not_observable: 'ambiguous parent environment' })
    expect(parentFromEnv({ CLAUDE_CODE_SESSION_ID: 'A', PI_SESSION_ID: 'me' }, 'me')).toEqual({ harness: 'claude-code', session: 'A' })
  })
  test('the open receipt carries meta.parent', () => {
    const r = openReceipt({ chain: 'c', harness: 'pi', session: 's', at: AT, coverage: coverage(), parent: { harness: 'claude-code', session: 'P' } })
    expect((r.meta as { parent: unknown }).parent).toEqual({ harness: 'claude-code', session: 'P' })
    expect((r.meta as { from?: unknown }).from).toBeUndefined()
  })
})

describe('resume rule (V10)', () => {
  async function oldChain(opts: { close?: boolean } = {}) {
    const port = new MemoryPort()
    const c = clock()
    const s = startChain(port, ROOT, { harness: 'pi', session: 's1', at: AT, coverage: coverage() }, wopts(c, 'a'.repeat(16)))
    s.writer.enqueue({ v: 1, chain: s.chain, harness: 'pi', session: 's1', handoff: 'observation', at: AT })
    if (opts.close) s.writer.enqueue(closeReceipt({ chain: s.chain, harness: 'pi', session: 's1', at: AT }))
    await s.writer.close()
    return { port, c, old: s }
  }

  test('dead writer with a verifying tail continues the chain; the resume receipt comes first', async () => {
    const { port, c, old } = await oldChain()
    c.advance(120_000)
    const r = await resumeChain(port, ROOT, old.dir, { harness: 'pi', session: 's1', at: AT, coverage: coverage() }, wopts(c, 'b'.repeat(16)))
    expect(r.plan.mode).toBe('continue')
    expect(r.chain).toBe(old.chain)
    r.writer.enqueue({ v: 1, chain: r.chain, handoff: 'action', at: AT })
    await r.writer.flush()
    const rs = await receipts(port, old.dir)
    expect(rs.map(x => x.seq)).toEqual([0, 1, 2, 3])
    expect(rs[2]!.handoff).toBe('session')
    expect(rs[2]!.meta).toEqual({ resumed: true })
    const v = await verify(port, old.dir, { now: c.now })
    expect(v.integrity).toEqual({ status: 'intact' })
    expect(v.notes).toEqual([])
  })

  test('live writer starts a new chain whose single open receipt cites the old chain, head seq and "writer live"', async () => {
    const { port, c, old } = await oldChain()
    c.advance(10_000)
    const r = await resumeChain(port, ROOT, old.dir, { harness: 'pi', session: 's1', at: AT, coverage: coverage() }, wopts(c, 'b'.repeat(16)))
    expect(r.plan.mode).toBe('new')
    expect(r.chain).not.toBe(old.chain)
    await r.writer.flush()
    const rs = await receipts(port, r.dir)
    expect(rs.length).toBe(1)
    expect(rs[0]!.seq).toBe(0)
    expect(rs[0]!.meta).toEqual({ coverage: coverage(), resumed: true, from: { chain: old.chain, seq: 1, reason: 'writer live' } })
    expect((await receipts(port, old.dir)).length).toBe(2)
  })

  test('dead writer with a tampered tail starts a new chain citing the reason', async () => {
    const { port, c, old } = await oldChain()
    const name = old.dir + '/0-1-' + 'a'.repeat(16) + '.jsonl'
    port.files.set(name, port.files.get(name)!.replace('"handoff":"observation"', '"handoff":"action"'))
    c.advance(120_000)
    const plan = await planResume(port, old.dir, c.now)
    expect(plan).toEqual({ mode: 'new', from: { chain: old.chain, seq: 1, reason: 'tail does not verify: head hash mismatch' } })
  })

  test('a missing or empty old chain has no seq to cite: sentinel, not a guess', async () => {
    const port = new MemoryPort()
    const plan = await planResume(port, 'root/pi/s1/' + 'd'.repeat(32), () => 0)
    expect(plan).toEqual({ mode: 'new', from: { chain: 'd'.repeat(32), seq: { not_observable: 'no receipts' }, reason: 'no receipts' } })
  })

  test('close then resume inside 90 s continues (closed beats a fresh beat), reopens, and closes again', async () => {
    const { port, c, old } = await oldChain({ close: true })
    c.advance(5_000)
    const r = await resumeChain(port, ROOT, old.dir, { harness: 'pi', session: 's1', at: AT, coverage: coverage() }, wopts(c, 'b'.repeat(16)))
    expect(r.plan.mode).toBe('continue')
    await r.writer.flush()
    expect((await verify(port, old.dir, { now: c.now })).lifecycle).toBe('open-live')
    r.writer.enqueue(closeReceipt({ chain: r.chain, harness: 'pi', session: 's1', at: AT }))
    await r.writer.close()
    const v = await verify(port, old.dir, { now: c.now })
    expect(v.lifecycle).toBe('closed')
    expect(v.integrity).toEqual({ status: 'intact' })
  })

  test('two simultaneous resumes may both continue: a note, not tampering', async () => {
    const { port, c, old } = await oldChain()
    c.advance(120_000)
    const o = { harness: 'pi' as const, session: 's1', at: AT, coverage: coverage() }
    const [a, b] = await Promise.all([
      resumeChain(port, ROOT, old.dir, o, wopts(c, 'b'.repeat(16))),
      resumeChain(port, ROOT, old.dir, o, wopts(c, 'c'.repeat(16))),
    ])
    expect([a.plan.mode, b.plan.mode]).toEqual(['continue', 'continue'])
    await a.writer.flush()
    await b.writer.flush()
    const v = await verify(port, old.dir, { now: c.now })
    expect(v.integrity).toEqual({ status: 'intact' })
    expect(v.notes).toContain('concurrent writers')
  })

  test('a new chain on resume keeps pins as inherit ops', async () => {
    const { port, c, old } = await oldChain()
    const inherit = [{ op: 'inherit' as const, pin: 'e'.repeat(64), chain: old.chain }]
    const r = await resumeChain(port, ROOT, old.dir, { harness: 'pi', session: 's1', at: AT, coverage: coverage(), inherit }, wopts(c, 'b'.repeat(16)))
    expect(r.plan.mode).toBe('new')
    await r.writer.flush()
    expect((await receipts(port, r.dir))[0]!.pinned).toEqual(inherit)
  })
})

describe('fork, clone, branch (V11)', () => {
  test('a fork is a new chain in its own session folder, linked to parent chain and seq, with inherit ops first', async () => {
    const port = new MemoryPort()
    const c = clock()
    const parent = 'f'.repeat(32)
    const inherit = [{ op: 'inherit' as const, pin: '1'.repeat(64), chain: parent }]
    const chain = newChainId()
    const receipt = forkReceipt({ chain, harness: 'claude-code', session: 'S2', at: AT, coverage: coverage(), parentChain: parent, parentSeq: 7, kind: 'branch', inherit })
    expect(receipt.meta).toEqual({ coverage: coverage(), from: { chain: parent, seq: 7, reason: 'branch' } })
    expect(receipt.pinned).toEqual(inherit)
    const s = startChain(port, ROOT, { chain, harness: 'claude-code', session: 'S2', at: AT, coverage: coverage(), inherit, from: { chain: parent, seq: 7, reason: 'fork' } }, wopts(c, 'a'.repeat(16)))
    await s.writer.flush()
    expect(s.dir).toBe('root/claude-code/S2/' + chain)
    expect((await verify(port, s.dir, { now: c.now })).integrity).toEqual({ status: 'intact' })
  })
})
