// Session receipts (V9, V10, V11, V30, I.session, I.coverage). Builders return
// receipt bodies without seq and prev; the Writer seals them. The first
// receipt of every chain is a session open receipt carrying coverage.
import { join, type StoragePort } from './port'
import { verify } from './verify'
import { randomHex, Writer, type ReceiptBody, type WriterOptions } from './writer'

export type Harness = 'claude-code' | 'pi'
export type NotObservable = { not_observable: string }
export const notObservable = (reason: string): NotObservable => ({ not_observable: reason })

/** The eight hand-offs every open receipt declares coverage for. */
export const HANDOFFS = [
  'observation', 'context assembly', 'compaction', 'memory write',
  'consolidation', 'action', 'rollback', 'delegation',
] as const
export type Handoff = (typeof HANDOFFS)[number]

export type CoverageEntry =
  | { status: 'observable'; reason?: string }
  | { status: 'partly' | 'not_observable'; reason: string }
export type Coverage = Record<Handoff, CoverageEntry>

/** Exactly the eight hand-offs; partly and not_observable need a reason. */
export function checkCoverage(c: unknown): asserts c is Coverage {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new TypeError('coverage: object required')
  const keys = Object.keys(c).sort()
  if (keys.join('|') !== [...HANDOFFS].sort().join('|')) throw new TypeError('coverage: must name exactly the eight hand-offs')
  for (const k of HANDOFFS) {
    const e = (c as Record<string, unknown>)[k] as Record<string, unknown> | undefined
    const extra = e ? Object.keys(e).filter(x => x !== 'status' && x !== 'reason') : []
    if (!e || typeof e !== 'object' || extra.length) throw new TypeError('coverage: bad entry for ' + k)
    if (e.reason !== undefined && (typeof e.reason !== 'string' || !e.reason)) throw new TypeError('coverage: bad reason for ' + k)
    if (e.status === 'observable') continue
    if (e.status !== 'partly' && e.status !== 'not_observable') throw new TypeError('coverage: bad status for ' + k)
    if (!e.reason) throw new TypeError('coverage: ' + k + ' needs a reason')
  }
}

/** Random 128-bit hex chain id. */
export const newChainId = () => randomHex(16)

/** I.storage chain folder. pi with no session goes under no-session. */
export function chainDir(root: string, harness: Harness, session: string | undefined, chain: string): string {
  if (!session) {
    if (harness !== 'pi') throw new TypeError('chainDir: only pi may run without a session')
    return join(root, 'pi', 'no-session', chain)
  }
  if (session.includes('/') || session === '.' || session === '..') throw new TypeError('chainDir: bad session id')
  return join(root, harness, session, chain)
}

export type Parent = { harness: Harness; session: string }

/**
 * Parent session of a child process, read from the environment the adapter
 * passes in (V30). The process's own session id is never its parent. Both
 * harness variables set: the nearest parent cannot be told apart (C10).
 */
export function parentFromEnv(env: Record<string, string | undefined>, self?: string): Parent | NotObservable | undefined {
  const found: Parent[] = []
  const cc = env.CLAUDE_CODE_SESSION_ID
  const pi = env.PI_SESSION_ID
  if (cc && cc !== self) found.push({ harness: 'claude-code', session: cc })
  if (pi && pi !== self) found.push({ harness: 'pi', session: pi })
  if (found.length > 1) return notObservable('ambiguous parent environment')
  return found[0]
}

export type Base = {
  chain: string
  harness: Harness
  /** Absent only for pi without a session. */
  session?: string
  /** ISO-8601 time. */
  at: string
  agent?: string
}

export type ChainLink = { chain: string; seq: number | NotObservable; reason: string }
/** I.pin inherit op, carried into a new chain on fork or resume. */
export type InheritOp = { op: 'inherit'; pin: string; chain: string }

function base(b: Base, meta: Record<string, unknown>, extra: { pinned?: unknown[]; checks?: unknown[] } = {}): ReceiptBody {
  const r: ReceiptBody = {
    v: 1,
    chain: b.chain,
    at: b.at,
    harness: b.harness,
    session: b.session ?? notObservable('no session'),
    handoff: 'session',
    pinned: extra.pinned ?? [],
    meta,
  }
  if (b.agent !== undefined) r.agent = b.agent
  if (extra.checks) r.checks = extra.checks
  return r
}

export type OpenOpts = Base & {
  coverage: Coverage
  parent?: Parent | NotObservable
  /** Link to the chain this one continues from: fork, clone, branch or a resume that could not continue. */
  from?: ChainLink
  /** Set when this open receipt is also the resume receipt (V10). */
  resumed?: boolean
  inherit?: InheritOp[]
  checks?: unknown[]
}

