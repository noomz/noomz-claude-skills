// Reader (V28, V29, V30, V31, I.trace). trace() walks a receipt's in segments
// back to where their content entered; log() lists verdicts, notes, repeated
// warns and muted checks; prune() removes session folders past retain_days.
// trace and log only read and return JSON-safe data: --json prints it as is.
import { replay, type ReplayResult } from './assembly'
import { tallyUses } from './auth'
import { CHECKS, replayCheck, verifyCheck, type Check, type Config } from './checks'
import { receiptHash } from './hash'
import { join, type StoragePort } from './port'
import { rolledBack, type RollbackRead } from './rollback'
import { notObservable, type NotObservable } from './session'
import { LIVE_MS, readChain, verify, type Receipt, type Verdict } from './verify'

const HARNESSES = ['claude-code', 'pi'] as const
const NO_SESSION = 'no-session'
const BATCH = /^(\d+)-(\d+)-[0-9a-f]+\.jsonl$/
const CROSS = /^([0-9a-f]{32})\/(.+)$/
const HEX64 = /^[0-9a-f]{64}$/
export const MAX_DEPTH = 64
/** Origins where content first entered: a trace stops there. A file is repo or local; instruction files are harness. */
const ORIGINS = new Set(['person', 'web', 'repo', 'local', 'harness'])

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x
const obj = (x: unknown) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : undefined)

/** Drop undefined-valued keys so the output survives a JSON round trip unchanged. */
function clean<T>(x: T): T {
  if (Array.isArray(x)) return x.map(clean) as T
  const o = obj(x)
  if (!o) return x
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = clean(v)
  return out as T
}

// ------------------------------------------------------------------ index

export type ChainInfo = { chain: string; harness: string; session: string; dir: string }

/** Every chain folder under the receipts root: <root>/<harness>/<session>/<chain>, pi no-session included. */
export async function indexRoot(port: StoragePort, root: string): Promise<Map<string, ChainInfo>> {
  const out = new Map<string, ChainInfo>()
  for (const harness of HARNESSES) {
    for (const session of await port.list(join(root, harness))) {
      for (const chain of await port.list(join(root, harness, session))) {
        if (chain.includes('.')) continue
        out.set(chain, { chain, harness, session, dir: join(root, harness, session, chain) })
      }
    }
  }
  return out
}

type Link = { chain: string; seq: number | NotObservable; reason: string }
type Seg = { ref: string; hash: string; label: Record<string, unknown> }

type Loaded = {
  chain: string
  dir: string
  /** Sorted by seq; receipts sharing a seq keep file order. */
  receipts: Receipt[]
  link?: Link
  /** V12 reads, one per rollback receipt, oldest first. */
  rollbacks: RollbackRead[]
}

const asSeg = (x: unknown): Seg | undefined => {
  const o = obj(x)
  return o && typeof o.ref === 'string' && o.ref && typeof o.hash === 'string' ? { ref: o.ref, hash: o.hash, label: obj(o.label) ?? {} } : undefined
}
const listOf = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

/** Link to the chain this one continues from (resume or fork), read from its open receipt. */
function linkOf(receipts: Receipt[]): Link | undefined {
  const open = receipts[0]
  if (!open || open.handoff !== 'session') return undefined
  const f = obj(obj(open.meta)?.from)
  if (!f || typeof f.chain !== 'string') return undefined
  const seq = Number.isInteger(f.seq) ? (f.seq as number) : isNO(f.seq) ? f.seq : notObservable('bad link seq')
  return { chain: f.chain, seq, reason: typeof f.reason === 'string' ? f.reason : '' }
}

/** Chains read once per call. Aliases gather from every chain loaded so far (I.segment). */
class Chains {
  private cache = new Map<string, Loaded | undefined>()
  private index?: Map<string, ChainInfo>
  eq = new Map<string, Set<string>>()
  /** part -> wholes and whole -> parts, both ways, for containment. */
  contain = new Map<string, Set<string>>()

  constructor(private port: StoragePort, private root: string) {}

  async infos(): Promise<Map<string, ChainInfo>> {
    return (this.index ??= await indexRoot(this.port, this.root))
  }

  async loadDir(dir: string): Promise<Loaded> {
    const chain = dir.replace(/\/+$/, '').split('/').pop()!
    const hit = this.cache.get(chain)
    if (hit) return hit
    const { receipts } = await readChain(this.port, dir)
    const sorted = receipts.map((r, i) => [r, i] as const).sort((a, b) => a[0].seq - b[0].seq || a[1] - b[1]).map(x => x[0])
    const l: Loaded = { chain, dir, receipts: sorted, link: linkOf(sorted), rollbacks: await rolledBack(sorted) }
    for (const r of sorted) this.addAliases(obj(r.meta)?.aliases)
    this.cache.set(chain, l)
    return l
  }

