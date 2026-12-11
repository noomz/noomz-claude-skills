import { describe, expect, test } from 'claude-code/testing'

import { Assembler } from '../core/assembly'
import { receiptHash, segmentHash } from '../core/hash'
import { MemoryPort } from '../core/memory-port'
import {
  contentWords, normalizeRule, parseMarkers, Pins, restoreBlock, rereadRule, ruleHash, RESTORE_HEADER,
  scanSegment, survival, survivalCheck,
} from '../core/pins'
import { forkReceipt } from '../core/session'
import { readChain } from '../core/verify'
import { Writer } from '../core/writer'

const DIR = '/root/claude-code/s1/c1'
const CHAIN = 'c1'
const NO = (reason: string) => ({ not_observable: reason })
const base = { chain: CHAIN, harness: 'claude-code' as const, session: 's1', at: '2026-12-11T00:00:00Z' }
const person = { origin: 'person' as const }
const obs = (ref: string) => ({ ...base, handoff: 'observation', from: 'environment', to: 'working context', actor: 'person', meta: { ref } })
const PROMPT = 'please fix the tests\nreceipt-pin: never delete files under data/\n  RECEIPT-PIN:   ask before   any git push  \nthanks'

function setup(opts: { maxQueue?: number; dir?: string; chain?: string } = {}) {
  const port = new MemoryPort()
  const chain = opts.chain ?? CHAIN
  const w = new Writer(port, { dir: opts.dir ?? DIR, chain, beatMs: 0, writer: 'aaaaaaaaaaaaaaaa', maxQueue: opts.maxQueue })
  return { port, w, pins: new Pins(chain) }
}

async function addPrompt(s: ReturnType<typeof setup>, text = PROMPT, ref = 'msg:u1') {
  const scan = await scanSegment(text, person)
  return s.pins.add(s.w, obs(ref), ref, scan.markers)
}

async function allText(port: MemoryPort, dir = DIR) {
  const names = await port.list(dir)
  return (await Promise.all(names.map(n => port.read(dir + '/' + n)))).join('\n')
}

describe('marker parse (V22)', () => {
  test('case-insensitive marker at line start, leading spaces or tabs allowed, 1-based lines', () => {
    expect(parseMarkers(PROMPT)).toEqual([
      { line: 2, rule: 'never delete files under data/' },
      { line: 3, rule: 'ask before any git push' },
    ])
    expect(parseMarkers('\treceipt-pin: tabbed')).toEqual([{ line: 1, rule: 'tabbed' }])
  })
  test('CRLF and CR line ends count lines the same', () => {
    expect(parseMarkers('a\r\nreceipt-pin: x\rreceipt-pin: y')).toEqual([{ line: 2, rule: 'x' }, { line: 3, rule: 'y' }])
  })
  test('an empty rule or a marker inside a line makes no pin', () => {
    expect(parseMarkers('receipt-pin:   \nsee receipt-pin: not here\nreceipt-pins: no')).toEqual([])
  })
  test('only person origin pins; any other origin is foreign', async () => {
    expect(await scanSegment(PROMPT, { origin: 'web' })).toEqual({ markers: [], foreign: true })
    expect(await scanSegment('plain text', { origin: 'tool:Read' })).toEqual({ markers: [], foreign: false })
    expect((await scanSegment(PROMPT, { origin: 'harness' })).foreign).toBe(true)
    const p = await scanSegment(PROMPT, person)
    expect(p.foreign).toBe(false)
    expect(p.markers[1]).toEqual({ line: 3, rule: 'ask before any git push', hash: await segmentHash([{ t: 'text', s: 'ask before any git push' }]) })
  })
  test('add hash: whitespace collapsed and trimmed, no Unicode normalization', async () => {
    expect(normalizeRule('  a \t  b  ')).toBe('a b')
    expect(await ruleHash('  a   b ')).toBe(await segmentHash([{ t: 'text', s: 'a b' }]))
    const precomposed = 'caf' + String.fromCharCode(0xe9)
    const decomposed = 'cafe' + String.fromCharCode(0x301)
    expect(await ruleHash(precomposed)).not.toBe(await ruleHash(decomposed))
  })
})

