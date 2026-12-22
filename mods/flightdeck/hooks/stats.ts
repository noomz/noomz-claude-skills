import type { Main, Receipt, Turn, Usage } from '../types'
import { cachePctOf, fmtDuration, fmtResetIn, fmtTimer, fmtUsd, kTokens, limitLabel, plural, prettyModel, speedStats } from './core'
import { clipCells, cutCells, padCells, textCells } from './width'

// The top block and the stats as plain rows (I.top, I.stats): one fixed list of keyed rows per size, so
// nothing moves (V1). The Pane draws each row; tests read the rows. No engine calls, no state.

export type StatSize = 'tall' | 'short' | 'narrow'
export type Tone = 'accent' | 'text' | 'dim' | 'faint' | 'good' | 'amber' | 'warn' | 'agent'
/**
 * A run of text. `press` makes it a Button with that key (and `hotkey`); `since` a clock that ticks from that time.
 * `drop` ranks a run that may go when its row does not fit: runs of the highest rank go first, all together (V30).
 * `fill` marks the one free-text run a row may shorten once nothing more can drop.
 */
export type Seg = { text: string; tone: Tone; bold?: boolean; press?: string; hotkey?: string; since?: number; drop?: number; fill?: true }
/** Left runs truncate; right runs keep their width. */
export type Line = { left: Seg[]; right: Seg[] }
export type Row =
  | ({ key: string; kind: 'line' } & Line)
  | { key: string; kind: 'pair'; cells: [Line, Line] }
  | { key: string; kind: 'blank' }
  | { key: string; kind: 'rule' }
  /** Text that wraps whole over `rows` terminal rows; nothing of it is cut. */
  | { key: string; kind: 'wrap'; text: string; tone: Tone; rows: number }

export type Attention = { text: string; tone: 'amber' | 'warn' | 'good'; review: boolean }

export type TopInput = {
  main: Main
  usage: Usage
  turn: Turn
  receipt: Receipt | null
  masked: number
  now: number
  /** The masked current session id, or null when unknown or ended. */
  sessionId: string | null
  /** What waits: a copy outcome for a moment, else the gate's notice; null leaves the row empty. */
  attention: Attention | null
}

export const DASH = '—'
/** Narrow: the shared label column (V5). */
export const LABEL_COLUMNS = 9
/** Narrow: the value column right of the bars. */
export const VALUE_COLUMNS = 14
/** Tall and short: the gap between the two stat columns. */
export const GAP = 2

const seg = (text: string, tone: Tone = 'text', bold = false): Seg => (bold ? { text, tone, bold } : { text, tone })
const line = (key: string, left: Seg[], right: Seg[] = []): Row => ({ key, kind: 'line', left, right })
const blank = (key: string): Row => ({ key, kind: 'blank' })
const label = (text: string) => seg(text, 'accent', true)
const dash = (tone: Tone = 'dim') => seg(DASH, tone)
const cells = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
const pctOf = (n: number) => Math.max(0, Math.min(100, n))
const loudAt = (pct: number) => (pct >= 80 ? 'warn' : 'accent')

/** Width of the bar column in narrow: every bar the same (V5). */
export const narrowBarWidth = (width: number) => Math.max(4, cells(width) - LABEL_COLUMNS - VALUE_COLUMNS - 1)
/** Width of one stat column in tall and short. */
export const columnWidth = (width: number) => Math.max(1, Math.floor((cells(width) - GAP) / 2))

/** A bar of `width` cells, filled to `pct`. */
export function bar(pct: number, width: number, tone: Tone, on = '█', off = '░'): Seg[] {
  const w = cells(width)
  const full = Math.round((pctOf(pct) / 100) * w)
  return [seg(on.repeat(full), tone), seg(off.repeat(w - full), 'faint')].filter(s => s.text !== '')
}

const TICKS = '▁▂▃▄▅▆▇█'
/** The last `width` rates as ticks scaled to the peak shown; empty history is empty. */
export function sparkline(history: readonly number[], width: number): string {
  const shown = history.slice(-cells(width))
  const peak = Math.max(0, ...shown)
  return shown.map(v => TICKS[peak > 0 ? Math.round((Math.max(0, v) / peak) * (TICKS.length - 1)) : 0]).join('')
}

const rate = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1))

