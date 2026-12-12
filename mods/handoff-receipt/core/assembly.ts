// Context assembly deltas and replay (V27, I.assembly). An Assembler per
// (agent, tap) turns each new ordered context list into a delta against its
// last sealed base, or a full list at the first assembly, after reset()
// (compaction, rollback) and after any drop since the base (a gap). replay()
// rebuilds every list from its last full list and compares meta.order; it
// returns data and never writes (V25: context.replay is read-time only).
import { orderHash } from './hash'
import type { StoragePort } from './port'
import { readChain, type Receipt } from './verify'
import type { LazyBody, ReceiptBody } from './writer'

export type Item = { ref: string; hash: string }
export type Op =
  | { op: 'ins'; at: number; ref: string; hash: string }
  | { op: 'del'; at: number }
  | { op: 'set'; at: number; hash: string }

const HEX64 = /^[0-9a-f]{64}$/
/** Past this many LCS cells the delta is skipped and the list goes out full. */
const MAX_CELLS = 4_000_000

const fullOps = (list: Item[]): Op[] => list.map((it, at) => ({ op: 'ins', at, ref: it.ref, hash: it.hash }))

/**
 * Ops that turn prev into next, applied in order by position. Matching is by
 * ref (longest common subsequence); a matched ref with a new hash is a set.
 * Returns undefined when the lists are too large to diff.
 */
export function diffOps(prev: Item[], next: Item[]): Op[] | undefined {
  let lo = 0
  while (lo < prev.length && lo < next.length && prev[lo]!.ref === next[lo]!.ref) lo++
  let pe = prev.length, ne = next.length
  while (pe > lo && ne > lo && prev[pe - 1]!.ref === next[ne - 1]!.ref) { pe--; ne-- }
  const a = prev.slice(lo, pe), b = next.slice(lo, ne)
  if (a.length * b.length > MAX_CELLS) return undefined

  // L[i][j] = LCS length of a[i:] and b[j:]
  const w = b.length + 1
  const L = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      L[i * w + j] = a[i]!.ref === b[j]!.ref ? L[(i + 1) * w + j + 1]! + 1 : Math.max(L[(i + 1) * w + j]!, L[i * w + j + 1]!)
    }
  }

  const ops: Op[] = []
  const keep = (p: Item, n: Item, at: number) => { if (p.hash !== n.hash) ops.push({ op: 'set', at, hash: n.hash }) }
  for (let k = 0; k < lo; k++) keep(prev[k]!, next[k]!, k)
  let pos = lo, i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i]!.ref === b[j]!.ref) {
      keep(a[i]!, b[j]!, pos)
      pos++; i++; j++
    } else if (j < b.length && (i === a.length || L[i * w + j + 1]! >= L[(i + 1) * w + j]!)) {
      ops.push({ op: 'ins', at: pos, ref: b[j]!.ref, hash: b[j]!.hash })
      pos++; j++
    } else {
      ops.push({ op: 'del', at: pos })
      i++
    }
  }
  for (let k = 0; k < prev.length - pe; k++) keep(prev[pe + k]!, next[ne + k]!, pos + k)
  return ops
}

/** Apply ops in order by position. Throws on a malformed op or a position out of range. */
export function applyOps(list: Item[], ops: unknown): Item[] {
  if (!Array.isArray(ops)) throw new TypeError('ops: array required')
  const out = list.slice()
  for (const o of ops as Record<string, unknown>[]) {
    const at = o?.at
    if (!Number.isInteger(at) || (at as number) < 0) throw new TypeError('op: bad position')
    const n = at as number
    if (o.op === 'ins' && typeof o.ref === 'string' && o.ref && typeof o.hash === 'string' && HEX64.test(o.hash) && Object.keys(o).length === 4) {
      if (n > out.length) throw new RangeError('ins: position out of range')
      out.splice(n, 0, { ref: o.ref, hash: o.hash })
    } else if (o.op === 'del' && Object.keys(o).length === 2) {
      if (n >= out.length) throw new RangeError('del: position out of range')
      out.splice(n, 1)
    } else if (o.op === 'set' && typeof o.hash === 'string' && HEX64.test(o.hash) && Object.keys(o).length === 3) {
      if (n >= out.length) throw new RangeError('set: position out of range')
      out[n] = { ref: out[n]!.ref, hash: o.hash }
    } else {
      throw new TypeError('op: malformed')
    }
  }
  return out
}

export const listOrder = (list: Item[]) => orderHash(list.map(i => [i.ref, i.hash]))

export type AssemblerKey = {
  /** Absent for the main agent. */
  agent?: string
  /** The event the adapter read (meta.tap), e.g. prompt.context or before_provider_request. */
  tap: string
}

/**
 * One per (agent, tap): pi taps three phases per request, each with its own
 * array, and deltas never cross taps (V34). Call next() in event order and
 * enqueue its result on the chain's Writer in the same order.
 */
export class Assembler {
  private prev?: Item[]
  private token = 0
  private base?: { seq: number; epoch: number; token: number }

