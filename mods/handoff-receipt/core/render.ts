// Plain-text views of receipts for the ledger, flow strip, notices and the
// /receipts command (I.ui). Pure functions over core data: each harness draws
// the strings with its own UI calls. Nothing here reads raw content (V2).
import type { Check } from './checks'
import type { Log, Trace, TraceStep } from './reader'
import type { NotObservable } from './session'

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x
const HEX64 = /[0-9a-f]{64}/g
const CHAIN = /^[0-9a-f]{32}$/

/** A value for one line: a not-observable field reads n/o(reason); 64-hex hashes shrink to 8. */
export function show(v: unknown): string {
  if (isNO(v)) return 'n/o(' + v.not_observable + ')'
  if (typeof v === 'string') return v.replace(HEX64, h => h.slice(0, 8))
  if (v === undefined) return '?'
  return JSON.stringify(v)
}

export type Stats = { receipts: number; warns: number; pins: number }

/** Status line (I.ui ledger): `⧉ receipts N`, then ⚠ and 📌 only when non-zero. */
export function statusText(s: Stats): string {
  const parts = ['⧉ receipts ' + s.receipts]
  if (s.warns > 0) parts.push('⚠ ' + s.warns)
  if (s.pins > 0) parts.push('📌 ' + s.pins)
  return parts.join('  ')
}

/** The one-line notice for a warn shown live (V27 gate applied by the caller). */
export function noticeText(c: Pick<Check, 'name' | 'subject'>): string {
  return '⚠ receipts: ' + c.name + ' · ' + show(c.subject)
}

const SHORT: Record<string, string> = {
  observation: 'obs', 'context assembly': 'ctx', compaction: 'cmp', 'memory write': 'mem', consolidation: 'con',
  action: 'act', rollback: 'rb', delegation: 'dlg', session: 'ses',
}

/** One written receipt as the flow strip and the Live tab see it: ids and names only. */
export type FlowItem = { seq: number; handoff: string; from?: string; to?: string; actor?: string; warns: string[] }

export function flowItem(r: Record<string, unknown>): FlowItem {
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : undefined)
  const checks = Array.isArray(r.checks) ? (r.checks as Record<string, unknown>[]) : []
  return {
    seq: typeof r.seq === 'number' ? r.seq : -1,
    handoff: s('handoff') ?? '?',
    from: s('from'), to: s('to'), actor: s('actor'),
    warns: checks.filter(c => c && c.result === 'warn' && typeof c.name === 'string').map(c => c.name as string),
  }
}

const token = (f: FlowItem) => (SHORT[f.handoff] ?? f.handoff) + (f.warns.length ? '⚠' : '')

/** The flow strip: newest hand-offs left to right, cut from the left to fit width cells. */
export function flowText(items: FlowItem[], width: number): string {
  const head = '⧉ '
  let out = ''
  for (let i = items.length - 1; i >= 0; i--) {
    const next = token(items[i]!) + (out ? ' › ' + out : '')
    if (head.length + next.length + 2 > width && out) return head + '… ' + out
    out = next
  }
  return head + (out || 'no hand-offs yet')
}

/** One line of the Live tab. */
export function flowLine(f: FlowItem): string {
  const route = f.from && f.to ? f.from + ' → ' + f.to : ''
  const who = f.actor ? ' (' + f.actor + ')' : ''
  const warn = f.warns.length ? '  ⚠ ' + f.warns.join(', ') : ''
  return ('#' + f.seq + ' ' + f.handoff + '  ' + route + who + warn).replace(/ {3,}/g, '  ')
}

function stepLine(s: TraceStep, home: string): string {
  const l = s.label ?? {}
  const ref = s.in === s.ref ? s.ref : s.in + ' ⊂ ' + s.ref
  const flags = [s.rewrite ? 'rewrite by ' + show(s.actor) : '', s.rolledBack ? 'rolled back' : '', s.chain !== home ? 'chain ' + s.chain.slice(0, 8) : ''].filter(Boolean)
  const warns = (s.checks as Record<string, unknown>[]).filter(c => c?.result === 'warn').map(c => String(c.name))
  return show(ref) + '  ← #' + s.seq + ' ' + show(s.handoff) + ' (' + show(s.actor) + ')  ' +
    [show(l.origin), show(l.integrity), show(l.conf)].join(' ') +
    (flags.length ? '  [' + flags.join(', ') + ']' : '') + (warns.length ? '  ⚠ ' + warns.join(', ') : '')
}