/** The two QUOTA slots (V9): 5h first, then 7d, then the rest by kind; past two counts as more. */
export function quotaSlots(limits: Usage['limits']) {
  const rank = (kind: string) => (/five|5h/i.test(kind) ? 0 : /seven|7d|week/i.test(kind) ? 1 : 2)
  const sorted = [...limits].sort((a, b) => rank(a.kind) - rank(b.kind) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0))
  return { slots: [sorted[0] ?? null, sorted[1] ?? null] as const, more: Math.max(0, sorted.length - 2) }
}

const turnNow = (t: Turn, running: boolean): Seg[] =>
  running && t.startedAt > 0
    ? [seg('◐ ', 'accent'), { text: '', tone: 'text', bold: true, since: t.startedAt }]
    : running
      ? [seg('◐ ', 'accent'), dash()]
      : [dash()]

/** How a finished turn ended, and how long it took. */
export const turnResult = (r: Receipt): Seg[] => [seg(r.reason === 'answer' ? '✓ ' : '✗ ', r.reason === 'answer' ? 'good' : 'warn'), seg(fmtDuration(r.durationMs), 'dim')]

/** The last finished turn; a row too tight drops the agents, then the cost, the edits and the errors (V23, V30). */
const lastTurn = (r: Receipt | null): Seg[] =>
  r
    ? [
        seg('last ', 'dim'),
        ...turnResult(r),
        { ...seg(` · ${plural(r.agents, 'agent')}`, 'dim'), drop: 40 },
        { ...seg(` · ${plural(r.edits, 'edit')}`, 'dim'), drop: 20 },
        { ...seg(` · ${plural(r.errors, 'error')}`, 'dim'), drop: 10 },
      ]
    : [seg('last ', 'dim'), dash()]
const lastCost = (r: Receipt | null): Seg[] => (r?.costDelta != null ? [{ ...seg(`+${fmtUsd(r.costDelta)}`, 'dim'), drop: 30 }] : [])

