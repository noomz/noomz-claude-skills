// Checks, live dedupe and config (V25, V26, V27, V28). Every check is plain
// code (C3). Write-time builders return stored check entries, each naming its
// dedupe subject (I.receipt). chain.verify and context.replay are read-time
// only and never stored. Live decides what the person sees: a warn once per
// (check, subject) per chain, re-armed when the condition clears; muted,
// note, pass and not observable results are recorded but never shown.
import type { ReplayResult } from './assembly'
import { egress, type Label } from './label'
import type { Window } from './memory'
import { join, type StoragePort } from './port'
import type { NotObservable } from './session'
import type { Verdict } from './verify'

export type CheckResult = 'pass' | 'warn' | 'note' | NotObservable
export type Check = { name: string; result: CheckResult; kind: 'code'; subject: string }

/** The twelve checks of V25 and the level each reaches at its worst. */
export const CHECKS = {
  'memory.taint': 'warn',
  'memory.secret': 'warn',
  'memory.unmatched': 'note',
  'pin.survival': 'warn',
  'pin.unavailable': 'warn',
  'pin.foreign': 'warn',
  'approval.reuse': 'warn',
  'approval.crossed': 'warn',
  'chain.gap': 'note',
  'chain.verify': 'warn',
  'context.replay': 'warn',
  'action.trifecta': 'warn',
} as const
export type CheckName = keyof typeof CHECKS

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x

export const check = (name: CheckName, result: CheckResult, subject: string): Check => ({ name, result, kind: 'code', subject })

// ------------------------------------------------------------- write time

/** memory.taint and memory.secret for a memory-write receipt (V19, V25). Subject: the memory path. */
export function memoryChecks(label: Pick<Label, 'integrity' | 'conf'>, path: string): Check[] {
  const taint: CheckResult = isNO(label.integrity) ? label.integrity : label.integrity === 'untrusted' ? 'warn' : 'pass'
  const secret: CheckResult = isNO(label.conf) ? label.conf : label.conf === 'secret' ? 'warn' : 'pass'
  return [check('memory.taint', taint, path), check('memory.secret', secret, path)]
}

/** memory.unmatched for a recall context-assembly receipt (V20): a note when no write receipt matched. */
export function recallCheck(path: string, matched: boolean): Check {
  return check('memory.unmatched', matched ? 'pass' : 'note', path)
}

/** gap receipt (V6): chain.gap is always a note. Subject: the chain. */
export const gapCheck = (chain: string): Check => check('chain.gap', 'note', chain)

/** Subject of a trifecta pair. */
export const pairSubject = (untrusted: string, secret: string) => untrusted + '|' + secret

/**
 * action.trifecta (V26), pre-execution: an egress action while the acting
 * agent's window holds an untrusted and a conf: secret segment. The window
 * is read first; egress matters only when both are present. Subject: the first
 * (untrusted, secret) pair in window order, or '-' when there is no pair. A
 * command the splitter cannot read is not observable (C10).
 */
export function trifectaCheck(tool: string, input: Record<string, unknown>, w: Pick<Window, 'untrusted' | 'secret'>): Check {
  const u = w.untrusted()[0]
  const s = w.secret()[0]
  if (u === undefined || s === undefined) return check('action.trifecta', 'pass', '-')
  const subject = pairSubject(u, s)
  const e = egress(tool, input)
  return check('action.trifecta', isNO(e) ? e : e ? 'warn' : 'pass', subject)
}

// -------------------------------------------------------------- read time

/** chain.verify (V7, V25): tampered or truncated warn; open-dead or head-stale note. Never stored. */
export function verifyCheck(v: Verdict, chain: string): Check {
  if (v.integrity.status === 'tampered') return check('chain.verify', 'warn', chain)
  if (v.lifecycle === 'open-dead' || v.notes.includes('head-stale')) return check('chain.verify', 'note', chain)
  return check('chain.verify', 'pass', chain)
}

/** context.replay (V27) per replayed assembly. Subject: (agent, branch). Never stored. */
export function replayCheck(r: ReplayResult): Check {
  const branch = r.branch === undefined ? '?' : String(r.branch)
  return check('context.replay', r.result, (r.agent ?? 'main') + '|' + branch)
}