/**
 * /receipts trace as an indented tree (I.ui): the traced receipt on top, its
 * sources below, ends (origin, not observable, ...) as leaves.
 */
export function traceTree(t: Trace): string[] {
  if (isNO(t.target)) return ['trace: ' + show(t.target)]
  const tg = t.target
  const warns = (tg.checks as Record<string, unknown>[]).filter(c => c?.result === 'warn').map(c => c.name + ' ' + show(c.subject))
  const lines = ['#' + tg.seq + ' ' + show(tg.handoff) + '  ' + show(tg.from) + ' → ' + show(tg.to) + '  (' + show(tg.actor) + ')' + (warns.length ? '  ⚠ ' + warns.join('; ') : '')]
  type Node = { line: string; idx?: number }
  const kids = (p: number): Node[] => [
    ...t.steps.map((s, i) => ({ s, i })).filter(x => x.s.parent === p).map(x => ({ line: stepLine(x.s, tg.chain), idx: x.i })),
    ...t.ends.filter(e => e.parent === p).map(e => ({ line: '◦ ' + e.reason + (e.reason === 'origin' ? '' : ': ' + show(e.ref)) })),
  ]
  const walk = (p: number, pad: string) => {
    const ns = kids(p)
    ns.forEach((n, k) => {
      const last = k === ns.length - 1
      lines.push(pad + (last ? '└─ ' : '├─ ') + n.line)
      if (n.idx !== undefined) walk(n.idx, pad + (last ? '   ' : '│  '))
    })
  }
  walk(-1, '')
  if (lines.length === 1) lines.push('└─ ◦ no in segments')
  return lines
}

/** /receipts log (V31): verdict per chain, repeated warns, notes, muted checks, approvals, children. */
export function logLines(l: Log): string[] {
  const out: string[] = []
  for (const c of l.chains) {
    const v = c.verdict
    const integ = v.integrity.status === 'intact' ? 'intact' : 'tampered (' + v.integrity.reason + ')'
    const gaps = v.gaps.receipts || v.gaps.head ? '  gaps ' + (v.gaps.dropped + v.gaps.head) : ''
    const replayWarn = c.replay.filter(r => r.result === 'warn').length
    out.push('chain ' + c.chain.slice(0, 8) + '  ' + v.receipts + ' receipts  ' + integ + '  ' + v.lifecycle + gaps +
      (v.notes.length ? '  notes: ' + v.notes.join(', ') : '') + (replayWarn ? '  replay ⚠ ' + replayWarn : ''))
  }
  for (const m of l.missing) out.push('chain ' + m.chain.slice(0, 8) + '  ' + m.reason)
  const tally = (t: Log['warns'][number]) => '  ' + t.check + ' · ' + show(t.subject) + (t.count > 1 ? '  ×' + t.count : '') + (t.muted ? '  (muted)' : '')
  if (l.warns.length) out.push('warns:', ...l.warns.map(tally))
  if (l.notes.length) out.push('notes:', ...l.notes.map(tally))
  if (l.muted.length) out.push('muted: ' + l.muted.map(m => m.check + ' ×' + m.count).join(', '))
  for (const a of l.approvals) out.push('approval ' + a.id.slice(0, 8) + '  ' + a.scope + '  uses ' + a.uses + (a.result === 'warn' ? '  ⚠' : ''))
  for (const ch of l.children) out.push('child ' + ch.harness + ' ' + show(ch.session) + (CHAIN.test(ch.chain) ? ' chain ' + ch.chain.slice(0, 8) : ''))
  if (!out.length) out.push('no receipts')
  return out
}

/** /receipts pinned: 1-based index (the unpin argument), then the rule or why it is not shown. */
export function pinLines(pins: { text: string | NotObservable }[]): string[] {
  if (!pins.length) return ['no pinned rules  (add one with a line starting receipt-pin: in a prompt)']
  return pins.map((p, i) => (i + 1) + '. ' + (isNO(p.text) ? '(' + p.text.not_observable + ')' : p.text))
}