/** The status, session, model and attention rows, then the stats, then the rule. */
export function topRows(size: StatSize, width: number, d: TopInput): Row[] {
  const W = Math.max(1, cells(width))
  const narrow = size === 'narrow'
  const m = d.main
  const u = d.usage

  const status = line(
    'top-status',
    m.isRunning ? [seg('● ', 'good'), seg('working'), seg(` · ${plural(m.steps, 'step')}`, 'dim')] : [seg('○ idle', 'dim'), seg(` · ${plural(m.steps, 'step')}`, 'dim')],
    [
      ...(d.masked > 0 ? [seg(`${d.masked} masked`, 'dim')] : []),
      ...(narrow ? [seg(d.masked > 0 ? ' · ' : '', 'dim'), u.costUsd !== null ? seg(fmtUsd(u.costUsd), 'dim') : dash()] : []),
    ].filter(s => s.text !== ''),
  )

  const idRoom = W - 'Session'.length - 3
  const shownId = d.sessionId === null ? null : textCells(d.sessionId) <= idRoom ? d.sessionId : cutCells(d.sessionId, 8)
  const session = line('top-session', [label('Session')], shownId === null ? [dash()] : [{ text: `${shownId} ⧉`, tone: 'text', press: 'copy-id' }])

  const version = m.version ? (narrow ? `v${m.version}` : `Claude Code ${m.version}`) : null
  const model = line(
    'top-model',
    [seg(prettyModel(m.model)), { ...seg(`${m.effort ? ` · ${m.effort}` : ''}${m.mode ? ` · last: ${m.mode}` : ''}`, 'dim'), fill: true as const }].filter(s => s.text !== ''),
    [version ? seg(version, 'dim') : dash()],
  )

  const a = d.attention
  // The gate's notice is parts joined by " · "; where the row cannot hold them all, the last parts go whole (V30).
  const reviewWidth = a?.review ? 'review ▸'.length + 1 : 0
  const parts = a ? a.text.split(' · ') : []
  while (parts.length > 1 && textCells(parts.join(' · ')) + reviewWidth > W) parts.pop()
  const attention = line(
    'top-attention',
    a ? [seg(parts.join(' · '), a.tone, a.tone !== 'good')] : [],
    a?.review ? [{ text: 'review ▸', tone: 'text', press: 'gate-review' }] : [],
  )

  const ctxValue: Seg[] =
    u.pct === null
      ? [dash()]
      : [
          seg(`${Math.round(u.pct)}%`, 'text', true),
          // Narrow (V30): the token counts go first, then the compaction count; the percent stays.
          ...(u.tokens !== null ? [{ ...seg(` ${narrow ? '' : ' '}${kTokens(u.tokens)}/${kTokens(u.window)}`, 'dim'), drop: 20 }] : []),
          ...(u.compactions > 0 ? [{ ...seg(` ⟲${u.compactions}`, 'amber'), drop: 10 }] : []),
        ]
  const ctxTone = loudAt(u.pct ?? 0)
  const speed = speedStats(m.speedHistory)
  const cache = m.cache
  // The stored percent, which is null where the request said nothing about reuse.
  const hitPct = cachePctOf(m.cachePct)
  const { slots, more } = quotaSlots(u.limits)
  const cost = u.costUsd !== null ? seg(fmtUsd(u.costUsd), 'dim') : dash()

  if (narrow) {
    const bw = narrowBarWidth(W)
    const lab = (text: string, bold = true): Seg => ({ text: padCells(cutCells(text, LABEL_COLUMNS), LABEL_COLUMNS), tone: bold ? 'accent' : 'text', ...(bold ? { bold } : {}) })
    const blankBar = (): Seg[] => [seg('·'.repeat(bw), 'faint')]
    const quotaRow = (i: 0 | 1): Row => {
      const l = slots[i]
      const name = l ? cutCells(limitLabel(l.kind), 3) : ''
      const head = i === 0 ? lab(`QUOTA ${name}`) : { ...lab(`      ${name}`, false), tone: 'dim' as Tone }
      if (!l) return line(`stat-quota-${i}`, [head, ...blankBar()], [dash()])
      const reset = fmtResetIn(l.resetsAt, d.now)
      return line(
        `stat-quota-${i}`,
        [head, ...bar(l.pct, bw, loudAt(l.pct))],
        [seg(`${Math.round(l.pct)}%`, 'text', true), ...(reset ? [seg(` ${reset}`, 'dim')] : []), ...(i === 1 && more > 0 ? [seg(` +${more}`, 'dim')] : [])],
      )
    }
    const spark = speed ? sparkline(m.speedHistory, bw) : ''
    const turnRow = m.isRunning
      ? line('stat-turn', [lab('TURN'), ...turnNow(d.turn, true)], [seg(`${plural(d.turn.edits, 'edit')} · ${d.turn.errors} err`, 'dim')])
      : line('stat-turn', [lab('TURN'), ...lastTurn(d.receipt).slice(1)], lastCost(d.receipt))
    return [
      status,
      session,
      model,
      attention,
      blank('blank-top'),
      line('stat-context', [lab('CONTEXT'), ...(u.pct === null ? blankBar() : bar(u.pct, bw, ctxTone))], ctxValue),
      line('stat-speed', [lab('SPEED'), ...(spark ? [seg(spark.padEnd(bw), 'accent')] : blankBar())], speed ? [seg(rate(speed.last), 'text', true), seg(' tok/s', 'dim')] : [dash()]),
      line('stat-cache', [lab('CACHE'), ...(hitPct === null ? blankBar() : bar(hitPct, bw, 'accent'))], hitPct === null ? [dash()] : [seg(`${Math.round(hitPct)}%`, 'text', true), seg(' hit', 'dim')]),
      quotaRow(0),
      quotaRow(1),
      turnRow,
      { key: 'rule', kind: 'rule' },
    ]
  }

  const cw = columnWidth(W)
  const quotaCell = (i: 0 | 1): [Line, Line, Line] => {
    const l = slots[i]
    const name = l ? limitLabel(l.kind) : ''
    const head: Seg[] = i === 0 ? [label('QUOTA'), ...(name ? [seg(` ${name}`)] : [])] : name ? [seg(name)] : []
    const tail: Seg[] = i === 1 ? [cost] : []
    if (!l) return [{ left: head, right: [dash()] }, { left: [seg('·'.repeat(cw), 'faint')], right: [] }, { left: [], right: tail }]
    const reset = fmtResetIn(l.resetsAt, d.now)
    return [
      { left: head, right: [seg(`${Math.round(l.pct)}%`, 'text', true), ...(i === 1 && more > 0 ? [seg(` +${more}`, 'dim')] : [])] },
      { left: bar(l.pct, cw, loudAt(l.pct)), right: [] },
      { left: reset ? [seg(`resets in ${reset}`, 'dim')] : [dash()], right: tail },
    ]
  }
  const [q0, q1] = [quotaCell(0), quotaCell(1)]
  const pair = (key: string, a: Line, b: Line): Row => ({ key, kind: 'pair', cells: [a, b] })

  return [
    status,
    session,
    model,
    attention,
    blank('blank-top'),
    line('stat-context', [label('CONTEXT')], ctxValue),
    line('stat-context-bar', u.pct === null ? [seg('·'.repeat(W), 'faint')] : bar(u.pct, W, ctxTone)),
    blank('blank-context'),
    pair('stat-speed-cache', { left: [label('SPEED')], right: [] }, { left: [label('CACHE')], right: [] }),
    pair(
      'stat-speed-cache-value',
      { left: speed ? [seg(rate(speed.last), 'text', true), seg(' tok/s', 'dim')] : [dash()], right: [] },
      { left: hitPct === null ? [dash()] : [seg(`${Math.round(hitPct)}%`, 'text', true), seg(' hit', 'dim')], right: [] },
    ),
    pair(
      'stat-speed-cache-bar',
      { left: speed ? [seg(sparkline(m.speedHistory, cw), 'accent')] : [seg('·'.repeat(cw), 'faint')], right: [] },
      { left: hitPct === null ? [seg('·'.repeat(cw), 'faint')] : bar(hitPct, cw, 'accent', '━', '━'), right: [] },
    ),
    pair(
      'stat-speed-cache-detail',
      { left: speed ? [seg(`avg ${rate(speed.avg)}`, 'dim')] : [dash()], right: speed ? [seg(`peak ${rate(speed.peak)}`, 'dim')] : [] },
      { left: cache ? [seg(`read ${kTokens(cache.read)}`, 'dim')] : [dash()], right: cache ? [seg(`new ${kTokens(cache.fresh)}`, 'dim')] : [] },
    ),
    blank('blank-speed'),
    pair('stat-quota', q0[0], q1[0]),
    pair('stat-quota-bar', q0[1], q1[1]),
    pair('stat-quota-detail', q0[2], q1[2]),
    blank('blank-quota'),
    line(
      'stat-turn',
      [label('TURN'), seg(' '), ...turnNow(d.turn, m.isRunning)],
      m.isRunning ? [seg(`${plural(d.turn.edits, 'edit')} · ${plural(d.turn.errors, 'error')}`, 'dim')] : [],
    ),
    line('stat-turn-last', lastTurn(d.receipt), lastCost(d.receipt)),
    blank('blank-turn'),
    { key: 'rule', kind: 'rule' },
  ]
}

