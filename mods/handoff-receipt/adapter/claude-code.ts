// Claude Code adapter (T12): maps Claude Code events to core receipts.
// No `$` in here: hooks/register.ts copies plain event fields into these
// methods, which only push a job onto one serial queue and return (V1). Every
// job swallows its own errors into the debug sink.

import { Assembler, type Item } from '../core/assembly'
import { Live, loadConfig, memoryChecks, recallCheck, trifectaCheck, DEFAULT_CONFIG, type Check, type Config } from '../core/checks'
import { delegationReceipt, delegationResult, type Child } from '../core/delegation'
import { segmentHash, sha256Hex, type Part } from '../core/hash'
import { canonicalize } from '../core/jcs'
import { label, originLabel, resolveToolPath, toolPath, type Label, type ProvenanceConfig } from '../core/label'
import { MemoryIndex, memoryWriteLabel, memoryWriteTarget, recallLabel, Window, type MemoryEnv } from '../core/memory'
import { Pins, scanSegment, foreignCheck, type Restore } from '../core/pins'
import { join, type StoragePort } from '../core/port'
import { prune } from '../core/reader'
import { recordRollback, rollbackReceipt, type Actor } from '../core/rollback'
import {
  chainDir, closeReceipt, forkReceipt, newChainId, notObservable, openReceipt, parentFromEnv, planResume, resumeReceipt,
  type ChainLink, type Coverage, type NotObservable,
} from '../core/session'
import { readChain, verify } from '../core/verify'
import { Writer, type ReceiptBody, type SealHooks, type WriterOptions } from '../core/writer'
import type { Stats } from '../core/render'

const HARNESS = 'claude-code' as const
const TAP = 'session.append'
const MAIN = ''

/** V33, Claude Code column. */
export const COVERAGE: Coverage = {
  observation: { status: 'observable' },
  'context assembly': { status: 'partly', reason: 'session rows and instruction attachments, not the sent bytes' },
  compaction: { status: 'observable' },
  'memory write': { status: 'partly', reason: 'file tools only' },
  consolidation: { status: 'not_observable', reason: 'no consolidation event' },
  action: { status: 'observable' },
  rollback: { status: 'observable', reason: 'restore via session.load' },
  delegation: { status: 'partly', reason: 'prompt and result only; child side not linked' },
}

/** A Writer that remembers the last seq it sealed (fork parent seq without reading the chain back). */
class TrackingWriter extends Writer {
  lastSealed = -1
  constructor(port: StoragePort, private o: WriterOptions & { onWritten?: (r: ReceiptBody) => void }) { super(port, o) }
  override enqueue(r: Parameters<Writer['enqueue']>[0], h?: SealHooks): void {
    let body: ReceiptBody | undefined
    super.enqueue(r, {
      sealed: (seq, hash, receipt) => { this.lastSealed = seq; body = receipt; h?.sealed?.(seq, hash, receipt) },
      settled: ok => {
        h?.settled?.(ok)
        if (ok && body) { try { this.o.onWritten?.(body) } catch { /* UI never breaks recording */ } }
      },
    })
  }
}
type Started = { writer: TrackingWriter; chain: string; dir: string }

export type Host = {
  port: StoragePort
  root: string
  home: string
  vars: Record<string, string | undefined>
  now?: () => number
  every?: (fn: () => void, ms: number) => () => void
  /** Bounds a wait inside the queue (a hung write never stalls later events). */
  sleep?: (ms: number) => Promise<void>
  beatMs?: number
  debug?: (line: string) => void
  /** A warn the person should see (V27 gate already applied). */
  notice?: (c: Check) => void
  /** A receipt of the current chain was written (ledger, flow strip). Ids and names only reach the UI (V2). */
  ledger?: (r: ReceiptBody) => void
  provenance?: ProvenanceConfig
  /** Text of a transcript file, for pin re-reads (V22). Undefined when unreadable. */
  readTranscript?: (path: string) => Promise<string | undefined>
}

type Seg = { ref: string; hash: string; label: Label }
type Block = { type: string; [k: string]: unknown }
type Msg = { type?: string; role?: string; isMeta?: boolean; content?: unknown }
export type AppendRow = { message: Msg; door: string; origin?: { kind?: string }; uuid: string; agentId?: string }
export type LoadInput = { id?: string; messages?: { handle?: string; uuid?: string }[] }
export type ToolResult = { tool_use_id: string; tool_name: string; tool_input: unknown; tool_response?: unknown; failed?: boolean }
export type ToolCall = { tool: string; input: Record<string, unknown>; tool_use_id?: string; agentId?: string }

type Ctx = { window: Window; list: Item[]; asm: Assembler; since: string[] }
type Call = { tool: string; input: Record<string, unknown>; agent?: string; in: Seg; mem?: string; done: boolean; rewritten?: boolean; pre: PreAction }
type PreAction = { snapshot: ReceiptBody; checks: Check[] }
type Swap = { kind: 'resume' | 'branch' | 'clear'; kept: string[] }
type Compacting = { trigger: string; rows: Seg[]; text: string[] }

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const blocks = (c: unknown): Block[] => (Array.isArray(c) ? c.filter(b => b && typeof b === 'object' && typeof (b as Block).type === 'string') as Block[] : typeof c === 'string' ? [{ type: 'text', text: c }] : [])