  /** undefined when the chain folder is gone: pruned (V28). */
  async load(chain: string): Promise<Loaded | undefined> {
    if (this.cache.has(chain)) return this.cache.get(chain)
    const info = (await this.infos()).get(chain)
    if (!info) {
      this.cache.set(chain, undefined)
      return undefined
    }
    return this.loadDir(info.dir)
  }

  private addAliases(a: unknown) {
    const put = (m: Map<string, Set<string>>, x: string, y: string) => {
      if (!m.has(x)) m.set(x, new Set())
      m.get(x)!.add(y)
    }
    for (const e of listOf(a)) {
      const o = obj(e)
      if (!o) continue
      const pair = o.eq
      if (Array.isArray(pair) && pair.length === 2 && pair.every(s => typeof s === 'string' && s)) {
        put(this.eq, pair[0], pair[1])
        put(this.eq, pair[1], pair[0])
      } else if (typeof o.part === 'string' && typeof o.of === 'string' && o.part && o.of) {
        put(this.contain, o.part, o.of)
        put(this.contain, o.of, o.part)
      }
    }
  }

  /** The ref and every ref equivalent to it, transitively. */
  same(ref: string): Set<string> {
    const out = new Set([ref])
    const todo = [ref]
    while (todo.length) for (const n of this.eq.get(todo.pop()!) ?? []) if (!out.has(n)) { out.add(n); todo.push(n) }
    return out
  }

  /** How an out ref answers an in ref: same content (eq), containment, or not at all. */
  match(inRef: string, outRef: string): 'same' | 'part' | undefined {
    const same = this.same(inRef)
    if (same.has(outRef)) return 'same'
    for (const s of same) for (const c of this.contain.get(s) ?? []) if (this.same(c).has(outRef)) return 'part'
    return undefined
  }
}

// ------------------------------------------------------------------ trace

export type EndReason = 'origin' | 'not observable' | 'depth' | 'child chain not linked' | 'pruned'
export type TraceTarget = { chain: string; seq: number; handoff: unknown; from: unknown; to: unknown; actor: unknown; checks: unknown[] }
export type TraceStep = {
  seq: number
  chain: string
  handoff: unknown
  from: unknown
  to: unknown
  actor: unknown
  ref: string
  hash: string
  label: Record<string, unknown>
  checks: unknown[]
  /** Index of the step whose in segment this answers; -1 for the target. */
  parent: number
  /** The in ref this step answers. */
  in: string
  rewrite: boolean
  rolledBack: boolean
}
export type TraceEnd = { reason: EndReason; parent: number; ref: string | NotObservable }
export type Trace = { target: TraceTarget | NotObservable; steps: TraceStep[]; ends: TraceEnd[] }

const field = (r: Receipt, k: string) => r[k] ?? notObservable('not recorded')
const checksOf = (r: Receipt) => listOf(r.checks)
const isAction = (r: Receipt) => r.handoff === 'action' && !obj(obj(r.meta)?.grant)
const holds = (r: Receipt, ref: string) => [...listOf(r.in), ...listOf(r.out)].some(s => asSeg(s)?.ref === ref)

/**
 * Pick the receipt a /receipts trace target names (I.command): a seq, tool:<id>,
 * an approval id (the grant receipt it hashes), or a warning written
 * <check>:<subject>. Default: the latest action carrying a warn, else the
 * latest action. Grant receipts are never the default (they record a person's
 * grant, not an action).
 */
async function pick(receipts: Receipt[], target: number | string | undefined): Promise<Receipt | undefined> {
  const newest = (f: (r: Receipt) => boolean) => [...receipts].reverse().find(f)
  if (target === undefined) {
    return newest(r => isAction(r) && checksOf(r).some(c => obj(c)?.result === 'warn')) ?? newest(isAction)
  }
  if (typeof target === 'number' || /^\d+$/.test(target)) {
    const seq = Number(target)
    return newest(r => r.seq === seq)
  }
  if (HEX64.test(target)) {
    for (const r of [...receipts].reverse()) if ((await receiptHash(r)) === target) return r
    return undefined
  }
  const name = Object.keys(CHECKS).find(n => target === n || target.startsWith(n + ':'))
  if (name) {
    const subject = target.slice(name.length + 1)
    return newest(r => checksOf(r).some(c => {
      const o = obj(c)
      return o?.name === name && o.result === 'warn' && (!subject || o.subject === subject)
    }))
  }
  if (target.startsWith('tool:')) return newest(r => r.handoff === 'action' && holds(r, target)) ?? newest(r => holds(r, target))
  return undefined
}

