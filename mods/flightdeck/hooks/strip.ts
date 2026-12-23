import { fmtTimer, fmtUsd, limitLabel, plural, prettyModel, shorten, speedStats } from './core'
import { DASH, bar, quotaSlots, sparkline, turnResult } from './stats'
import type { Row, Seg, Tone, TopInput } from './stats'
import { cutCells, textCells } from './width'

// The strip (V3): at most five rows for an inline seat or a short one, from the same facts as the other
// sizes. Pure rows, as the other sections: the Pane draws them and maps each press key to its handler.

export type StripWorker = { name: string; tone: Tone; since: number | null }

export type StripInput = TopInput & {
  model: string
  /** The agent whose transcript the main view shows, if any: the attention row offers main view. */
  viewed: string | null
  todos: { done: number; total: number; active: string | null }
  /** Live workers, newest first. */
  workers: readonly StripWorker[]
  /** Workers not live: done, failed, stale. */
  idle: number
  /** Of those, the stale ones: dismissed from WORKERS, so the strip only counts them. */
  stale: number
  gate: { denied: number; pending: number; approvable: number } | null
  use: { skills: number; servers: number | null }
  /** Whether LOG is shown: `/flightdeck log hide` takes it out of the strip too (V36). */
  isLogShown: boolean
  /** The newest log line, as LOG draws it, or null with none. */
  logLine: string | null
}

const seg = (text: string, tone: Tone = 'text', bold = false): Seg => (bold ? { text, tone, bold } : { text, tone })
const line = (key: string, left: Seg[], right: Seg[] = []): Row => ({ key, kind: 'line', left, right })
const label = (text: string) => seg(text, 'accent', true)
const cells = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
const width = (segs: readonly Seg[]) => segs.reduce((n, s) => n + textCells(s.text), 0)
const rate = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1))

/** The rows the strip draws for a seat of `n` rows: fewer rows drop GATE · USE · LOG, then TODO + WORKERS, then the stats. */
export const STRIP_ORDER = [
  ['strip-status', 'strip-attention'],
  ['strip-status', 'strip-stats', 'strip-attention'],
  ['strip-status', 'strip-stats', 'strip-attention', 'strip-work'],
  ['strip-status', 'strip-stats', 'strip-attention', 'strip-work', 'strip-more'],
] as const