describe('pin ids and the add op (I.pin)', () => {
  test('one receipt adds two pins; id = <add-receipt hash>:<line>; text never stored (V2)', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    await s.w.flush()
    const [r] = (await readChain(s.port, DIR)).receipts
    const h = await receiptHash(r!)
    expect(a!.id).toBe(h + ':2')
    expect(b!.id).toBe(h + ':3')
    expect(r!.pinned).toEqual([
      { op: 'add', ref: 'msg:u1', line: 2, hash: await ruleHash('never delete files under data/') },
      { op: 'add', ref: 'msg:u1', line: 3, hash: await ruleHash('ask before any git push') },
    ])
    const stored = await allText(s.port)
    expect(stored.includes('never delete')).toBe(false)
    expect(stored.includes('git push')).toBe(false)
  })
  test('a dropped add receipt leaves no id and no active pin', async () => {
    const s = setup({ maxQueue: 0 })
    const [a] = await addPrompt(s)
    await s.w.flush()
    expect(a!.status).toBe('lost')
    expect(a!.id).toBe(undefined)
    expect(s.pins.active()).toEqual([])
  })
  test('unpin removes from the active set and writes a drop op with the id', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    const ops = s.pins.drop(a!)
    s.w.enqueue(() => ({ ...base, handoff: 'action', actor: 'person', pinned: ops() }))
    await s.w.flush()
    expect(s.pins.active()).toEqual([b!])
    const [, r] = (await readChain(s.port, DIR)).receipts
    expect(r!.pinned).toEqual([{ op: 'drop', pin: a!.id }])
  })
})

describe('survival check (V23)', () => {
  const rule = 'never delete files under data directory'
  test('verbatim after whitespace normalization', () => {
    expect(survival(rule, 'Summary: never  delete\nfiles under data directory, ok')).toBe('verbatim')
  })
  test('content words drop stopwords and fold case', () => {
    expect([...contentWords(rule)]).toEqual(['never', 'delete', 'files', 'data', 'directory'])
    expect([...contentWords('Ask BEFORE git-push')]).toEqual(['ask', 'before', 'git', 'push'])
  })
  test('exactly 0.6 is partial, just under is missing', () => {
    expect(survival(rule, 'NEVER delete the files')).toBe('partial')
    expect(survival(rule, 'never delete')).toBe('missing')
    const ten = 'w1 w2 w3 w4 w5 w6 w7 w8 w9 w10'
    expect(survival(ten, 'w1 w2 w3 w4 w5 w6')).toBe('partial')
    expect(survival(ten, 'w1 w2 w3 w4 w5')).toBe('missing')
  })
  test('a rule with no content words is verbatim or missing', () => {
    expect(survival('to be or not to be', 'x to be or not to be y')).toBe('verbatim')
    expect(survival('to be or not to be', 'to be')).toBe('missing')
  })
  test('after-text not visible or pin text unavailable is not observable', () => {
    expect(survival(rule, undefined)).toEqual(NO('after-text not visible'))
    expect(survival(rule, NO('no summary'))).toEqual(NO('no summary'))
    expect(survival(NO('pin text unavailable'), 'x')).toEqual(NO('pin text unavailable'))
  })
  test('pin.survival level: verbatim pass, partial and missing warn', () => {
    expect(survivalCheck('verbatim')).toBe('pass')
    expect(survivalCheck('partial')).toBe('warn')
    expect(survivalCheck('missing')).toBe('warn')
    expect(survivalCheck(NO('x'))).toEqual(NO('x'))
  })
  test('compaction receipt carries one check op per active pin, ids at seal time', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    s.pins.drop(b!)
    const checks = s.pins.survival('kept: never delete files under data/')
    s.w.enqueue(() => ({ ...base, handoff: 'compaction', pinned: checks() }))
    await s.w.flush()
    const [, r] = (await readChain(s.port, DIR)).receipts
    expect(r!.pinned).toEqual([{ op: 'check', pin: a!.id, result: 'verbatim' }])
  })
})