  constructor(readonly key: AssemblerKey) {
    if (typeof key.tap !== 'string' || !key.tap) throw new TypeError('Assembler: tap required')
  }

  /** Next assembly goes out full: after compaction, rollback or paging that resets the list. */
  reset(): void {
    this.prev = undefined
  }

  /**
   * Build the receipt for the new ordered list. body holds the caller's
   * fields (chain, at, harness, session, from, to, actor, in, out, checks,
   * meta). The delta-or-full choice is made at seal time: a delta needs the
   * previous next() to be the receipt sealed as base, with no drop since.
   */
  async next(list: Item[], body: ReceiptBody): Promise<LazyBody> {
    for (const it of list) {
      if (typeof it?.ref !== 'string' || !it.ref || typeof it.hash !== 'string' || !HEX64.test(it.hash)) throw new TypeError('assembly: bad item')
    }
    const items = list.map(i => ({ ref: i.ref, hash: i.hash }))
    const delta = this.prev ? diffOps(this.prev, items) : undefined
    const prevToken = this.token
    const token = ++this.token
    this.prev = items
    const order = await listOrder(items)
    const full = fullOps(items)
    const extraMeta = typeof body.meta === 'object' && body.meta !== null ? (body.meta as ReceiptBody) : {}
    return ({ seq, epoch }) => {
      const b = this.base
      const useDelta = delta && b && b.token === prevToken && b.epoch === epoch
      const meta: ReceiptBody = useDelta
        ? { ...extraMeta, tap: this.key.tap, base: b.seq, ops: delta, order }
        : { ...extraMeta, tap: this.key.tap, full: true, ops: full, order }
      this.base = { seq, epoch, token }
      const r: ReceiptBody = { ...body, handoff: 'context assembly', meta }
      if (this.key.agent !== undefined) r.agent = this.key.agent
      else delete r.agent
      return r
    }
  }
}

// ------------------------------------------------------------------- replay

export type ReplayResult = {
  seq: number
  agent?: string
  tap?: string
  /** Seq of the full list this assembly descends from; absent when that cannot be found. */
  branch?: number
  result: 'pass' | 'warn'
  reason?: string
}

const keyOf = (r: Receipt) => JSON.stringify([typeof r.agent === 'string' ? r.agent : null, (r.meta as ReceiptBody | undefined)?.tap ?? null])

/**
 * Replay every context-assembly receipt of a chain (V27): full lists reset,
 * deltas apply to their base, and the rebuilt list's order hash must equal
 * meta.order. A delta whose base is missing, of another (agent, tap), or
 * itself failed replay is a warn. Read-only.
 */
export async function replay(port: StoragePort, dir: string): Promise<{ results: ReplayResult[]; lists: Map<number, Item[]> }> {
  const { receipts } = await readChain(port, dir)
  const bySeq = new Map<number, Receipt[]>()
  for (const r of receipts) bySeq.set(r.seq, [...(bySeq.get(r.seq) ?? []), r])
  const lists = new Map<number, Item[]>()
  const branches = new Map<number, number>()
  const results: ReplayResult[] = []

  for (const r of receipts) {
    if (r.handoff !== 'context assembly') continue
    const meta = (r.meta ?? {}) as ReceiptBody
    const res: ReplayResult = { seq: r.seq, result: 'pass' }
    if (typeof r.agent === 'string') res.agent = r.agent
    if (typeof meta.tap === 'string') res.tap = meta.tap
    const warn = (reason: string) => { res.result = 'warn'; res.reason = reason; results.push(res) }

    if (typeof meta.tap !== 'string' || !meta.tap) { warn('no tap'); continue }
    if (typeof meta.order !== 'string') { warn('no order'); continue }
    let start: Item[]
    if (meta.full === true) {
      if (meta.base !== undefined) { warn('full list with a base'); continue }
      start = []
      res.branch = r.seq
    } else {
      const base = meta.base
      if (!Number.isInteger(base) || (base as number) >= r.seq) { warn('bad base'); continue }
      const cands = bySeq.get(base as number) ?? []
      if (!cands.length) { warn('missing base'); continue }
      if (cands.length > 1) { warn('ambiguous base'); continue }
      const b = cands[0]!
      if (b.handoff !== 'context assembly' || keyOf(b) !== keyOf(r)) { warn('base of another agent or tap'); continue }
      const bl = lists.get(b.seq)
      if (!bl) { warn('base not replayable'); continue }
      start = bl
      res.branch = branches.get(b.seq)
    }
    let list: Item[]
    try {
      list = applyOps(start, meta.ops)
    } catch (e) {
      warn('bad op: ' + (e as Error).message)
      continue
    }
    if ((await listOrder(list)) !== meta.order) { warn('order mismatch'); continue }
    if ((bySeq.get(r.seq) ?? []).length === 1) {
      lists.set(r.seq, list)
      branches.set(r.seq, res.branch!)
    }
    results.push(res)
  }
  return { results, lists }
}