/** First receipt of a chain (V9). */
export function openReceipt(o: OpenOpts): ReceiptBody {
  checkCoverage(o.coverage)
  const meta: Record<string, unknown> = { coverage: o.coverage }
  if (o.resumed) meta.resumed = true
  if (o.from) meta.from = o.from
  if (o.parent) meta.parent = o.parent
  return base(o, meta, { pinned: o.inherit, checks: o.checks })
}

/** Resume receipt on a chain that continues (V10). */
export function resumeReceipt(b: Base & { checks?: unknown[] }): ReceiptBody {
  return base(b, { resumed: true }, { checks: b.checks })
}

/** Close receipt: Claude Code session.end, pi session_shutdown. */
export function closeReceipt(b: Base): ReceiptBody {
  return base(b, { closed: true })
}

export type ForkKind = 'fork' | 'clone' | 'branch'

/** Open receipt of a fork, clone or /branch chain (V11), in its own session folder. */
export function forkReceipt(o: Omit<OpenOpts, 'from' | 'resumed'> & { parentChain: string; parentSeq: number; kind: ForkKind }): ReceiptBody {
  const { parentChain, parentSeq, kind, ...rest } = o
  return openReceipt({ ...rest, from: { chain: parentChain, seq: parentSeq, reason: kind } })
}

export type ResumePlan =
  | { mode: 'continue'; dir: string; chain: string; tail: { seq: number; hash: string } }
  | { mode: 'new'; from: ChainLink }

/** V10 resume rule: live writer -> new chain; dead writer -> continue if the tail verifies, else new chain. */
export async function planResume(port: StoragePort, oldDir: string, now: () => number = Date.now): Promise<ResumePlan> {
  const chain = oldDir.replace(/\/+$/, '').split('/').pop()!
  const v = await verify(port, oldDir, { now })
  const seq = v.tail ? v.tail.seq : notObservable('no receipts')
  if (v.lifecycle === 'open-live') {
    const headSeq = await liveHeadSeq(port, oldDir)
    return { mode: 'new', from: { chain, seq: headSeq ?? seq, reason: 'writer live' } }
  }
  if (!v.tail) return { mode: 'new', from: { chain, seq, reason: 'no receipts' } }
  if (v.integrity.status === 'tampered') return { mode: 'new', from: { chain, seq, reason: 'tail does not verify: ' + v.integrity.reason } }
  return { mode: 'continue', dir: oldDir, chain, tail: v.tail }
}

async function liveHeadSeq(port: StoragePort, dir: string): Promise<number | undefined> {
  try {
    const h = JSON.parse((await port.read(join(dir, 'head.json'))) ?? '')
    return Number.isInteger(h?.seq) && h.seq >= 0 ? h.seq : undefined
  } catch {
    return undefined
  }
}

type WriterExtras = Omit<WriterOptions, 'dir' | 'chain' | 'resume'>
export type Started = { writer: Writer; chain: string; dir: string }

/** Open a fresh chain: mint the id, create the Writer, enqueue the open receipt first. */
export function startChain(port: StoragePort, root: string, o: Omit<OpenOpts, 'chain'> & { chain?: string }, w: WriterExtras = {}): Started {
  const chain = o.chain ?? newChainId()
  const receipt = openReceipt({ ...o, chain })
  const dir = chainDir(root, o.harness, o.session, chain)
  const writer = new Writer(port, { ...w, dir, chain })
  writer.enqueue(receipt)
  return { writer, chain, dir }
}

/**
 * Resume (V10). The session receipt is enqueued before anything else. When the
 * old chain cannot continue, the new chain's single first receipt is an open
 * receipt that also carries resumed and the link to the old chain.
 */
export async function resumeChain(
  port: StoragePort,
  root: string,
  oldDir: string,
  o: Omit<OpenOpts, 'chain' | 'from' | 'resumed'>,
  w: WriterExtras = {},
): Promise<Started & { plan: ResumePlan }> {
  checkCoverage(o.coverage)
  const plan = await planResume(port, oldDir, w.now)
  if (plan.mode === 'new') {
    return { ...startChain(port, root, { ...o, from: plan.from, resumed: true }, w), plan }
  }
  const writer = new Writer(port, { ...w, dir: plan.dir, chain: plan.chain, resume: plan.tail })
  writer.enqueue(resumeReceipt({ ...o, chain: plan.chain }))
  return { writer, chain: plan.chain, dir: plan.dir, plan }
}