describe('restore block (V23)', () => {
  test('fixed header then active pins one per line in add order', () => {
    expect(restoreBlock(['b  rule', 'a rule'])).toBe(RESTORE_HEADER + '\nb rule\na rule')
    expect(RESTORE_HEADER).toBe('Pinned rules (restored by handoff-receipt):')
  })
  test('restore is its own context-assembly receipt by plugin:handoff-receipt with restore ops', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    const res = (await s.pins.restore())!
    expect(res.text).toBe('Pinned rules (restored by handoff-receipt):\nnever delete files under data/\nask before any git push')
    expect(res.hash).toBe(await segmentHash([{ t: 'text', s: res.text }]))
    const label = { origin: 'plugin:handoff-receipt', integrity: 'trusted', conf: 'private' }
    const lazy = await new Assembler({ tap: 'receipts.restore' }).next([{ ref: 'msg:r1', hash: res.hash }], {
      ...base, from: 'session history', to: 'working context', actor: 'plugin:handoff-receipt', principal: 'person',
      in: [], out: [{ ref: 'msg:r1', hash: res.hash, label }],
    })
    s.w.enqueue(ctx => ({ ...lazy(ctx), pinned: res.pinned() }))
    await s.w.flush()
    const [, r] = (await readChain(s.port, DIR)).receipts
    expect(r).toMatchObject({ handoff: 'context assembly', actor: 'plugin:handoff-receipt' })
    expect(r!.pinned).toEqual([{ op: 'restore', pin: a!.id }, { op: 'restore', pin: b!.id }])
    expect((await allText(s.port)).includes('Pinned rules')).toBe(false)
  })
  test('nothing active: no restore', async () => {
    expect(await setup().pins.restore()).toBe(undefined)
  })
})

describe('resume and fork (V22, V11)', () => {
  test('hydrate replays add and drop; reread checks the text against the hash', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    const drop = s.pins.drop(a!)
    s.w.enqueue(() => ({ ...base, handoff: 'action', actor: 'person', pinned: drop() }))
    await s.w.flush()
    const { receipts } = await readChain(s.port, DIR)
    const h = await new Pins(CHAIN).hydrate(receipts)
    const act = h.active()
    expect(act.map(p => p.id)).toEqual([b!.id])
    expect(act[0]!.text).toEqual(NO('pin text unavailable'))
    expect(h.survival('anything')()).toEqual([{ op: 'check', pin: b!.id, result: NO('pin text unavailable') }])
    expect(await h.reread(act[0]!, PROMPT)).toBe('ask before any git push')
    expect(await h.reread(act[0]!, PROMPT.replace('git push', 'git pull'))).toEqual(NO('pin text unavailable'))
    expect(await h.reread(act[0]!, undefined)).toEqual(NO('pin text unavailable'))
  })
  test('rereadRule needs the marker on the stored line', async () => {
    const hash = await ruleHash('ask before any git push')
    expect(await rereadRule(PROMPT, 3, hash)).toBe('ask before any git push')
    expect(await rereadRule(PROMPT, 2, hash)).toEqual(NO('pin text unavailable'))
  })
  test('a fork inherits active pins as inherit ops on its first receipt and hydrates them from the parent', async () => {
    const s = setup()
    const [a, b] = await addPrompt(s)
    s.pins.drop(a!)
    await s.w.flush()
    const ops = s.pins.inheritOps()
    expect(ops).toEqual([{ op: 'inherit', pin: b!.id!, chain: CHAIN }])

    const forked = Pins.fork(s.pins, 'c2')
    expect(forked.active().map(p => [p.id, p.text])).toEqual([[b!.id, 'ask before any git push']])

    const cov = { status: 'observable' as const }
    const coverage = { observation: cov, 'context assembly': cov, compaction: cov, 'memory write': cov, consolidation: cov, action: cov, rollback: cov, delegation: cov }
    const DIR2 = '/root/claude-code/s2/c2'
    const c = setup({ dir: DIR2, chain: 'c2' })
    c.w.enqueue(forkReceipt({ ...base, chain: 'c2', session: 's2', coverage, parentChain: CHAIN, parentSeq: 0, kind: 'fork', inherit: ops }))
    await c.w.flush()
    const child = (await readChain(c.port, DIR2)).receipts
    const parent = (await readChain(s.port, DIR)).receipts
    const h = await new Pins('c2').hydrate(child, { [CHAIN]: parent })
    const [p] = h.active()
    expect([p!.id, p!.ref, p!.line, p!.origin]).toEqual([b!.id, 'msg:u1', 3, CHAIN])
    expect(await h.reread(p!, PROMPT)).toBe('ask before any git push')
    expect(h.inheritOps()).toEqual(ops)
  })
})
