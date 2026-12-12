// Rollback receipts and the read-time rolled-back mark (V12, I.rollback,
// I.snapshot). A rollback (Claude Code /rewind restore, pi /tree) appends one
// receipt to the same chain, then a full context-assembly receipt of the kept
// list. The rollback receipt itself has no in or out: trace-back (V29) goes
// through the assembly, never stops at the rollback. Nothing is deleted;
// rolledBack() marks earlier segments at read time.
import { applyOps, type Assembler, type Item } from './assembly'
import { sha256Hex } from './hash'
import { canonicalize } from './jcs'
import type { Label } from './label'
import type { Window } from './memory'
import { notObservable, type Base, type NotObservable } from './session'
import type { Receipt } from './verify'
import type { ReceiptBody, Writer } from './writer'

export type RollbackSource = 'session.load' | 'tree'
export type Actor = 'person' | 'model' | 'harness' | 'subagent' | `plugin:${string}` | NotObservable
export type Snapshot = {
  transcript: string | NotObservable
  env: string | NotObservable
  memory: string | NotObservable
  cache: NotObservable
}

const SOURCES = new Set<string>(['session.load', 'tree'])
const NO_FILES = 'harness does not restore files'

/**
 * Snapshot of the state a rollback restores to: the transcript leaf only.
 * Neither harness restores files or memory (V12), so env and memory claim
 * nothing; the hosted-model cache is never observable in v1.
 */
export function rollbackSnapshot(leaf: string | NotObservable | undefined): Snapshot {
  return {
    transcript: leaf === undefined || leaf === '' ? notObservable('leaf not seen') : leaf,
    env: notObservable(NO_FILES),
    memory: notObservable(NO_FILES),
    cache: notObservable('hosted API'),
  }
}

/** meta.rollback.order = SHA-256(JCS(kept refs)). Refs only, unlike the [ref, hash] assembly order. */
export const keptOrder = (refs: string[]) => sha256Hex(canonicalize(refs))

export type RollbackOpts = Base & {
  source: RollbackSource
  /** Refs of the kept items, in context order. */
  kept: string[]
  /** How many items the rollback dropped. */
  dropped: number
  /** The transcript leaf restored to: Claude Code msg uuid, pi entry id. */
  leaf?: string | NotObservable
  actor: Actor
}

/** I.rollback receipt body. cut is the last kept ref; nothing kept makes it not observable (V8). */
export async function rollbackReceipt(o: RollbackOpts): Promise<ReceiptBody> {
  if (!SOURCES.has(o.source)) throw new TypeError('rollback: bad source')
  if (!Number.isInteger(o.dropped) || o.dropped < 0) throw new TypeError('rollback: bad dropped count')
  if (!Array.isArray(o.kept) || o.kept.some(r => typeof r !== 'string' || !r)) throw new TypeError('rollback: bad kept refs')
  const principal = o.actor === 'person' || (typeof o.actor === 'string' && o.actor.startsWith('plugin:'))
    ? o.actor
    : notObservable('principal not seen')
  const r: ReceiptBody = {
    v: 1,
    chain: o.chain,
    at: o.at,
    harness: o.harness,
    session: o.session ?? notObservable('no session'),
    handoff: 'rollback',
    from: 'session history',
    to: 'working context',
    actor: o.actor,
    principal,
    in: [],
    out: [],
    checks: [],
    pinned: [],
    meta: {
      rollback: {
        source: o.source,
        cut: o.kept.length ? o.kept[o.kept.length - 1]! : notObservable('nothing kept'),
        kept: o.kept.length,
        dropped: o.dropped,
        order: await keptOrder(o.kept),
      },
    },
    snapshot: rollbackSnapshot(o.leaf),
  }
  if (o.agent !== undefined) r.agent = o.agent
  return r
}

export type KeptItem = Item & { label: Label }

/**
 * Record a rollback: the rollback receipt, then the full context-assembly
 * receipt of the kept list (I.rollback), back to back. The Assembler and the
 * acting agent's Window are reset to the kept list, so taint from dropped
 * segments clears (V19). Approvals are not touched: uses survive (V12).
 * Await it before the harness goes on, so no other receipt lands between the
 * two. Never throws (V1): a build failure becomes a dropped receipt and a gap.
 */