export function stripLines(d: StripInput, width0: number, n: number): Row[] {
  const W = Math.max(1, cells(width0))
  const m = d.main
  const u = d.usage
  // Under 80 columns each row drops its least needed words so the start of every part still shows.
  const wide = W >= 80
  // TURN sits in this row (V23): the clock and edits while working, else the last result. A tight row drops the
  // edits first, then the version, mode, effort and steps, the word TURN, and the model; the clock stays.
  const started = d.turn.startedAt
  const turn: Seg[] = m.isRunning
    ? started > 0
      ? [{ text: fmtTimer(Math.max(0, d.now - started)), tone: 'text', since: started }, { ...seg(` · ${plural(d.turn.edits, 'edit')}`, 'dim'), drop: 90 }]
      : [seg(DASH, 'dim')]
    : d.receipt
      ? turnResult(d.receipt)
      : [seg(DASH, 'dim')]
  const status = line(
    'strip-status',
    [
      ...(m.isRunning ? [seg('● ', 'good'), seg('working')] : [seg('○ idle', 'dim')]),
      seg(' · ', 'dim'),
      { ...label('TURN '), drop: 40 },
      ...turn,
      ...(wide ? [{ ...seg(` · ${plural(m.steps, 'step')}`, 'dim'), drop: 50 }] : []),
      { ...seg(` · ${prettyModel(d.model) || DASH}`), drop: 30 },
      ...(m.effort && W >= 52 ? [{ ...seg(` · ${m.effort}`, 'dim'), drop: 60 }] : []),
      ...(wide && m.mode ? [{ ...seg(` · ${m.mode}`, 'dim'), drop: 70 }] : []),
    ],
    [
      ...(d.masked > 0 ? [seg(wide ? `${d.masked} masked · ` : `${d.masked}× · `, 'dim')] : []),
      ...(wide && m.version ? [{ ...seg(`v${m.version}  `, 'dim'), drop: 80 }] : []),
      d.sessionId === null ? seg(DASH, 'dim') : { text: `${cutCells(d.sessionId, 8)} ⧉`, tone: 'text', press: 'copy-id' },
    ],
  )

  const bw = wide ? 10 : 6
  const speed = speedStats(m.speedHistory)
  const hit = m.cachePct
  const { slots } = quotaSlots(u.limits)
  const quota = slots.filter((l): l is NonNullable<typeof l> => l !== null)
  const gap = wide ? '   ' : ' · '
  const stats = wide ? line(
    'strip-stats',
    [
      label('CTX '),
      ...(u.pct === null ? [seg(DASH, 'dim')] : [...bar(u.pct, bw, u.pct >= 80 ? 'warn' : 'accent'), seg(` ${Math.round(u.pct)}%`)]),
      seg('   '),
      label('SPEED '),
      ...(speed ? [seg(sparkline(m.speedHistory, bw), 'accent'), seg(` ${rate(speed.last)}`), seg(' tok/s', 'dim')] : [seg(DASH, 'dim')]),
      seg('   '),
      label('CACHE '),
      typeof hit === 'number' && Number.isFinite(hit) ? seg(`${Math.round(hit)}%`) : seg(DASH, 'dim'),
    ],
    [
      label('QUOTA '),
      ...(quota.length === 0
        ? [seg(DASH, 'dim')]
        : quota.flatMap((l, i) => [...(i > 0 ? [seg(' · ', 'dim')] : []), seg(`${limitLabel(l.kind)} `, 'dim'), seg(`${Math.round(l.pct)}%`, l.pct >= 80 ? 'warn' : 'text')])),
      ...(u.costUsd !== null ? [seg(` · ${fmtUsd(u.costUsd)}`, 'dim')] : []),
    ],
  ) : line(
    'strip-stats',
    [
      label('CTX '),
      u.pct === null ? seg(DASH, 'dim') : seg(`${Math.round(u.pct)}%`, u.pct >= 80 ? 'warn' : 'text'),
      seg(gap, 'dim'),
      label('SPEED '),
      speed ? seg(rate(speed.last)) : seg(DASH, 'dim'),
      seg(gap, 'dim'),
      label('CACHE '),
      typeof hit === 'number' && Number.isFinite(hit) ? seg(`${Math.round(hit)}%`) : seg(DASH, 'dim'),
    ],
    // One slot below 52 columns; both from there.
    (quota.length === 0 ? [seg(DASH, 'dim')] : quota.slice(0, W < 52 ? 1 : 2).flatMap((l, i) => [...(i > 0 ? [seg(' · ', 'dim')] : []), seg(`${limitLabel(l.kind)} `, 'dim'), seg(`${Math.round(l.pct)}%`, l.pct >= 80 ? 'warn' : 'text')])),
  )

  const a = d.attention
  const attention = line(
    'strip-attention',
    a ? [seg(a.text, a.tone, a.tone !== 'good')] : [],
    d.viewed !== null ? [{ text: 'main view', tone: 'accent', press: 'view-main', hotkey: 'm' }] : a?.review ? [{ text: 'review ▸', tone: 'text', press: 'gate-review' }] : [],
  )

  // WORKERS keeps its right side to half the row: each live worker while it fits, then +N.
  const room = Math.floor(W / 2)
  const head: Seg[] = [label('WORKERS ')]
  const shown: Seg[] = []
  let left = d.workers.length
  for (const w of d.workers) {
    const time = w.since === null ? DASH : fmtTimer(Math.max(0, d.now - w.since))
    const one: Seg[] = [seg(shown.length > 0 ? '  ● ' : '● ', w.tone), seg(`${shorten(w.name, 14)} `), w.since === null ? seg(time, 'dim') : { text: time, tone: 'dim', since: w.since }]
    const more = left - 1 > 0 ? [seg(`  +${left - 1}`, 'dim')] : []
    if (width([...head, ...shown, ...one, ...more]) > room && shown.length > 0) break
    shown.push(...one)
    left -= 1
  }
  const stale: Seg[] = d.stale > 0 ? [seg(`  ${d.stale} stale`, 'amber')] : []
  const workRight: Seg[] =
    d.workers.length === 0
      ? [...head, seg(d.idle - d.stale > 0 ? `${d.idle - d.stale} done` : d.stale > 0 ? '' : DASH, 'dim'), ...stale].filter(s => s.text !== '')
      : [...head, ...shown, ...(left > 0 ? [seg(`  +${left}`, 'dim')] : []), ...stale]
  const t = d.todos
  const work = line(
    'strip-work',
    [label('TODO '), ...(t.total === 0 ? [seg(DASH, 'dim')] : [seg(`${t.done}/${t.total}`, 'dim'), ...(t.active ? [seg(` ▶ ${t.active}`, 'accent')] : [])])],
    workRight,
  )

  const g = d.gate
  const more = line('strip-more', [
    ...(g === null
      ? []
      : [
          label('GATE '),
          seg(g.pending + g.approvable > 0 ? `${[g.pending > 0 ? `${g.pending} pending` : '', g.approvable > 0 ? `${g.approvable} approvable` : ''].filter(Boolean).join(' · ')}` : `${g.denied} denied`, g.pending + g.approvable > 0 ? 'amber' : g.denied > 0 ? 'warn' : 'dim'),
          seg(gap, wide ? 'text' : 'dim'),
        ]),
    label('USE '),
    seg(wide ? `${plural(d.use.skills, 'skill')} · ${d.use.servers === null ? DASH : d.use.servers} mcp` : `${d.use.skills}+${d.use.servers === null ? DASH : d.use.servers}`, 'dim'),
    ...(d.isLogShown ? [seg(gap, wide ? 'text' : 'dim'), label('LOG '), d.logLine === null ? seg(DASH, 'dim') : seg(d.logLine)] : []),
  ])

  const byKey: Record<string, Row> = { 'strip-status': status, 'strip-stats': stats, 'strip-attention': attention, 'strip-work': work, 'strip-more': more }
  const k = Math.min(5, cells(n))
  if (k < 2) return [status].slice(0, k)
  return (STRIP_ORDER[k - 2] ?? STRIP_ORDER[3]).map(key => byKey[key] as Row)
}