/** The cells a run takes: a Button with a hotkey draws `k: label`; a clock with no text yet about five. */
export const segWidth = (s: Seg) =>
  (s.since !== undefined && s.text === '' ? 5 : textCells(s.text)) + (s.press !== undefined && s.hotkey ? textCells(s.hotkey) + 2 : 0)
/** The cells a line takes: its left runs, then a one-cell margin and its right runs. */
export const lineWidth = (left: readonly Seg[], right: readonly Seg[]) =>
  left.reduce((n, s) => n + segWidth(s), 0) + (right.length > 0 ? 1 + right.reduce((n, s) => n + segWidth(s), 0) : 0)

/**
 * A line fitted to `width` (V30): while it does not fit, the runs of the highest `drop` rank go, whole; then the
 * `fill` run is shortened with an ellipsis. Nothing else is cut here, so a Button, a label or a count stays whole.
 */
export function fitLine(left: readonly Seg[], right: readonly Seg[], width: number): Line {
  const W = cells(width)
  let l = [...left]
  let r = [...right]
  const ranks = [...new Set([...l, ...r].map(s => s.drop).filter((n): n is number => n !== undefined))].sort((a, b) => b - a)
  for (const rank of ranks) {
    if (lineWidth(l, r) <= W) break
    l = l.filter(s => s.drop !== rank)
    r = r.filter(s => s.drop !== rank)
  }
  const over = lineWidth(l, r) - W
  const side = l.some(s => s.fill) ? l : r
  const i = side.findIndex(s => s.fill)
  if (over > 0 && i >= 0) {
    const s = side[i]!
    side[i] = { ...s, text: clipCells(s.text, Math.max(1, textCells(s.text) - over)) }
  }
  return { left: l, right: r }
}

/** The terminal rows a list of rows takes: one each, a wrapped one its own count. */
export const rowsHeight = (rows: readonly Row[]) => rows.reduce((n, r) => n + (r.kind === 'wrap' ? r.rows : 1), 0)

/** The keys of every row, in order: what V1 holds still. */
export const rowKeys = (rows: readonly Row[]) => rows.map(r => r.key)