export async function recordRollback(
  writer: Writer,
  o: Omit<RollbackOpts, 'kept'> & { kept: KeptItem[] },
  asm: Assembler,
  window: Window | undefined,
  assembly: ReceiptBody,
): Promise<void> {
  try {
    asm.reset()
    window?.reset(o.kept)
    const rb = await rollbackReceipt({ ...o, kept: o.kept.map(k => k.ref) })
    const full = await asm.next(o.kept.map(k => ({ ref: k.ref, hash: k.hash })), assembly)
    writer.enqueue(rb)
    writer.enqueue(full)
  } catch (e) {
    const err = e
    writer.enqueue(() => { throw err })
  }
}

// ------------------------------------------------------------- read time (V12)

export type Mark = { seq: number; ref: string }
export type RollbackRead = {
  /** Seq of the rollback receipt. */
  seq: number
  agent?: string
  /** Seq of the full assembly that holds the kept list, or why it was not found. */
  kept: { assembly: number } | NotObservable
  /** Segments of the same agent before the rollback whose ref is not kept. */
  rolledBack: Mark[]
}

type RollbackMeta = { kept: number; order: string }

function rollbackMeta(r: Receipt): RollbackMeta | undefined {
  const m = (r.meta as Record<string, unknown> | undefined)?.rollback as Record<string, unknown> | undefined
  if (!m || !Number.isInteger(m.kept) || typeof m.order !== 'string') return undefined
  return { kept: m.kept as number, order: m.order }
}

const agentOf = (r: Receipt) => (typeof r.agent === 'string' ? r.agent : undefined)

function refsOf(segs: unknown): string[] {
  if (!Array.isArray(segs)) return []
  return segs.map(s => (s as { ref?: unknown })?.ref).filter((x): x is string => typeof x === 'string')
}

/**
 * For each rollback receipt, the kept set and the earlier segments it rolled
 * back, worked out at read time; nothing is stored. The kept list is the first
 * later full assembly of the same agent whose refs hash to meta.rollback.order
 * with the same length. None found: kept is not observable and nothing is
 * marked. Results are per rollback: a later /tree can return to a branch an
 * earlier rollback dropped.
 */
export async function rolledBack(receipts: Receipt[]): Promise<RollbackRead[]> {
  const rs = [...receipts].sort((a, b) => a.seq - b.seq)
  const out: RollbackRead[] = []
  for (const r of rs) {
    if (r.handoff !== 'rollback') continue
    const agent = agentOf(r)
    const read: RollbackRead = { seq: r.seq, kept: notObservable('kept list not found'), rolledBack: [] }
    if (agent !== undefined) read.agent = agent
    out.push(read)
    const m = rollbackMeta(r)
    if (!m) { read.kept = notObservable('bad rollback meta'); continue }

    let kept: Set<string> | undefined
    for (const a of rs) {
      if (a.seq <= r.seq || a.handoff !== 'context assembly' || agentOf(a) !== agent) continue
      const meta = a.meta as Record<string, unknown> | undefined
      if (meta?.full !== true || !Array.isArray(meta.ops) || meta.ops.length !== m.kept) continue
      let refs: string[]
      try { refs = applyOps([], meta.ops).map(i => i.ref) } catch { continue }
      if ((await keptOrder(refs)) !== m.order) continue
      kept = new Set(refs)
      read.kept = { assembly: a.seq }
      break
    }
    if (!kept) continue

    for (const e of rs) {
      if (e.seq >= r.seq) break
      if (agentOf(e) !== agent || e.handoff === 'session' || e.handoff === 'rollback') continue
      const seen = new Set<string>()
      for (const ref of [...refsOf(e.in), ...refsOf(e.out)]) {
        if (kept.has(ref) || seen.has(ref)) continue
        seen.add(ref)
        read.rolledBack.push({ seq: e.seq, ref })
      }
    }
  }
  return out
}

