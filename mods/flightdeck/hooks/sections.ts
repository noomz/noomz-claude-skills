import type { AgentCard, Check, Gate, LogLine, Todo, Use } from '../types'
import { fmtClock, gateSummary, plural, shorten } from './core'
import type { Panel } from './core'
import type { DenialRow } from './grants'
import { DASH, rowsHeight } from './stats'
import type { Row, Seg, Tone } from './stats'

// The sections under the stats as plain rows (I.sections), each Row one terminal row, so a section's
// height is its row count and pickSize can ask whether every section fits open (V3, V4). No engine
// calls, no state: the Pane draws the rows and maps each `press` key to its handler.

const seg = (text: string, tone: Tone = 'text', bold = false): Seg => (bold ? { text, tone, bold } : { text, tone })
const line = (key: string, left: Seg[], right: Seg[] = []): Row => ({ key, kind: 'line', left, right })
const label = (text: string) => seg(text, 'accent', true)
const press = (key: string, text: string, tone: Tone = 'text', hotkey?: string, bold = false): Seg => ({
  text,
  tone,
  press: key,
  ...(hotkey ? { hotkey } : {}),
  ...(bold ? { bold } : {}),
})
const cells = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
/** A section's own label in `tall`; under a tab the tab names it. */
const head = (title: string, labelled: boolean, rest: Seg[]) => (labelled ? [label(title), ...rest] : rest.map((s, i) => (i === 0 ? { ...s, text: s.text.trimStart() } : s)))

// ---------------------------------------------------------------- TODO

/** Todos drawn at most; the rest fold into one "+N more" row, finished ones first. */
export const TODO_SHOWN = 8

export function todoRows(todos: readonly Todo[], width: number, labelled: boolean, maxRows = Number.POSITIVE_INFINITY): Row[] {
  const W = Math.max(1, cells(width))
  const done = todos.filter(t => t.isDone).length
  const header = line('todo-head', head('TODO', labelled, [seg(todos.length === 0 ? '  none yet' : `  ${done} of ${todos.length} done`, 'dim')]), [press('todo-add', 'add', 'accent')])
  if (todos.length === 0) return [header, line('todo-empty', [seg('  add one with /flightdeck todo <text>, or let the model keep them', 'faint')])].slice(0, Math.max(1, maxRows))
  // Under a tab the room bounds the list too: the header, the todos, one "+N more" row.
  const fits = todos.length <= Math.min(TODO_SHOWN, maxRows - 1)
  const cap = fits ? todos.length : Math.max(0, Math.min(TODO_SHOWN, maxRows - 2))
  // Open and active todos are kept before finished ones; the shown ones stay in list order.
  const keep = new Set([...todos.filter(t => !t.isDone), ...todos.filter(t => t.isDone).reverse()].slice(0, cap).map(t => t.id))
  const shown = todos.filter(t => keep.has(t.id))
  const room = Math.max(4, W - 10)
  const rows = shown.map(t =>
    line(
      `todo-${t.id}`,
      [seg('  '), press(`todo-${t.id}`, `${t.isDone ? '✓' : t.isActive ? '▶' : '○'} ${shorten(t.text, room)}`, t.isDone ? 'dim' : t.isActive ? 'accent' : 'text')],
      t.isActive ? [seg('now', 'accent')] : [],
    ),
  )
  const more = todos.length - shown.length
  return [header, ...rows, ...(more > 0 ? [line('todo-more', [seg(`  +${more} more`, 'faint')])] : [])]
}

// ---------------------------------------------------------------- GATE

export type GateInput = {
  gate: Gate
  rows: readonly DenialRow[]
  /** The view's open list: a bucket's recent checks, or the refusals (null or 'denied'). */
  open: 'file' | 'shell' | 'other' | 'denied' | null
  armed: string | null
  intervention: boolean
  liveGrants: number
  /** Who clears a call that needs no rule: 'classifier' in auto mode, else 'you'. */
  decider: string
  gateLabel: string
  /** The full subject line memory holds for a refusal, or null once it is forgotten. */
  lineOf: (id: string) => string | null
  /** A subagent's shown name, or null for the main loop. */
  agentOf: (agentId: string) => string | null
}

const REFUSER: Record<string, string> = { person: 'you', dontAsk: 'dontAsk', hook: 'hook' }
const causeOf = (d: DenialRow['check']) =>
  d.by === 'refused' ? (d.refuser ? `refused · ${REFUSER[d.refuser] ?? d.refuser}` : 'refused') : d.by === 'policy' ? d.by : `${d.by} ${d.cause}`