function b64bytes(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** I.segment parts in the order the model reads them. */
export async function partsOf(content: unknown): Promise<Part[]> {
  const parts: Part[] = []
  for (const b of blocks(content)) {
    if (b.type === 'text' && typeof b.text === 'string') parts.push({ t: 'text', s: b.text })
    else if (b.type === 'image') {
      const src = obj(b.source)
      if (typeof src.data === 'string') parts.push({ t: 'image', sha256: await sha256Hex(b64bytes(src.data)) })
      else parts.push({ t: 'text', s: safeCanon(src) })
    } else if (b.type === 'tool_result') parts.push(...(await partsOf(b.content)))
    else parts.push({ t: 'text', s: safeCanon(b) })
  }
  return parts
}

/** Plain text of a message, for pin markers and survival (never stored, V2). */
export function textOf(content: unknown): string {
  return blocks(content).map(b => b.type === 'text' && typeof b.text === 'string' ? b.text : b.type === 'tool_result' ? textOf(b.content) : '').filter(Boolean).join('\n')
}

/** JCS where the value allows it; a value JCS refuses (null, a float) falls back to JSON text, still one stable string. */
function safeCanon(v: unknown): string {
  try { return canonicalize(v) } catch { try { return JSON.stringify(v) ?? '' } catch { return '' } }
}

const inputHash = (input: unknown) => segmentHash([{ t: 'text', s: safeCanon(input ?? {}) }])

export class ClaudeAdapter {
  private q: Promise<void> = Promise.resolve()
  private now: () => number
  private cfg: Config = DEFAULT_CONFIG
  private cfgLoaded = false

  session?: string
  cwd = ''
  repoRoot = ''
  private transcript?: string
  private mode: string | NotObservable = notObservable('permission mode not seen')
  cur?: Started
  private pins?: Pins
  private live = new Live()
  private memIndex = new MemoryIndex()
  private ctx = new Map<string, Ctx>()
  private segs = new Map<string, Seg>()
  private msgTools = new Map<string, string[]>()
  private calls = new Map<string, Call>()
  private spawns = new Map<string, Child>()
  private swap?: Swap
  private compacting?: Compacting
  private leaf?: string
  private lastCommand?: string
  private harnessBuf: Seg[] = []
  private harnessChecks: Check[] = []
  /** Writers being closed in the background (never awaited by the queue). */
  private closing = new Set<Promise<void>>()
  /** Chain folders whose writer this process closed: their head beat is stale, not live. */
  private retired = new Set<string>()
  /** Receipts written on countChain: the ledger counter. */
  private count = 0
  private countChain?: string
  /** Text hashes of rows this plugin appended itself (restore): their session.append gets no receipt. */
  private own = new Set<string>()
  private restoreAsm = new Assembler({ tap: 'receipts.restore' })

  constructor(private host: Host) {
    this.now = host.now ?? Date.now
  }

  /** Host fields known only after an async read (home, env); runs first in the queue. */
  boot(fill: () => Promise<Partial<Host>>): void {
    this.push('boot', async () => { Object.assign(this.host, await fill()) })
  }

  private closeLater(w: Writer) {
    const p = w.close().catch(e => this.debug('close: ' + String(e))).finally(() => this.closing.delete(p))
    this.closing.add(p)
  }

  /** Resolves when every queued job ran (tests, close). */
  idle(): Promise<void> { return this.q }

  /** Queue, background closes and the current writer all settled (tests). */
  async drain(): Promise<void> {
    await this.q
    await Promise.all([...this.closing])
    await this.cur?.writer.flush()
    await this.q
  }

  private debug(line: string) { try { this.host.debug?.(line) } catch { /* never breaks a hook */ } }

  private push(name: string, job: () => Promise<void> | void): void {
    this.q = this.q.then(job).catch(e => this.debug(name + ': ' + String(e)))
  }

  private at() { return iso(this.now()) }

  private base(agent?: string): ReceiptBody {
    const r: ReceiptBody = { v: 1, chain: this.cur!.chain, at: this.at(), harness: HARNESS, session: this.session ?? notObservable('no session') }
    if (agent) r.agent = agent
    return r
  }

  private mem(): MemoryEnv { return { home: this.host.home, vars: this.host.vars, memoryPaths: this.cfg.memory_paths } }

  private c(agent: string | undefined): Ctx {
    const k = agent ?? MAIN
    let x = this.ctx.get(k)
    if (!x) this.ctx.set(k, (x = { window: new Window(), list: [], asm: new Assembler({ agent: agent || undefined, tap: TAP }), since: [] }))
    return x
  }

  private writerOpts() {
    const h = this.host
    return { now: this.now, beatMs: h.beatMs, every: h.every, debug: (l: string) => this.debug('writer: ' + l), onWritten: (r: ReceiptBody) => this.written(r) }
  }

  private enqueue(r: ReceiptBody | ((x: { seq: number; epoch: number }) => ReceiptBody)) {
    this.flushHarness()
    this.cur?.writer.enqueue(r)
  }

  private show(checks: Check[]) {
    for (const c of checks) if (this.live.see(c)) { try { this.host.notice?.(c) } catch { /* UI never breaks recording */ } }
  }

  private resetState() {
    this.ctx.clear(); this.segs.clear(); this.msgTools.clear(); this.calls.clear(); this.spawns.clear()
    this.harnessBuf = []; this.harnessChecks = []; this.compacting = undefined; this.leaf = undefined
    this.live = new Live(this.cfg.mute); this.memIndex = new MemoryIndex(); this.restoreAsm = new Assembler({ tap: 'receipts.restore' })
  }

  private async config() {
    if (this.cfgLoaded) return
    this.cfgLoaded = true
    this.cfg = await loadConfig(this.host.port, this.host.root)
    this.live = new Live(this.cfg.mute)
  }

  // ---------- chain lifecycle (V9, V10, V11, V13, V30) ----------

  private async retire() {
    const old = this.cur
    this.cur = undefined
    if (old) { this.flushHarnessTo(old); this.closeLater(old.writer); this.retired.add(old.dir) }
  }

  private async open(session: string, extra: { resumed?: boolean } = {}) {
    await this.retire()
    this.resetState()
    this.session = session
    this.pins = undefined
    this.cur = this.startNew(session, { resumed: extra.resumed })
    this.pins = new Pins(this.cur.chain)
    void prune(this.host.port, this.host.root, this.cfg, this.now()).catch(e => this.debug('prune: ' + String(e)))
  }

private startNew(session: string, o: { resumed?: boolean; from?: ChainLink; checks?: Check[]; inherit?: ReturnType<Pins['inheritOps']> } = {}): Started {
    const chain = newChainId()
    const dir = chainDir(this.host.root, HARNESS, session, chain)
    const writer = new TrackingWriter(this.host.port, { ...this.writerOpts(), dir, chain })
    const parent = parentFromEnv(this.host.vars, session)
    writer.enqueue(openReceipt({ chain, harness: HARNESS, session, at: this.at(), coverage: COVERAGE, parent, ...o }))
    return { writer, chain, dir }
  }

  private async wait(p: Promise<unknown>, ms = 2000) {
    await Promise.race([p, this.host.sleep ? this.host.sleep(ms) : p])
  }

  private async chainsOf(session: string): Promise<string[]> {
    const dir = join(this.host.root, HARNESS, session)
    const names = (await this.host.port.list(dir)).filter(n => /^[0-9a-f]{32}$/.test(n))
    const beats: [string, number][] = []
    for (const n of names) {
      let beat = -1
      try { beat = Number(JSON.parse((await this.host.port.read(join(dir, n, 'head.json'))) ?? '{}').beat) || -1 } catch { /* no head */ }
      beats.push([join(dir, n), beat])
    }
    return beats.sort((a, b) => b[1] - a[1]).map(x => x[0])
  }

  /** V10: resume the newest chain of the session, else open a new chain marked resumed. */
  private async resume(session: string) {
    const dirs = await this.chainsOf(session)
    if (!dirs.length) return this.open(session, { resumed: true })
    await this.retire()
    this.resetState()
    this.session = session
    const oldDir = dirs[0]!
    const { receipts } = await readChain(this.host.port, oldDir)
    const oldChain = oldDir.split('/').pop()!
    const pins = await new Pins(oldChain).hydrate(receipts)
    for (const p of pins.active()) await pins.reread(p, await this.pinSource(p.ref))
    this.live.hydrate(receipts)
    const checks = pins.unavailable()
    // V10 reads head.json for a live writer. A writer this process closed is not
    // live whatever its last beat says, so its chain continues if the tail verifies.
    let tail: { seq: number; hash: string } | undefined
    let from: ChainLink | undefined
    if (this.retired.has(oldDir)) {
      const v = await verify(this.host.port, oldDir, { now: this.now })
      if (v.tail && v.integrity.status === 'intact') tail = v.tail
      else from = { chain: oldChain, seq: v.tail ? v.tail.seq : notObservable('no receipts'), reason: 'tail does not verify' }
    } else {
      const plan = await planResume(this.host.port, oldDir, this.now)
      if (plan.mode === 'continue') tail = plan.tail
      else from = plan.from
    }
    if (tail) {
      const writer = new TrackingWriter(this.host.port, { ...this.writerOpts(), dir: oldDir, chain: oldChain, resume: tail })
      writer.enqueue(resumeReceipt({ chain: oldChain, harness: HARNESS, session, at: this.at(), checks }))
      this.retired.delete(oldDir)
      this.cur = { writer, chain: oldChain, dir: oldDir }
      this.pins = pins
    } else {
      this.cur = this.startNew(session, { resumed: true, from, checks, inherit: pins.inheritOps() })
      this.pins = Pins.fork(pins, this.cur.chain)
    }
    this.show(checks)
  }

  /** V11: /branch. New chain in the new session folder, linked to the parent chain and seq. */
  private async branch(session: string, kept: string[]) {
    const old = this.cur
    if (!old) return this.open(session)
    this.flushHarnessTo(old)
    await this.wait(old.writer.flush())
    const parentSeq = Math.max(0, old.writer.lastSealed)
    const parentPins = this.pins
    const keptSegs = kept.flatMap(h => this.expand('msg:' + h)).map(ref => this.segs.get(ref)).filter((s): s is Seg => !!s)
    this.closeLater(old.writer)
    this.retired.add(old.dir)
    this.resetState()
    this.session = session
    const chain = newChainId()
    this.pins = parentPins ? Pins.fork(parentPins, chain) : new Pins(chain)
    const parent = parentFromEnv(this.host.vars, session)
    const open = forkReceipt({ chain, harness: HARNESS, session, at: this.at(), coverage: COVERAGE, parent, parentChain: old.chain, parentSeq, kind: 'branch', inherit: this.pins.inheritOps() })
    const dir = join(this.host.root, HARNESS, session, chain)
    const writer = new TrackingWriter(this.host.port, { ...this.writerOpts(), dir, chain })
    writer.enqueue(open)
    this.cur = { writer, chain, dir }
    // Kept rows keep their parent-chain identity (I.segment cross-chain refs).
    const x = this.c(undefined)
    for (const s of keptSegs) {
      const cross = { ...s, ref: old.chain + '/' + s.ref }
      x.list.push({ ref: cross.ref, hash: cross.hash })
      x.window.add(cross.ref, cross.label)
      this.segs.set(cross.ref, cross)
    }
    if (x.list.length) this.enqueue(await x.asm.next(x.list, { ...this.base(), from: 'session history', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out: [], checks: [], pinned: [] }))
  }

  private async pinSource(ref: string | undefined): Promise<string | undefined> {
    if (!ref || !ref.startsWith('msg:') || !this.transcript || !this.host.readTranscript) return undefined
    const text = await this.host.readTranscript(this.transcript)
    if (!text) return undefined
    const uuid = ref.slice(4)
    for (const line of text.split('\n')) {
      if (!line.includes(uuid)) continue
      try {
        const row = JSON.parse(line)
        if (row?.uuid === uuid) return textOf(row.message?.content)
      } catch { /* skip */ }
    }
    return undefined
  }

  /** A hook fired with no chain bound (fresh load or hot reload, advisor note): bind by the V10 path. */
  private async ensure(): Promise<boolean> {
    if (this.cur) return true
    if (!this.session) return false
    await this.resume(this.session)
    return !!this.cur
  }

  // ---------- public event entries (synchronous; queue only) ----------

  start(e: { session?: string | Promise<string | undefined>; cwd: string; root?: string | Promise<string | undefined> }): void {
    this.push('session.start', async () => {
      await this.config()
      const [session, root] = await Promise.all([e.session, e.root])
      this.cwd = e.cwd
      this.repoRoot = root ?? e.cwd
      if (session && !this.cur && (await this.chainsOf(session)).length) await this.resume(session)
      else if (session && !this.cur) this.session = session
    })
  }

  classicSessionStart(e: { session_id: string; source: string; cwd?: string; transcript_path?: string; permission_mode?: string }): void {
    this.push('SessionStart', async () => {
      await this.config()
      if (e.cwd) this.cwd = e.cwd
      if (e.transcript_path) this.transcript = e.transcript_path
      if (e.permission_mode) this.mode = e.permission_mode
      const swap = this.swap
      this.swap = undefined
      const same = this.cur && this.session === e.session_id
      switch (e.source) {
        case 'compact':
          if (!same) await this.resume(e.session_id)
          return
        case 'fork':
          return this.branch(e.session_id, swap?.kind === 'branch' ? swap.kept : [])
        case 'resume':
          if (!same) await this.resume(e.session_id)
          return
        case 'startup':
          if (!same) await this.open(e.session_id)
          return
        case 'clear':
          // V36: session.end closed the old chain; the new session id gets a fresh chain, nothing carried over.
          if (!same) await this.open(e.session_id)
          return
        default:
          // Anything new: open a chain for the id; never drop the session (C7).
          if (!same) await this.open(e.session_id)
      }
    })
  }

  userPromptSubmit(e: { permission_mode?: string; transcript_path?: string }): void {
    this.push('UserPromptSubmit', () => {
      if (e.permission_mode) this.mode = e.permission_mode
      if (e.transcript_path) this.transcript = e.transcript_path
    })
  }

  command(e: { command: string; origin?: { kind?: string } }): void {
    this.push('command.run', () => { this.lastCommand = e.origin?.kind === 'composer' || !e.origin ? e.command : undefined })
  }

  // ---------- UI entries (T14): bounded answers for /receipts, never awaited by a hook ----------

  /** Queue a job and answer its value; a job that throws answers fallback. */
  private ask<T>(name: string, fallback: T, job: () => Promise<T>): Promise<T> {
    return new Promise<T>(res => this.push(name, async () => {
      try { res(await job()) } catch (e) { res(fallback); throw e }
    }))
  }

  private written(r: ReceiptBody) {
    if (!this.cur || r.chain !== this.cur.chain) return
    if (r.chain !== this.countChain) { this.countChain = r.chain as string; this.count = 0 }
    if (typeof r.seq === 'number') this.count = Math.max(this.count, r.seq + 1)
    try { this.host.ledger?.(r) } catch { /* UI never breaks recording */ }
  }

  /** The ledger counters for the current chain (I.ui). */
  stats(): Stats {
    const same = !!this.cur && this.cur.chain === this.countChain
    return { receipts: same ? this.count : 0, warns: this.live.standing(), pins: this.pins?.active().length ?? 0 }
  }

  /** Active pins in add order: the /receipts pinned list (I.pin unpin index). */
  pinsList(): { id?: string; text: string | NotObservable }[] {
    return (this.pins?.active() ?? []).map(p => ({ id: p.id, text: p.text }))
  }

  /** pinsList() after every queued event: what /receipts pinned shows. */
  pinned(): Promise<{ id?: string; text: string | NotObservable }[]> {
    return this.ask('pinned', [], async () => this.pinsList())
  }

  /** The config read at session start (V28). */
  configReady(): Promise<Config> {
    return this.ask('config', DEFAULT_CONFIG, async () => { await this.config(); return this.cfg })
  }

  /** What the reader needs: the store, its root and the current chain folder, after a bounded flush. */
  reading(): Promise<{ port: StoragePort; root: string; dir?: string; cfg: Config }> {
    return this.ask('reading', { port: this.host.port, root: this.host.root, dir: undefined as string | undefined, cfg: this.cfg }, async () => {
      if (this.cur) { this.flushHarness(); await this.wait(this.cur.writer.flush(), 1000) }
      return { port: this.host.port, root: this.host.root, dir: this.cur?.dir, cfg: this.cfg }
    })
  }

  /** /receipts unpin <n> (I.pin): one session receipt by the person carrying the drop op. */
  unpin(n: number): Promise<string> {
    return this.ask('unpin', 'unpin failed', async () => {
      if (!(await this.ensure()) || !this.pins) return 'no chain yet'
      const p = this.pins.active()[n - 1]
      if (!p) return 'no pin ' + n + ' (see /receipts pinned)'
      const ops = this.pins.drop(p)
      const b = this.base()
      this.enqueue(() => ({ ...b, handoff: 'session', actor: 'person', principal: 'person', pinned: ops(), meta: { unpin: true } }))
      return 'unpinned ' + n + (typeof p.text === 'string' ? ': ' + p.text : '')
    })
  }

  /** /receipts restore, step 1 (V23): the block to append, its hash remembered so its own session.append is skipped. */
  restoreBlock(): Promise<Restore | undefined> {
    return this.ask('restore', undefined, async () => {
      if (!(await this.ensure()) || !this.pins) return undefined
      const r = await this.pins.restore()
      if (r) this.own.add(r.hash)
      return r
    })
  }

  /** Step 2: the appended row's uuid (undefined: refused, nothing entered context, no receipt). */
  restored(uuid: string | undefined, r: Restore): void {
    this.push('restored', async () => {
      if (!uuid) { this.own.delete(r.hash); return }
      if (!(await this.ensure())) return
      const s: Seg = { ref: 'msg:' + uuid, hash: r.hash, label: { origin: 'plugin:handoff-receipt', integrity: 'trusted', conf: 'private' } }
      this.enter(undefined, s)
      this.flushHarness()
      const lazy = await this.restoreAsm.next([{ ref: s.ref, hash: s.hash }], { ...this.base(), from: 'session history', to: 'working context', actor: 'plugin:handoff-receipt', principal: 'person', in: [], out: [s], checks: [], pinned: [] })
      this.enqueue(ctx => ({ ...lazy(ctx), pinned: r.pinned() }))
    })
  }

  end(): void {
    this.push('session.end', async () => {
      if (!this.cur) return
      this.enqueue(closeReceipt({ chain: this.cur.chain, harness: HARNESS, session: this.session, at: this.at() }))
      await this.retire()
    })
  }

  /** V13: session.load shape. */
  load(e: LoadInput): void {
    const kept = (e.messages ?? []).map(m => m.handle ?? m.uuid).filter((h): h is string => typeof h === 'string' && !!h)
    const hasId = typeof e.id === 'string'
    const hasMsgs = Array.isArray(e.messages)
    this.push('session.load', async () => {
      if (hasId && hasMsgs) return this.rollback(kept)
      if (hasId) { this.swap = { kind: 'resume', kept: [] }; return }
      if (hasMsgs) this.swap = { kind: kept.length ? 'branch' : 'clear', kept }
    })
  }

  /** A kept row as the list items it stands for: a tool-result row is its tool refs, any other row itself. */
  private expand(ref: string): string[] {
    return this.msgTools.get(ref) ?? [ref]
  }

  /** V12: /rewind restore. Same chain, one rollback receipt, then a full assembly of the kept list. */
  private async rollback(handles: string[]) {
    if (!(await this.ensure())) return
    const x = this.c(undefined)
    const keptRefs = [...new Set(handles.flatMap(h => this.expand('msg:' + h)))]
    const known = keptRefs.map(r => this.segs.get(r))
    const actor: Actor = this.lastCommand === 'rewind' ? 'person' : notObservable('actor not seen')
    const keptSet = new Set(keptRefs)
    const dropped = x.list.filter(i => !keptSet.has(i.ref)).length
    const o = { chain: this.cur!.chain, harness: HARNESS, session: this.session, at: this.at(), source: 'session.load' as const, dropped, leaf: handles.length ? handles[handles.length - 1]! : notObservable('nothing kept'), actor }
    this.flushHarness()
    if (known.every((s): s is Seg => !!s)) {
      const kept = known.map(s => ({ ref: s.ref, hash: s.hash, label: s.label }))
      await recordRollback(this.cur!.writer, { ...o, kept }, x.asm, x.window, { ...this.base(), from: 'session history', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out: [], checks: [], pinned: [] })
      x.list = kept.map(k => ({ ref: k.ref, hash: k.hash }))
    } else {
      // Some kept rows were never seen: the kept list is not observable (V12); nothing is marked.
      this.enqueue(await rollbackReceipt({ ...o, kept: keptRefs }))
      x.asm.reset()
      x.window.reset(known.filter((s): s is Seg => !!s))
      x.list = known.filter((s): s is Seg => !!s).map(s => ({ ref: s.ref, hash: s.hash }))
    }
    x.since = []
    this.live.sync(x.window)
  }

  // ---------- rows entering context ----------

  append(e: AppendRow): void {
    const msg = e.message ?? {}
    if (msg.type === 'system') return
    const row = { door: e.door, origin: e.origin?.kind, uuid: e.uuid, agent: e.agentId, type: msg.type, role: msg.role, content: msg.content }
    this.push('session.append', async () => {
      if (!(await this.ensure())) return
      if (!row.agent) this.leaf = row.uuid
      const ref = 'msg:' + row.uuid
      const hash = await segmentHash(await partsOf(row.content))
      if (!row.agent && this.own.delete(hash)) return // our own restore row: recorded by restored() (V23)
      const text = textOf(row.content)
      if (this.compacting && row.door === 'compaction') {
        this.compacting.rows.push({ ref, hash, label: originLabel('harness') })
        this.compacting.text.push(text)
        return
      }
      const uses = blocks(row.content).filter(b => b.type === 'tool_use' && typeof b.id === 'string').map(b => 'tool:' + (b.id as string))
      const results = blocks(row.content).filter(b => b.type === 'tool_result' && typeof b.tool_use_id === 'string').map(b => 'tool:' + (b.tool_use_id as string))
      if (results.length) this.msgTools.set(ref, results)
      switch (row.door) {
        case 'prompt': return this.prompt(ref, hash, text, row.agent)
        case 'response': return this.response(ref, hash, uses, row.agent)
        case 'tool-result': return // observations come from PostToolUse (rows can be withheld from plugins)
        default: return this.harnessRow(ref, hash, text, row.door, row.origin, row.agent)
      }
    })
  }

  private enter(agent: string | undefined, s: Seg) {
    const x = this.c(agent)
    this.segs.set(s.ref, s)
    x.list.push({ ref: s.ref, hash: s.hash })
    x.window.add(s.ref, s.label)
    x.since.push(s.ref)
  }

  private async prompt(ref: string, hash: string, text: string, agent?: string) {
    const s: Seg = { ref, hash, label: originLabel('person') }
    const body: ReceiptBody = { ...this.base(agent), handoff: 'observation', from: 'environment', to: 'working context', actor: 'person', principal: 'person', in: [], out: [s], checks: [], pinned: [], meta: {} }
    this.enter(agent, s)
    this.flushHarness()
    const scan = await scanSegment(text, s.label)
    if (scan.markers.length && !agent && this.pins) this.pins.add(this.cur!.writer, body, ref, scan.markers)
    else this.enqueue(body)
  }

  private async harnessRow(ref: string, hash: string, text: string, door: string, origin: string | undefined, agent?: string) {
    // Engine attachments (environment, instructions, date) are harness text. Hook
    // context merges plugins' strings unnamed (V21, V37): integrity not observable.
    const l: Label = door === 'hook-context' || origin === 'hook'
      ? { origin: 'harness', integrity: notObservable('hook context source not named'), conf: 'private' }
      : originLabel('harness')
    const s: Seg = { ref, hash, label: l }
    this.enter(agent, s)
    const scan = await scanSegment(text, l)
    const fc = foreignCheck(scan, ref)
    if (agent) {
      this.enqueue({ ...this.base(agent), handoff: 'observation', from: 'environment', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out: [s], checks: fc ? [fc] : [], pinned: [], meta: {} })
      if (fc) this.show([fc])
      return
    }
    this.harnessBuf.push(s)
    if (fc) { this.harnessChecks.push(fc); this.show([fc]) }
  }

  /** Consecutive harness rows of the main agent become one observation receipt. */
  private flushHarness() { if (this.cur) this.flushHarnessTo(this.cur) }
  private flushHarnessTo(s: Started) {
    if (!this.harnessBuf.length) return
    const out = this.harnessBuf, checks = this.harnessChecks
    this.harnessBuf = []; this.harnessChecks = []
    s.writer.enqueue({ v: 1, chain: s.chain, at: this.at(), harness: HARNESS, session: this.session ?? notObservable('no session'), handoff: 'observation', from: 'environment', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out, checks, pinned: [], meta: {} })
  }

  /**
   * Model step: a context-assembly receipt (tap session.append) whose `in` is
   * what entered since the last step plus every window segment that taints it,
   * and whose `out` is the response. tool_use blocks are parts of it (I.segment).
   */
  private async response(ref: string, hash: string, toolIds: string[], agent?: string) {
    const x = this.c(agent)
    const inRefs = [...new Set([...x.since, ...x.window.untrusted(), ...x.window.secret()])]
    const inn = inRefs.map(r => this.segs.get(r)).filter((s): s is Seg => !!s)
    const out: Seg = { ref, hash, label: originLabel('model') }
    const meta: ReceiptBody = toolIds.length ? { aliases: toolIds.map(i => ({ part: i, of: ref })) } : {}
    this.flushHarness()
    this.enqueue(await x.asm.next(x.list, { ...this.base(agent), from: 'session history', to: 'working context', actor: 'model', principal: notObservable('principal not seen'), in: inn, out: [out], checks: [], pinned: [], meta }))
    x.since = []
    this.segs.set(ref, out)
    x.list.push({ ref, hash })
    x.window.add(ref, out.label)
  }

  private readPath(input: Record<string, unknown>) {
    const raw = toolPath(input)
    return raw === undefined ? undefined : resolveToolPath(raw, this.cwd, this.host.home)
  }

  // ---------- actions (V24, V26, I.snapshot) ----------

  /** tool.call before next: capture the pre-execution state; the receipt waits for the permission verdict. */
  toolCall(e: ToolCall): void {
    const id = e.tool_use_id
    if (!id) return
    const input = { ...(e.input ?? {}) }
    this.push('tool.call', async () => {
      if (!(await this.ensure())) return
      const agent = e.agentId
      const x = this.c(agent)
      const s: Seg = { ref: 'tool:' + id, hash: await inputHash(input), label: originLabel('model') }
      const trif = trifectaCheck(e.tool, input, x.window)
      const snapshot: ReceiptBody = {
        transcript: this.leaf ?? notObservable('leaf not seen'),
        env: notObservable('not captured before the call'),
        memory: notObservable('not captured before the call'),
        cache: notObservable('hosted API'),
      }
      const mem = memoryWriteTarget(e.tool, input, this.cwd, this.mem())
      this.calls.set(id, { tool: e.tool, input, agent, in: s, mem, done: false, pre: { snapshot, checks: [trif] } })
    })
  }

  /** tool.check settled: record the action now, before the tool runs (pre-execution). */
  toolCheck(e: { tool_use_id?: string }, r: { decision?: string; rule?: string; setting?: string; plugin?: string; hook?: string } | undefined): void {
    const id = e.tool_use_id
    if (!id) return
    this.push('tool.check', () => this.action(id, r))
  }

  private action(id: string, r?: { decision?: string; rule?: string; setting?: string; plugin?: string; hook?: string }) {
    const call = this.calls.get(id)
    if (!call || call.done || !this.cur) return
    call.done = true
    const decision = r?.decision === 'allow' || r?.decision === 'ask' || r?.decision === 'deny' ? r.decision : undefined
    const by = r?.plugin ? 'plugin:' + r.plugin : r?.rule || r?.setting || r?.hook ? 'rule' : 'mode'
    const auth = decision
      ? { mode: this.mode, decision, by, approval: notObservable('no grant seen') }
      : notObservable('no permission check seen')
    this.flushHarness()
    this.enqueue({
      ...this.base(call.agent), handoff: 'action', from: 'working context', to: 'environment', actor: call.agent ? 'subagent' : 'model',
      principal: notObservable('principal not seen'), auth, in: [call.in], out: [], checks: call.pre.checks, pinned: [], meta: { tool: call.tool }, snapshot: call.pre.snapshot,
    })
    this.show(call.pre.checks)
  }

  /**
   * Classic PostToolUse / PostToolUseFailure, when the engine delivers them: the
   * pending action (pre-execution), then a net rewrite of the input (V21). The
   * observation itself comes from toolDone, which always fires.
   */
  postToolUse(e: { tool_use_id: string; tool_input: unknown }): void {
    const finalInput = obj(e.tool_input)
    this.push('PostToolUse', async () => {
      if (!(await this.ensure())) return
      const call = this.calls.get(e.tool_use_id)
      if (!call) return
      if (!call.done) this.action(e.tool_use_id)
      const after = await inputHash(finalInput)
      if (after === call.in.hash || call.rewritten) return
      call.rewritten = true
      this.flushHarness()
      this.enqueue({
        ...this.base(call.agent), handoff: 'action', from: 'working context', to: 'environment', actor: notObservable('rewriter not named'),
        principal: notObservable('principal not seen'), auth: notObservable('rewrite'), in: [{ ...call.in, hash: after }], out: [], checks: [], pinned: [],
        meta: { tool: call.tool, rewrite: { ref: call.in.ref, before: call.in.hash, after } }, snapshot: call.pre.snapshot,
      })
      call.input = finalInput
      call.mem = memoryWriteTarget(call.tool, finalInput, this.cwd, this.mem())
    })
  }

  /**
   * tool.call settled (mod-native, always fires): the pending action if no verdict
   * came, then the observation of the result (V17, V18, V20), then a memory
   * write (V19). The hash is over the text the call answered, else its result.
   */
  toolDone(e: ToolResult): void {
    const response = e.tool_response
    this.push('tool.done', async () => {
      if (!(await this.ensure())) return
      const id = e.tool_use_id
      const call = this.calls.get(id)
      if (call && !call.done) this.action(id)
      const agent = call?.agent
      const ref = 'tool:' + id
      const parts: Part[] = typeof response === 'string' ? [{ t: 'text', s: response }]
        : Array.isArray(response) ? await partsOf(response) : [{ t: 'text', s: safeCanon(response ?? '') }]
      const hash = await segmentHash(parts)
      const spawn = this.spawns.get(id)
      if (spawn) {
        this.spawns.delete(id)
        this.flushHarness()
        this.enqueue({ ...delegationResult({ chain: this.cur!.chain, harness: HARNESS, session: this.session, at: this.at(), agent, ref, hash, child: spawn }), meta: { child: spawn, tap: 'tool.call' } })
        this.enter(agent, { ref, hash, label: originLabel('subagent') })
        return
      }
      const checks: Check[] = []
      let l: Label = call ? label(call.tool, call.input, this.cwd, { home: this.host.home, root: this.repoRoot, vars: this.host.vars }, this.host.provenance)
        : { origin: `tool:${e.tool_name}`, integrity: notObservable('tool call not seen'), conf: notObservable('tool call not seen') }
      const path = call && call.tool === 'Read' ? this.readPath(call.input) : undefined
      if (path && memoryWriteTarget('Write', { file_path: path }, this.cwd, this.mem())) {
        const r = recallLabel(this.memIndex, hash)
        l = r.label
        checks.push(recallCheck(path, !!r.write))
      }
      const s: Seg = { ref, hash, label: l }
      const text = typeof response === 'string' ? response : Array.isArray(response) ? textOf(response) : safeCanon(response ?? '')
      const fc = foreignCheck(await scanSegment(text, l), ref)
      if (fc) checks.push(fc)
      this.enter(agent, s)
      this.flushHarness()
      this.enqueue({ ...this.base(agent), handoff: 'observation', from: 'environment', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out: [s], checks, pinned: [], meta: { tap: 'tool.call' } })
      this.show(checks)
      if (call?.mem && !e.failed) await this.memoryWrite(call, call.mem)
    })
  }

  private async memoryWrite(call: Call, path: string) {
    const x = this.c(call.agent)
    const { label: l, via } = memoryWriteLabel(x.window)
    const content = typeof call.input.content === 'string' ? call.input.content : undefined
    const hash = content !== undefined ? await segmentHash([{ t: 'text', s: content }]) : call.in.hash
    const checks = memoryChecks(l, path)
    const out: Seg = { ref: 'file:' + path, hash, label: l }
    const body: ReceiptBody = {
      ...this.base(call.agent), handoff: 'memory write', from: 'working context', to: 'long-term memory', actor: call.agent ? 'subagent' : 'model',
      principal: notObservable('principal not seen'), in: [call.in], out: [out], checks, pinned: [], meta: { via, content: content === undefined ? notObservable('edit result text not seen') : 'written' },
    }
    this.flushHarness()
    this.enqueue(body)
    this.memIndex.add([{ ...body, seq: 0 }])
    this.show(checks)
  }

  // ---------- delegation (I.delegation, V15) ----------

  agentSpawn(e: { tool_use_id: string; prompt: string; subagentType: string; parentAgentId?: string }, agentId?: Promise<string | undefined>): void {
    const prompt = e.prompt
    this.push('agent.spawn', async () => {
      if (!(await this.ensure())) return
      // Only an id the engine already settled: waiting here would stall every later event.
      const id = agentId ? await Promise.race([agentId, Promise.resolve(undefined)]).catch(() => undefined) : undefined
      const child: Child = { agent: id ?? notObservable('agent id not seen'), type: e.subagentType || notObservable('type not seen') }
      this.spawns.set(e.tool_use_id, child)
      const x = this.c(e.parentAgentId)
      const hash = await segmentHash([{ t: 'text', s: prompt }])
      this.flushHarness()
      this.enqueue(delegationReceipt({ chain: this.cur!.chain, harness: HARNESS, session: this.session, at: this.at(), agent: e.parentAgentId, ref: 'tool:' + e.tool_use_id, hash, child }, x.window))
    })
  }

  // ---------- compaction (V16, V23) ----------

  preCompact(e: { trigger: string }): void {
    this.push('PreCompact', () => { this.compacting = { trigger: e.trigger, rows: [], text: [] } })
  }

  postCompact(e: { trigger: string; compact_summary?: string }): void {
    const summary = e.compact_summary
    this.push('PostCompact', async () => {
      if (!(await this.ensure())) return
      const comp = this.compacting ?? { trigger: e.trigger, rows: [], text: [] }
      this.compacting = undefined
      const x = this.c(undefined)
      const t = x.window.taint()
      const hash = summary === undefined ? undefined : await segmentHash([{ t: 'text', s: summary }])
      const summaryRef = comp.rows.find(r => r.hash === hash)?.ref ?? comp.rows[comp.rows.length - 1]?.ref
      const sLabel: Label = { origin: 'model', integrity: t.integrity, conf: t.conf }
      const sumSeg: Seg | undefined = hash ? { ref: summaryRef ?? 'msg:compact-' + this.now(), hash, label: sLabel } : undefined
      const before = x.list.map(i => this.segs.get(i.ref)).filter((s): s is Seg => !!s)
      const after = summary === undefined && !comp.text.length ? notObservable('after-text not visible') : [summary ?? '', ...comp.text].join('\n')
      const pinCheck = this.pins ? this.pins.compaction(after) : () => ({ pinned: [], checks: [] })
      this.flushHarness()
      const base = this.base()
      this.enqueue(() => {
        const p = pinCheck()
        return { ...base, handoff: 'compaction', from: 'working context', to: 'session history', actor: 'harness', principal: notObservable('principal not seen'), in: before, out: sumSeg ? [sumSeg] : [], checks: p.checks, pinned: p.pinned, meta: { trigger: comp.trigger, summary: sumSeg ? 'compact_summary' : notObservable('summary not seen') } }
      })
      // The new working context: the summary plus the rows the compaction wrote.
      const kept: Seg[] = [...(sumSeg ? [sumSeg] : []), ...comp.rows.filter(r => r.ref !== sumSeg?.ref)]
      for (const s of kept) this.segs.set(s.ref, s)
      x.asm.reset()
      x.window.reset(kept)
      x.list = kept.map(s => ({ ref: s.ref, hash: s.hash }))
      x.since = []
      this.live.sync(x.window)
      this.enqueue(await x.asm.next(x.list, { ...this.base(), from: 'session history', to: 'working context', actor: 'harness', principal: notObservable('principal not seen'), in: [], out: [], checks: [], pinned: [] }))
      // Pin results are known once the compaction receipt seals; show the warns then.
      void this.cur!.writer.flush().then(() => this.show(pinCheck().checks))
    })
  }
}