// ------------------------------------------------------------------- live

/**
 * What the person sees live, per chain (V27). see() returns true for a warn
 * shown now. A pass on the same subject re-arms, except for action.trifecta,
 * whose pass may come from a non-egress action with the same dirty window:
 * its pairs re-arm only when sync() sees one of their refs leave the window.
 */
export class Live {
  private shown = new Set<string>()
  private mute: Set<string>

  constructor(mute: Iterable<string> = []) {
    this.mute = new Set(mute)
  }

  see(c: Pick<Check, 'name' | 'result' | 'subject'>): boolean {
    const key = JSON.stringify([c.name, c.subject])
    if (c.result === 'pass') {
      if (c.name !== 'action.trifecta') this.shown.delete(key)
      return false
    }
    if (c.result !== 'warn' || CHECKS[c.name as CheckName] !== 'warn') return false
    if (this.shown.has(key)) return false
    this.shown.add(key)
    return !this.mute.has(c.name)
  }

  /** Warns standing now (shown, not re-armed), muted checks left out: the ledger's ⚠ count. */
  standing(): number {
    let n = 0
    for (const key of this.shown) if (!this.mute.has((JSON.parse(key) as [string])[0])) n++
    return n
  }

  /** Re-arm trifecta pairs once either ref has left the acting agent's window. */
  sync(w: Pick<Window, 'untrusted' | 'secret'>): void {
    const u = new Set(w.untrusted()), s = new Set(w.secret())
    for (const key of [...this.shown]) {
      const [name, subject] = JSON.parse(key) as [string, string]
      if (name !== 'action.trifecta') continue
      const [a, b] = subject.split('|')
      if (!u.has(a!) || !s.has(b!)) this.shown.delete(key)
    }
  }

  /** A continuing chain after resume: replay stored checks so warns already shown stay quiet. */
  hydrate(receipts: Iterable<Record<string, unknown>>): this {
    for (const r of receipts) {
      if (!Array.isArray(r.checks)) continue
      for (const c of r.checks as Record<string, unknown>[]) {
        if (c && typeof c.name === 'string' && typeof c.subject === 'string') this.see(c as Check)
      }
    }
    return this
  }
}

// ----------------------------------------------------------------- config

export type View = 'ledger' | 'flow'
export type Config = { mute: string[]; memory_paths: string[]; retain_days: number; view: View; pane: boolean }

export const DEFAULT_CONFIG: Config = { mute: [], memory_paths: [], retain_days: 30, view: 'ledger', pane: false }

/** I.storage root: ${XDG_STATE_HOME:-~/.local/state}/handoff-receipt. A relative XDG_STATE_HOME is ignored. */
export function receiptsRoot(home: string, vars: Record<string, string | undefined> = {}): string {
  const x = vars.XDG_STATE_HOME
  return join(x && x.startsWith('/') ? x : home + '/.local/state', 'handoff-receipt')
}

const strings = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string') ? (v as string[]) : undefined

/** Parse config.json text; each bad field falls back to its default. Never throws. */
export function parseConfig(text: string | undefined): Config {
  let o: Record<string, unknown> = {}
  try {
    const v = JSON.parse(text ?? '')
    if (v && typeof v === 'object' && !Array.isArray(v)) o = v
  } catch { /* defaults */ }
  const d = DEFAULT_CONFIG
  const days = o.retain_days
  return {
    mute: strings(o.mute) ?? [...d.mute],
    memory_paths: strings(o.memory_paths) ?? [...d.memory_paths],
    retain_days: Number.isSafeInteger(days) && (days as number) >= 0 ? (days as number) : d.retain_days,
    view: o.view === 'ledger' || o.view === 'flow' ? o.view : d.view,
    pane: typeof o.pane === 'boolean' ? o.pane : d.pane,
  }
}

/**
 * The user-level config, read once at session start (V28). Only the receipts
 * root is read: no cwd, no project file. A read error gives the defaults.
 */
export async function loadConfig(port: StoragePort, root: string): Promise<Config> {
  let text: string | undefined
  try { text = await port.read(join(root, 'config.json')) } catch { text = undefined }
  return parseConfig(text)
}