const statusOf = (r: DenialRow) =>
  r.status === 'expired' ? 'expired' : r.status === 'blocked' ? 'not approvable' : r.status === 'approvable' || !r.grant ? '' : `${r.status} · ${r.grant.uses === 0 ? 'not used yet' : `used ${r.grant.uses}×`}`
const verdictTone = (c: Check): Tone => (c.verdict === 'rule' ? 'good' : c.verdict === 'cleared' ? 'dim' : c.verdict === 'granted' ? 'accent' : c.verdict === 'ask' ? 'amber' : 'warn')

/** The rows a terminal takes to word-wrap `text` at `width`, a word longer than a row split hard. */
export const wrapRows = (text: string, width: number): number => {
  const w = Math.max(1, cells(width))
  let rows = 1
  let used = 0
  for (const word of text.split(' ')) {
    const n = [...word].length
    const need = used === 0 ? n : used + 1 + n
    if (need <= w) {
      used = need
      continue
    }
    if (used > 0) rows += 1
    rows += Math.max(0, Math.ceil(n / w) - 1)
    used = n % w === 0 && n > 0 ? w : n % w
  }
  return rows
}

/**
 * GATE (V10): the bucket counts, then the refusals, each on its own row with its verdict and, where allowed,
 * approve and retry on that row. Under every refusal that can be approved, its full subject line drawn uncut;
 * approve is drawn only there, so nothing is approved that is not shown whole.
 */
export function gateRows(d: GateInput, width: number, labelled: boolean, maxRows = Number.POSITIVE_INFINITY): Row[] {
  const W = Math.max(1, cells(width))
  const s = gateSummary(d.gate)
  const open = d.open ?? 'denied'
  const buckets: Seg[] = (['file', 'shell', 'other'] as const).flatMap((b, i) => {
    const t = d.gate.totals[b]
    const n = t.rule + t.granted + t.ask + t.cleared + t.deny
    return [...(i > 0 ? [seg(' · ', 'dim')] : [seg(' ')]), press(`gate-${b}`, `${b} ${n}${open === b ? ' ▾' : ''}`, n === 0 ? 'dim' : 'text', b[0])]
  })
  const header = line('gate-head', head(d.gateLabel, labelled, buckets), [press('gate-denied', `${s.deny} denied${open === 'denied' ? ' ▾' : ''}`, s.deny > 0 ? 'warn' : 'dim', 'd')])
  const out: Row[] = [header]

  if (open !== 'denied') {
    const recent = d.gate.recent.filter(c => c.bucket === open).slice(-Math.max(1, Math.min(5, maxRows - 1)))
    if (recent.length === 0) out.push(line('gate-none', [seg('  no checks yet', 'faint')]))
    for (const c of recent) {
      const verdict = c.verdict === 'rule' ? 'allowed' : c.verdict === 'cleared' ? d.decider : c.verdict === 'granted' ? 'approved' : c.verdict === 'ask' ? 'pending' : 'denied'
      out.push(line(`gate-check-${c.id}`, [seg(c.verdict === 'deny' ? '✗ ' : '■ ', verdictTone(c)), seg(`${verdict.padEnd(10)} `, 'dim'), seg(c.detail, c.agentId !== null ? 'dim' : 'text')]))
    }
    return out
  }

  const armed = d.rows.find(r => r.status === 'approvable' && r.check.id === d.armed)
  const approveKey = armed ?? d.rows.find(r => r.status === 'approvable' && d.lineOf(r.check.id) !== null)
  // The full subject goes under each row a press acts on; with none, under the newest retried one.
  const pressable = d.rows.filter(r => r.status === 'approvable' || r.status === 'approved')
  const lined = new Set(pressable.length > 0 ? pressable : d.rows.filter(r => r.status === 'retried').slice(0, 1))
  // A Button a press finds by key: drawn once, on the first row of a call id that may show it.
  const okShown = new Set<string>()
  const reShown = new Set<string>()
  const newestRetryable = d.rows.find(r => r.status === 'approved')
  if (d.rows.length === 0) out.push(line('gate-none', [seg('  no refusals yet', 'faint')]))
  // Each refusal is one block: its row and, where drawn, its whole subject. Blocks drop whole, never a cut subject.
  const blocks: Row[][] = []
  d.rows.forEach((r, n) => {
    const block: Row[] = []
    blocks.push(block)
    const id = r.check.id
    const agent = r.check.agentId === null ? null : (d.agentOf(r.check.agentId) ?? 'agent')
    const status = statusOf(r)
    const full = lined.has(r) ? d.lineOf(id) : null
    const canApprove = d.intervention && r.status === 'approvable' && full !== null && !okShown.has(id)
    const canRetry = d.intervention && r.status === 'approved' && !reShown.has(id)
    if (canApprove) okShown.add(id)
    if (canRetry) reShown.add(id)
    block.push(
      line(
        `gate-row-${n}-${id}`,
        [seg('✗ ', 'warn'), seg(`${shorten(causeOf(r.check), 18)} `, 'dim'), seg(`${r.check.detail}${agent ? ` · ${shorten(agent, 12)}` : ''}`, agent ? 'dim' : 'text')],
        [
          ...(status ? [seg(status, r.status === 'expired' ? 'faint' : 'accent')] : []),
          ...(canApprove ? [...(status ? [seg(' ')] : []), press(`ok-${id}`, r === armed ? 'confirm' : 'approve', 'accent', r === approveKey ? 'a' : undefined, true)] : []),
          ...(canRetry ? [seg(' '), press(`re-${id}`, 'retry', 'accent', r === newestRetryable ? 'r' : undefined, true)] : []),
        ],
      ),
    )
    if (full !== null) block.push({ key: `gate-line-${n}-${id}`, kind: 'wrap', text: `  ${full}`, tone: 'accent', rows: wrapRows(`  ${full}`, W) })
  })
  const notes = [d.liveGrants > 0 ? `${d.liveGrants} approved this session${W >= 56 ? ' · only the exact call' : ''}` : '', d.intervention ? '' : 'intervention off'].filter(Boolean)
  const foot = notes.length > 0 ? [line('gate-foot', [seg(notes.join(' · '), 'dim')], d.liveGrants > 0 ? [press('gate-forget', 'forget all', 'accent', 'x')] : [])] : []
  const all = [...out, ...blocks.flat(), ...foot]
  if (rowsHeight(all) <= maxRows) return all
  const kept: Row[] = [...out]
  let shown = 0
  for (const block of blocks) {
    if (rowsHeight(kept) + rowsHeight(block) + 1 > maxRows) break
    kept.push(...block)
    shown += 1
  }
  return [...kept, line('gate-more', [seg(`  +${blocks.length - shown} more`, 'faint')])]
}