/**
 * V12 marks are per rollback: the latest rollback of the source's agent
 * between the source and its reader decides, so a later /tree back to a
 * dropped branch unmarks it. A rollback whose kept list was not found marks
 * nothing and is skipped.
 */
function isRolledBack(l: Loaded, src: Receipt, ref: string, below: number): boolean {
  const agent = typeof src.agent === 'string' ? src.agent : undefined
  for (let i = l.rollbacks.length - 1; i >= 0; i--) {
    const rb = l.rollbacks[i]!
    if (rb.seq >= below || rb.seq <= src.seq || rb.agent !== agent || isNO(rb.kept)) continue
    return rb.rolledBack.some(m => m.seq === src.seq && m.ref === ref)
  }
  return false
}

type Found = { l: Loaded; r: Receipt; seg: Seg; kind: 'same' | 'part' } | { end: EndReason }

/**
 * V29 trace-back from one receipt of the chain in dir. For each in segment,
 * the newest earlier receipt whose out holds the same ref (aliases count);
 * a different hash under the same ref is a rewrite. Stops at an origin, at
 * not observable, at depth 64, at a subagent result (child chains are
 * session-linked only, V30) and at a pruned linked chain. At a chain start it
 * follows the resume or fork link, up to the linked seq.
 */
export async function trace(port: StoragePort, root: string, dir: string, target?: number | string): Promise<Trace> {
  const chains = new Chains(port, root)
  const home = await chains.loadDir(dir)
  const t = await pick(home.receipts, target)
  if (!t) return { target: notObservable(target === undefined ? 'no action receipt' : 'target not found'), steps: [], ends: [] }

  const steps: TraceStep[] = []
  const ends: TraceEnd[] = []
  const seen = new Set<string>()

  const find = async (l: Loaded, below: number, ref: string, hops = 0): Promise<Found> => {
    const cross = CROSS.exec(ref)
    if (cross) {
      const other = await chains.load(cross[1]!)
      return other ? find(other, Infinity, cross[2]!, hops) : { end: 'pruned' }
    }
    for (let i = l.receipts.length - 1; i >= 0; i--) {
      const r = l.receipts[i]!
      if (r.seq >= below) continue
      for (const o of listOf(r.out)) {
        const seg = asSeg(o)
        const kind = seg && chains.match(ref, seg.ref)
        if (kind) return { l, r, seg: seg!, kind }
      }
    }
    if (!l.link || hops >= MAX_DEPTH) return { end: 'not observable' }
    if (isNO(l.link.seq)) return { end: 'not observable' }
    const parent = await chains.load(l.link.chain)
    if (!parent) return { end: 'pruned' }
    return find(parent, l.link.seq + 1, ref, hops + 1)
  }

  const walk = async (l: Loaded, r: Receipt, parent: number, depth: number): Promise<void> => {
    for (const item of listOf(r.in)) {
      const s = asSeg(item)
      if (!s) {
        ends.push({ reason: 'not observable', parent, ref: isNO(item) ? item : notObservable('bad segment') })
        continue
      }
      if (depth > MAX_DEPTH) {
        ends.push({ reason: 'depth', parent, ref: s.ref })
        continue
      }
      const f = await find(l, r.seq, s.ref)
      if ('end' in f) {
        ends.push({ reason: f.end, parent, ref: s.ref })
        continue
      }
      const key = JSON.stringify([f.l.chain, f.r.seq, f.seg.ref])
      if (seen.has(key)) continue
      seen.add(key)
      const idx = steps.push({
        seq: f.r.seq,
        chain: f.l.chain,
        handoff: field(f.r, 'handoff'),
        from: field(f.r, 'from'),
        to: field(f.r, 'to'),
        actor: field(f.r, 'actor'),
        ref: f.seg.ref,
        hash: f.seg.hash,
        label: f.seg.label,
        checks: checksOf(f.r),
        parent,
        in: s.ref,
        rewrite: f.kind === 'same' && f.seg.hash !== s.hash,
        rolledBack: isRolledBack(f.l, f.r, f.seg.ref, f.l === l ? r.seq : Infinity),
      }) - 1
      const origin = f.seg.label.origin
      if (origin === 'subagent') ends.push({ reason: 'child chain not linked', parent: idx, ref: f.seg.ref })
      else if (ORIGINS.has(origin as string)) ends.push({ reason: 'origin', parent: idx, ref: f.seg.ref })
      else if (!listOf(f.r.in).length) {
        // A tool with no in is where its content entered; any other label with no in names no source (C10).
        ends.push({ reason: typeof origin === 'string' && origin.startsWith('tool:') ? 'origin' : 'not observable', parent: idx, ref: f.seg.ref })
      }
      else await walk(f.l, f.r, idx, depth + 1)
    }
  }

  await walk(home, t, -1, 1)
  const target_: TraceTarget = {
    chain: home.chain, seq: t.seq, handoff: field(t, 'handoff'), from: field(t, 'from'), to: field(t, 'to'), actor: field(t, 'actor'), checks: checksOf(t),
  }
  return clean({ target: target_, steps, ends })
}

