// Chain verifier (V7, V31). Four independent axes: integrity, lifecycle, gaps,
// notes. Read-only; works on any StoragePort.
import { GENESIS_PREV, receiptHash } from './hash'
import { join, type StoragePort } from './port'
import type { Head } from './writer'

export type Receipt = Record<string, unknown> & { seq: number; prev: string }

export type Verdict = {
  integrity: { status: 'intact' } | { status: 'tampered'; reason: string; seq?: number }
  lifecycle: 'closed' | 'open-live' | 'open-dead'
  /** gap receipts, the drops they report, and drops head.json still holds. */
  gaps: { receipts: number; dropped: number; head: number }
  /** head-stale | no-head | concurrent writers | no receipts */
  notes: string[]
  tail?: { seq: number; hash: string }
  receipts: number
}

export type ChainFiles = {
  receipts: Receipt[]
  /** writer id per receipt, from the batch file name. */
  writers: string[]
  head?: Head
  problem?: { reason: string; seq?: number }
}

export const LIVE_MS = 90_000
const BATCH = /^(\d+)-(\d+)-([0-9a-f]+)\.jsonl$/

function asHead(text: string | undefined): Head | undefined {
  if (text === undefined) return undefined
  try {
    const h = JSON.parse(text)
    const ok = h && typeof h.chain === 'string' && Number.isInteger(h.seq) && typeof h.hash === 'string' &&
      Number.isInteger(h.dropped) && typeof h.writer === 'string' && Number.isInteger(h.beat)
    return ok ? (h as Head) : undefined
  } catch {
    return undefined
  }
}

/** Read every batch file and head.json of a chain folder. Stops at the first structural problem. */
export async function readChain(port: StoragePort, dir: string): Promise<ChainFiles> {
  const out: ChainFiles = { receipts: [], writers: [] }
  out.head = asHead(await port.read(join(dir, 'head.json')))
  // Batch files are ordered by first seq as a number (V5 names), then writer; a
  // string sort would put 10-10-* before 2-2-*.
  const key = (n: string) => { const m = BATCH.exec(n); return m ? [Number(m[1]), m[3]!] as const : [Infinity, n] as const }
  const names = (await port.list(dir)).filter(n => n.endsWith('.jsonl')).sort((a, b) => {
    const x = key(a), y = key(b)
    return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)
  })
  for (const name of names) {
    const m = BATCH.exec(name)
    if (!m) {
      out.problem ??= { reason: 'unrecognised file ' + name }
      continue
    }
    const first = Number(m[1]!)
    const last = Number(m[2]!)
    const text = (await port.read(join(dir, name))) ?? ''
    const raw = text.split('\n')
    if (raw.pop() !== '') {
      out.problem ??= { reason: 'torn batch ' + name, seq: first }
      continue
    }
    let bad = raw.length !== last - first + 1
    const parsed: Receipt[] = []
    for (const line of raw) {
      try {
        const r = JSON.parse(line)
        if (!r || typeof r !== 'object' || Array.isArray(r) || !Number.isInteger(r.seq) || typeof r.prev !== 'string') bad = true
        else parsed.push(r as Receipt)
      } catch {
        bad = true
      }
    }
    if (!bad) bad = parsed.some((r, i) => r.seq !== first + i)
    if (bad) {
      out.problem ??= { reason: 'batch mismatch ' + name, seq: first }
      continue
    }
    for (const r of parsed) {
      out.receipts.push(r)
      out.writers.push(m[3]!)
    }
  }
  return out
}

export async function verify(port: StoragePort, dir: string, opts: { now?: () => number } = {}): Promise<Verdict> {
  const now = (opts.now ?? Date.now)()
  const chainId = dir.replace(/\/+$/, '').split('/').pop()
  const { receipts, writers, head, problem } = await readChain(port, dir)
  const notes: string[] = []
  let tampered: { reason: string; seq?: number } | undefined = problem

  // Group by seq; a repeat under the same writer is tampering, under different writers a note.
  const bySeq = new Map<number, { r: Receipt; w: string; hash: string }[]>()
  let concurrent = false
  for (let i = 0; i < receipts.length; i++) {
    const r = receipts[i]!
    let hash: string
    try {
      hash = await receiptHash(r)
    } catch {
      tampered ??= { reason: 'invalid receipt', seq: r.seq }
      continue
    }
    if (r.chain !== chainId) tampered ??= { reason: 'foreign receipt', seq: r.seq }
    const slot = bySeq.get(r.seq) ?? []
    if (slot.some(x => x.w === writers[i]!)) tampered ??= { reason: 'duplicate seq', seq: r.seq }
    else if (slot.length) concurrent = true
    slot.push({ r, w: writers[i]!, hash })
    bySeq.set(r.seq, slot)
  }

  const seqs = [...bySeq.keys()].sort((a, b) => a - b)
  const tailSeq = seqs.length ? seqs[seqs.length - 1]! : -1
  for (let s = 0; s <= tailSeq && !tampered; s++) {
    const slot = bySeq.get(s)
    if (!slot) {
      tampered = { reason: 'missing seq', seq: s }
      break
    }
    const prevHashes = s === 0 ? [GENESIS_PREV] : (bySeq.get(s - 1) ?? []).map(x => x.hash)
    for (const x of slot) {
      if (!prevHashes.includes(x.r.prev)) {
        tampered ??= { reason: s === 0 ? 'bad genesis' : 'hash mismatch', seq: s }
      }
    }
  }

  const tailSlot = bySeq.get(tailSeq)
  if (head) {
    if (head.seq > tailSeq) tampered ??= { reason: 'truncated', seq: tailSeq }
    else {
      const at = bySeq.get(head.seq)
      if (at && !at.some(x => x.hash === head.hash)) tampered ??= { reason: 'head hash mismatch', seq: head.seq }
      if (head.seq < tailSeq) notes.push('head-stale')
    }
  } else {
    notes.push('no-head')
  }
  if (!receipts.length && !tampered) notes.push('no receipts')
  if (concurrent) notes.push('concurrent writers')

  const closed = !!tailSlot?.some(x => x.r.handoff === 'session' && !!(x.r.meta as Record<string, unknown> | undefined)?.closed)
  const lifecycle = closed ? 'closed' : head && now - head.beat < LIVE_MS ? 'open-live' : 'open-dead'

  let gapReceipts = 0
  let gapDropped = 0
  for (const r of receipts) {
    const g = (r.meta as { gap?: { dropped?: unknown } } | undefined)?.gap
    if (g) {
      gapReceipts++
      if (Number.isInteger(g.dropped)) gapDropped += g.dropped as number
    }
  }

  return {
    integrity: tampered ? { status: 'tampered', ...tampered } : { status: 'intact' },
    lifecycle,
    gaps: { receipts: gapReceipts, dropped: gapDropped, head: head?.dropped ?? 0 },
    notes,
    tail: tailSlot ? { seq: tailSeq, hash: tailSlot[tailSlot.length - 1]!.hash } : undefined,
    receipts: receipts.length,
  }
}