// ---------------------------------------------------------------- USE

const MARK: Record<string, [string, Tone]> = {
  connected: ['●', 'good'],
  pending: ['○', 'dim'],
  disabled: ['○', 'faint'],
  failed: ['!', 'warn'],
  'needs-auth': ['!', 'warn'],
}

/** USE (V13): skills by name and count, then MCP servers with their state and call counts. Four fixed rows. */
export function useRows(use: Use): Row[] {
  const skills = [...use.skills].sort((a, b) => b.count - a.count)
  const skillRow = skills.length === 0 ? [seg(`  ${DASH}`, 'dim')] : [seg(`  ${skills.map(x => `${x.name} ×${x.count}`).join(' · ')}`)]
  const servers = use.servers
  const count = (name: string) => use.mcp.find(x => x.server === name)?.count ?? 0
  const connected = servers?.filter(x => x.state === 'connected').length ?? 0
  const signIn = servers?.filter(x => x.state === 'needs-auth').length ?? 0
  const failed = servers?.filter(x => x.state === 'failed').length ?? 0
  const listed = new Set((servers ?? []).map(x => String(x.name)))
  const entries: Seg[] = [
    ...(servers ?? []).flatMap(x => {
      const [mark, tone] = MARK[x.state] ?? ['○', 'dim']
      const n = count(x.name)
      return [seg(`  ${mark} `, tone), seg(`${x.name}${n > 0 ? ` ${n}` : ''}`, x.state === 'connected' ? 'text' : tone)]
    }),
    ...use.mcp.filter(x => !listed.has(String(x.server))).flatMap(x => [seg('  · ', 'dim'), seg(`${x.server} ${x.count}`)]),
  ]
  const trouble = [signIn > 0 ? `${signIn} needs sign-in` : '', failed > 0 ? `${failed} failed` : ''].filter(Boolean).join(' · ')
  return [
    line('use-skills', [label('SKILLS'), seg(`  ${skills.length === 0 ? 'none used yet' : `${plural(skills.length, 'skill')} used`}`, 'dim')]),
    line('use-skills-list', skillRow),
    line('use-mcp', [label('MCP'), seg(servers === null ? '' : `  ${connected} connected`, 'dim')].filter(x => x.text !== ''), servers === null ? [seg(DASH, 'dim')] : trouble ? [seg(trouble, 'warn')] : []),
    line('use-mcp-list', entries.length === 0 ? [seg(`  ${DASH}`, 'dim')] : entries),
  ]
}

// ---------------------------------------------------------------- LOG

/** Log lines drawn open in `tall`: fixed, so the section's height is known. */
export const LOG_ROWS = 6
const whoTone = (l: LogLine): Tone => (l.kind === 'error' ? 'warn' : l.who === 'main' ? 'accent' : l.who === 'gate' ? 'good' : l.who === 'you' ? 'text' : 'agent')