// -------------------------------------------------------------------- log

export type Where = { chain: string; seq: number }
/** One (check, subject) with every recorded occurrence counted; count > 1 is a repeat. */
export type Tally = { check: string; subject: string; result: 'warn' | 'note'; count: number; first: Where; last: Where; muted: boolean }
export type ChainLog = { chain: string; dir: string; link?: Link; verdict: Verdict; replay: ReplayResult[] }
export type ApprovalLog = { id: string; scope: string; uses: number; chains: string[]; result: 'pass' | 'warn' }
export type ChildLog = { chain: string; harness: string; session: string }
export type Log = {
  chains: ChainLog[]
  /** Linked chains whose folder is gone. */
  missing: { chain: string; reason: 'pruned' }[]
  warns: Tally[]
  notes: Tally[]
  muted: { check: string; count: number }[]
  /** Uses per approval id summed across the linked chains (V24); a once grant used twice is a warn. */
  approvals: ApprovalLog[]
  /** Chains whose open receipt names this session as parent (V30). */
  children: ChildLog[]
}

/**
 * /receipts log (V31) for the chain in dir and the chains linked to it: every
 * chain in its session folder and their resume or fork ancestors. Read-time
 * chain.verify and context.replay are computed here, never stored.
 */
export async function log(port: StoragePort, root: string, dir: string, cfg: Pick<Config, 'mute'>, opts: { now?: () => number } = {}): Promise<Log> {
  const chains = new Chains(port, root)
  const home = await chains.loadDir(dir)
  const parts = dir.replace(/\/+$/, '').split('/')
  const session = parts[parts.length - 2]!
  const harness = parts[parts.length - 3]!
  const infos = await chains.infos()

  const order: Loaded[] = []
  const missing: Log['missing'] = []
  const seen = new Set<string>()
  const add = async (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    const l = id === home.chain ? home : await chains.load(id)
    if (!l) return void missing.push({ chain: id, reason: 'pruned' })
    order.push(l)
    if (l.link) await add(l.link.chain)
  }
  await add(home.chain)
  if (session !== NO_SESSION) for (const i of infos.values()) if (i.harness === harness && i.session === session) await add(i.chain)

  const mute = new Set(cfg.mute)
  const tallies = new Map<string, Tally>()
  const count = (c: Check | Record<string, unknown>, at: Where) => {
    const { name, result, subject } = c as Record<string, unknown>
    if ((result !== 'warn' && result !== 'note') || typeof name !== 'string' || typeof subject !== 'string') return
    const key = JSON.stringify([name, subject, result])
    const t = tallies.get(key)
    if (t) { t.count++; t.last = at }
    else tallies.set(key, { check: name, subject, result, count: 1, first: at, last: at, muted: mute.has(name) })
  }

  const out: ChainLog[] = []
  for (const l of order) {
    const verdict = await verify(port, l.dir, opts)
    const { results } = await replay(port, l.dir)
    out.push({ chain: l.chain, dir: l.dir, link: l.link, verdict, replay: results })
    for (const r of l.receipts) for (const c of checksOf(r)) { const o = obj(c); if (o) count(o, { chain: l.chain, seq: r.seq }) }
    const tail = verdict.tail?.seq ?? -1
    count(verifyCheck(verdict, l.chain), { chain: l.chain, seq: tail })
    for (const res of results) count(replayCheck(res), { chain: l.chain, seq: res.seq })
  }

  const all = [...tallies.values()]
  const muted = new Map<string, number>()
  for (const t of all) if (t.result === 'warn' && t.muted) muted.set(t.check, (muted.get(t.check) ?? 0) + t.count)

  const approvals: ApprovalLog[] = [...tallyUses(order.flatMap(l => l.receipts))].map(([id, a]) => ({
    id, scope: a.scope, uses: a.uses, chains: a.chains, result: a.scope === 'once' && a.uses > 1 ? 'warn' : 'pass',
  }))

  const children: ChildLog[] = []
  if (session !== NO_SESSION) {
    for (const i of infos.values()) {
      const p = obj(obj((await openOf(port, i.dir))?.meta)?.parent)
      if (p && p.harness === harness && p.session === session) children.push({ chain: i.chain, harness: i.harness, session: i.session })
    }
  }

  return clean({
    chains: out,
    missing,
    warns: all.filter(t => t.result === 'warn'),
    notes: all.filter(t => t.result === 'note'),
    muted: [...muted].map(([check, count]) => ({ check, count })),
    approvals,
    children,
  })
}