/** LOG: newest last, `n` lines, only the viewed agent's lines while one is viewed. Always `n + 1` rows. */
export function logRowsOf(lines: readonly LogLine[], n: number, labelled: boolean, viewed: string | null): Row[] {
  const all = viewed ? lines.filter(l => l.agentId === viewed) : lines
  const shown = all.slice(-Math.max(1, cells(n)))
  const header = line('log-head', head('LOG', labelled, [seg(`  newest last · ${shown.length} of ${all.length}`, 'dim')]), viewed ? [seg('this agent', 'agent')] : [])
  const rows = shown.map((l, i) => line(`log-${i}`, [seg(`${fmtClock(l.at).slice(0, 5)} `, 'faint'), seg(`${shorten(l.who, 8).padEnd(9)}`, whoTone(l), true), seg(l.text, l.kind === 'error' ? 'warn' : 'text')]))
  const pad = Array.from({ length: Math.max(1, cells(n)) - shown.length }, (_, i) => line(`log-pad-${i}`, i === 0 && shown.length === 0 ? [seg('  nothing yet', 'faint')] : []))
  return [header, ...rows, ...pad]
}

// ---------------------------------------------------------------- tabs (V4)

export const TAB_LABEL: Record<Panel, string> = { todo: 'TODO', gate: 'GATE', agents: 'WORKERS', use: 'USE', log: 'LOG' }
const TAB_SHORT: Record<Panel, string> = { todo: 'TODO', gate: 'GATE', agents: 'WORK', use: 'USE', log: 'LOG' }
/** Tab hotkeys, apart from every other Button's in the same draw (a r x f s o d h m and the digits). */
export const TAB_HOTKEY: Record<Panel, string> = { todo: 't', gate: 'g', agents: 'w', use: 'u', log: 'l' }

export type TabInput = {
  shown: readonly Panel[]
  tab: unknown
  tabAt: unknown
  /** When the newest approvable refusal or pending ask was seen; null when none waits. */
  gateAt: number | null
  /** When the newest live worker started; null when none is live. */
  workersAt: number | null
}

/**
 * The tab drawn in `short` and `narrow` (V4): GATE when something to approve or answer is newer than the
 * last tab press, else WORKERS when a live worker started after it, else the pick; with no pick, the first.
 */
export function pickTab(d: TabInput): Panel | null {
  const pick = typeof d.tab === 'string' && (d.shown as readonly string[]).includes(d.tab) ? (d.tab as Panel) : null
  const at = pick !== null && typeof d.tabAt === 'number' && Number.isFinite(d.tabAt) ? d.tabAt : Number.NEGATIVE_INFINITY
  if (d.gateAt !== null && d.shown.includes('gate') && d.gateAt > at) return 'gate'
  if (d.workersAt !== null && d.shown.includes('agents') && d.workersAt > at) return 'agents'
  return pick ?? d.shown[0] ?? null
}

/** When the newest check that waits on the person was recorded: a pending ask, or a refusal that can be approved. */
export const gateTrigger = (g: Gate, rows: readonly DenialRow[], intervention: boolean): number | null => {
  const times = [...g.recent.filter(c => c.verdict === 'ask').map(c => c.at), ...(intervention ? rows.filter(r => r.status === 'approvable').map(r => r.check.at) : [])]
  return times.length > 0 ? Math.max(...times) : null
}

/** When the newest live worker started, native, external or managed; null when none is live. */
export const workersTrigger = (
  cards: readonly AgentCard[],
  external: readonly { status: string; startedAt: number }[],
  managed: readonly { startedAt: number; endedAt: number | null }[],
): number | null => {
  const times = [
    ...cards.filter(c => c.status === 'running').map(c => c.spawnedAt),
    ...external.filter(c => c.status === 'running').map(c => c.startedAt),
    ...managed.filter(c => c.endedAt === null).map(c => c.startedAt),
  ]
  return times.length > 0 ? Math.max(...times) : null
}

/** One row of tabs with counts; the drawn one bold in the accent. */
export function tabRow(shown: readonly Panel[], drawn: Panel | null, counts: Partial<Record<Panel, number>>, narrow: boolean): Row {
  const left = shown.flatMap((p, i) => {
    const n = counts[p] ?? 0
    const text = `${(narrow ? TAB_SHORT : TAB_LABEL)[p]}${n > 0 ? ` ${n}` : ''}`
    return [...(i > 0 ? [seg(narrow ? ' ' : '  ')] : []), press(`tab-${p}`, text, p === drawn ? 'accent' : 'dim', TAB_HOTKEY[p], p === drawn)]
  })
  return line('tabs', left)
}