/** First receipt of a chain folder, from its seq-0 batch file only. */
async function openOf(port: StoragePort, dir: string): Promise<Record<string, unknown> | undefined> {
  const name = (await port.list(dir)).find(n => BATCH.exec(n)?.[1] === '0')
  if (!name) return undefined
  try {
    return obj(JSON.parse(((await port.read(join(dir, name))) ?? '').split('\n')[0]!))
  } catch {
    return undefined
  }
}

// ------------------------------------------------------------------ prune

export type PruneResult = { removed: string[]; kept: { dir: string; reason: string }[] }

const DAY_MS = 86_400_000

/** Newest time a chain folder shows: head beat (epoch ms) or its last receipt's at (ISO). Undefined when neither reads. */
async function chainTime(port: StoragePort, dir: string): Promise<{ time?: number; beat?: number }> {
  let beat: number | undefined
  try {
    const h = obj(JSON.parse((await port.read(join(dir, 'head.json'))) ?? ''))
    if (Number.isInteger(h?.beat)) beat = h!.beat as number
  } catch { /* no head */ }
  let last: { seq: number; name: string } | undefined
  for (const n of await port.list(dir)) {
    const m = BATCH.exec(n)
    if (m && (!last || Number(m[2]) > last.seq)) last = { seq: Number(m[2]), name: n }
  }
  let at: number | undefined
  if (last) {
    try {
      const lines = ((await port.read(join(dir, last.name))) ?? '').split('\n').filter(Boolean)
      const t = Date.parse(String(obj(JSON.parse(lines[lines.length - 1]!))?.at))
      if (!Number.isNaN(t)) at = t
    } catch { /* torn batch */ }
  }
  const times = [beat, at].filter((x): x is number => x !== undefined)
  return { time: times.length ? Math.max(...times) : undefined, beat }
}

/**
 * V28 retention. A session folder (each pi no-session chain folder on its own)
 * is removed once its newest chain time is more than retain_days old. Never
 * an open-live chain, never a folder whose age cannot be read, nothing at
 * retain_days 0. The adapter runs it detached; it never throws.
 */
export async function prune(port: StoragePort, root: string, cfg: Pick<Config, 'retain_days'>, now: number): Promise<PruneResult> {
  const res: PruneResult = { removed: [], kept: [] }
  if (!(cfg.retain_days > 0)) return res
  const units: { dir: string; chains: string[] }[] = []
  try {
    for (const h of HARNESSES) {
      for (const s of await port.list(join(root, h))) {
        const sdir = join(root, h, s)
        const chains = (await port.list(sdir)).filter(c => !c.includes('.'))
        if (h === 'pi' && s === NO_SESSION) for (const c of chains) units.push({ dir: join(sdir, c), chains: [join(sdir, c)] })
        else units.push({ dir: sdir, chains: chains.map(c => join(sdir, c)) })
      }
    }
  } catch {
    return res
  }
  for (const u of units) {
    try {
      let newest: number | undefined
      let reason: string | undefined
      if (!u.chains.length) reason = 'age unknown'
      for (const c of u.chains) {
        const t = await chainTime(port, c)
        if (t.beat !== undefined && now - t.beat < LIVE_MS) { reason = 'open-live'; break }
        if (t.time === undefined) { reason = 'age unknown'; continue }
        newest = Math.max(newest ?? t.time, t.time)
      }
      if (!reason && newest !== undefined && now - newest <= cfg.retain_days * DAY_MS) reason = 'recent'
      if (reason) { res.kept.push({ dir: u.dir, reason }); continue }
      await port.remove(u.dir)
      res.removed.push(u.dir)
    } catch {
      res.kept.push({ dir: u.dir, reason: 'remove failed' })
    }
  }
  return res
}
