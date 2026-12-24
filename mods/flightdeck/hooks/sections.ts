import type { AgentCard, Check, ExternalCard, Gate, LogLine, Loop, Todo, Use } from '../types'
import { cardTitle, fmtClock, fmtTimer, gateSummary, isLiveExternal, isLoopActive, kTokens, laneSpans, plural, prettyModel, shorten, waitsOnPerson, workerTree } from './core'
import { managedLabel } from './managed'
import type { ManagedActivity } from './managed'
import type { Panel } from './core'
import { refusedAtOf } from './grants'
import type { DenialRow } from './grants'
import { NARROW_BELOW_COLUMNS } from './layout'
import { DASH, lineWidth, rowsHeight } from './stats'
import type { Row, Seg, Tone } from './stats'
import { clipCells, padCells, textCells, wrapRows } from './width'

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

/** `canEdit` draws the add and tick Buttons; without it the list is read-only for the person (V15). */
export function todoRows(todos: readonly Todo[], width: number, labelled: boolean, maxRows = Number.POSITIVE_INFINITY, canEdit = false): Row[] {
  const W = Math.max(1, cells(width))
  const done = todos.filter(t => t.isDone).length
  const header = line('todo-head', head('TODO', labelled, [seg(todos.length === 0 ? '  none yet' : `  ${done} of ${todos.length} done`, 'dim')]), canEdit ? [press('todo-add', 'add', 'accent')] : [])
  if (todos.length === 0) return [header, line('todo-empty', [seg(canEdit ? '  add one with /flightdeck todo <text>, or let the model keep them' : '  the model keeps them here', 'faint')])].slice(0, Math.max(1, maxRows))
  // Under a tab the room bounds the list too: the header, the todos, one "+N more" row.
  const fits = todos.length <= Math.min(TODO_SHOWN, maxRows - 1)
  const cap = fits ? todos.length : Math.max(0, Math.min(TODO_SHOWN, maxRows - 2))
  // Open and active todos are kept before finished ones; the shown ones stay in list order.
  const keep = new Set([...todos.filter(t => !t.isDone), ...todos.filter(t => t.isDone).reverse()].slice(0, cap).map(t => t.id))
  const shown = todos.filter(t => keep.has(t.id))
  const room = Math.max(4, W - 10)
  const mark = (t: Todo) => `${t.isDone ? '✓' : t.isActive ? '▶' : '○'} ${shorten(t.text, room)}`
  const toneOf = (t: Todo): Tone => (t.isDone ? 'dim' : t.isActive ? 'accent' : 'text')
  const rows = shown.map(t =>
    line(
      `todo-${t.id}`,
      [seg('  '), canEdit ? press(`todo-${t.id}`, mark(t), toneOf(t)) : seg(mark(t), toneOf(t))],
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
/** A refusal's status, then its use count: the count is the part a narrow row lets go (V30). */
const statusOf = (r: DenialRow): [string, string] =>
  r.status === 'expired'
    ? ['expired', '']
    : r.status === 'blocked'
      ? ['not approvable', '']
      : r.status === 'approvable' || !r.grant
        ? ['', '']
        : [r.status, ` · ${r.grant.uses === 0 ? 'not used yet' : `used ${r.grant.uses}×`}`]
const verdictTone = (c: Check): Tone => (c.verdict === 'rule' ? 'good' : c.verdict === 'cleared' ? 'dim' : c.verdict === 'granted' ? 'accent' : c.verdict === 'ask' ? (waitsOnPerson(c) ? 'amber' : 'dim') : 'warn')

/**
 * GATE (V10): the bucket counts, then the refusals, each on its own row with its verdict and, where allowed,
 * approve and retry on that row. Under every refusal that can be approved, its full subject line drawn uncut;
 * approve is drawn only there, so nothing is approved that is not shown whole.
 */
export function gateRows(d: GateInput, width: number, labelled: boolean, maxRows = Number.POSITIVE_INFINITY): Row[] {
  const W = Math.max(1, cells(width))
  const s = gateSummary(d.gate)
  const open = d.open ?? 'denied'
  // A bucket that does not fit goes whole (V30): empty ones first, the rightmost first; the open one stays.
  // A separator goes with either bucket beside it.
  const totalOf = (b: 'file' | 'shell' | 'other') => {
    const t = d.gate.totals[b]
    return t.rule + t.granted + t.ask + t.cleared + t.deny
  }
  const bucketRank = (['file', 'shell', 'other'] as const).map((b, i) => (open === b ? undefined : (totalOf(b) === 0 ? 20 : 10) + i))
  const either = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b))
  const ranked = (s: Seg, drop?: number): Seg => (drop === undefined ? s : { ...s, drop })
  const buckets: Seg[] = (['file', 'shell', 'other'] as const).flatMap((b, i) => {
    const n = totalOf(b)
    return [
      i > 0 ? ranked(seg(' · ', 'dim'), either(bucketRank[i - 1], bucketRank[i])) : seg(' '),
      ranked(press(`gate-${b}`, `${b} ${n}${open === b ? ' ▾' : ''}`, n === 0 ? 'dim' : 'text', b[0]), bucketRank[i]),
    ]
  })
  const header = line('gate-head', head(d.gateLabel, labelled, buckets), [press('gate-denied', `${s.deny} denied${open === 'denied' ? ' ▾' : ''}`, s.deny > 0 ? 'warn' : 'dim', 'd')])
  const out: Row[] = [header]

  if (open !== 'denied') {
    const recent = d.gate.recent.filter(c => c.bucket === open).slice(-Math.max(1, Math.min(5, maxRows - 1)))
    if (recent.length === 0) out.push(line('gate-none', [seg('  no checks yet', 'faint')]))
    for (const c of recent) {
      const verdict = c.verdict === 'rule' ? 'allowed' : c.verdict === 'cleared' ? d.decider : c.verdict === 'granted' ? 'approved' : c.verdict === 'ask' ? (waitsOnPerson(c) ? 'pending' : 'checking') : 'denied'
      out.push(line(`gate-check-${c.id}`, [seg(c.verdict === 'deny' ? '✗ ' : '■ ', verdictTone(c)), seg(`${verdict.padEnd(10)} `, 'dim'), { ...seg(c.detail, c.agentId !== null ? 'dim' : 'text'), fill: true }]))
    }
    return out
  }

  const armed = d.rows.find(r => r.status === 'approvable' && r.check.id === d.armed)
  // The full subject goes under each row a press acts on; with none, under the newest retried one.
  const pressable = d.rows.filter(r => r.status === 'approvable' || r.status === 'approved')
  const lined = new Set(pressable.length > 0 ? pressable : d.rows.filter(r => r.status === 'retried').slice(0, 1))
  // A Button a press finds by key: drawn once, on the first row of a call id that may show it.
  const okShown = new Set<string>()
  const reShown = new Set<string>()
  if (d.rows.length === 0) out.push(line('gate-none', [seg('  no refusals yet', 'faint')]))
  // Each refusal is one block: its row and, where drawn, its whole subject, with the Button it holds.
  type Block = { rows: Row[]; act: 'retry' | 'approve' | null; button: Seg | null; isArmed: boolean }
  const blocks: Block[] = []
  d.rows.forEach((r, n) => {
    const block: Row[] = []
    const id = r.check.id
    const agent = r.check.agentId === null ? null : (d.agentOf(r.check.agentId) ?? 'agent')
    const [status, uses] = statusOf(r)
    const full = lined.has(r) ? d.lineOf(id) : null
    const canApprove = d.intervention && r.status === 'approvable' && full !== null && !okShown.has(id)
    const canRetry = d.intervention && r.status === 'approved' && !reShown.has(id)
    if (canApprove) okShown.add(id)
    if (canRetry) reShown.add(id)
    const button = canApprove
      ? press(`ok-${id}`, r === armed ? 'confirm' : 'approve', 'accent', undefined, true)
      : canRetry
        ? press(`re-${id}`, 'retry', 'accent', undefined, true)
        : null
    blocks.push({ rows: block, act: canRetry ? 'retry' : canApprove ? 'approve' : null, button, isArmed: canApprove && r === armed })
    block.push(
      line(
        `gate-row-${n}-${id}`,
        // Narrow (V30): the cause goes first, then the use count; the subject is shortened last, never a Button.
        [seg('✗ ', 'warn'), { ...seg(`${shorten(causeOf(r.check), 18)} `, 'dim'), drop: 30 }, { ...seg(`${r.check.detail}${agent ? ` · ${shorten(agent, 12)}` : ''}`, agent ? 'dim' : 'text'), fill: true }],
        [
          ...(status ? [seg(status, r.status === 'expired' ? 'faint' : 'accent')] : []),
          ...(uses ? [{ ...seg(uses, 'accent'), drop: 20 }] : []),
          ...(button ? [...(status ? [seg(' ')] : []), button] : []),
        ],
      ),
    )
    if (full !== null) block.push({ key: `gate-line-${n}-${id}`, kind: 'wrap', text: `  ${full}`, tone: 'accent', rows: wrapRows(`  ${full}`, W) })
  })
  const notes = [d.liveGrants > 0 ? `${d.liveGrants} approved this session${W >= 56 ? ' · only the exact call' : ''}` : '', d.intervention ? '' : 'intervention off'].filter(Boolean)
  const forget = press('gate-forget', 'forget all', 'accent', 'x')
  const foot = notes.length > 0 ? [line('gate-foot', [seg(notes.join(' · '), 'dim')], d.liveGrants > 0 ? [forget] : [])] : []
  // The hotkeys go on Buttons that are drawn: `a` on the armed row, else the first approve; `r` on the first retry.
  const setKeys = (drawn: readonly Block[]) => {
    const ok = drawn.find(b => b.isArmed) ?? drawn.find(b => b.act === 'approve')
    const re = drawn.find(b => b.act === 'retry')
    if (ok?.button) ok.button.hotkey = 'a'
    if (re?.button) re.button.hotkey = 'r'
  }
  const all = [...out, ...blocks.flatMap(b => b.rows), ...foot]
  if (rowsHeight(all) <= maxRows) {
    setKeys(blocks)
    return all
  }
  // Rows run short (V28). Subject lines go first, except under approve, which needs its whole subject (V10).
  const tight = blocks.map(b => (b.act === 'approve' ? b.rows : b.rows.slice(0, 1)))
  const trimmed = [...out, ...tight.flat(), ...foot]
  if (rowsHeight(trimmed) <= maxRows) {
    setKeys(blocks)
    return trimmed
  }
  // Under three rows (a forced `open` cut low) there is no row for the foot: `forget all` joins the first retry (B49).
  const retry = blocks.find(b => b.act === 'retry')
  const retryRow = retry?.rows[0]
  if (maxRows < 3 && d.liveGrants > 0 && retry && retryRow?.kind === 'line') {
    setKeys([retry])
    return [...out, { ...retryRow, right: [...retryRow.right, seg(' '), forget] }].slice(-maxRows)
  }
  // Then whole refusals: the armed one is given room first (B48), then retry, approve and those with no action, each
  // passed over when it does not fit (B45). List order is kept.
  // One row is held for the count, which shares the row of `forget all` when there is one.
  const hasLast = maxRows > 2 || d.liveGrants > 0
  let left = maxRows - rowsHeight(out) - (hasLast ? 1 : 0)
  const kept = new Set<number>()
  const needOf = (b: Block) => (b.isArmed ? 0 : b.act === 'retry' ? 1 : b.act === 'approve' ? 2 : 3)
  const byNeed = blocks.map((_, i) => i).sort((a, b) => needOf(blocks[a]!) - needOf(blocks[b]!))
  for (const i of byNeed) {
    const height = rowsHeight(tight[i]!)
    if (height > left) continue
    kept.add(i)
    left -= height
  }
  setKeys(blocks.filter((_, i) => kept.has(i)))
  const more = `+${blocks.length - kept.size} more`
  const last =
    d.liveGrants > 0
      ? line('gate-foot', [seg(more, 'faint'), { ...seg(` · ${notes.join(' · ')}`, 'dim'), drop: 10 }], [forget])
      : line('gate-more', [seg(`  ${more}`, 'faint')])
  return [...out, ...tight.filter((_, i) => kept.has(i)).flat(), ...(hasLast ? [last] : [])].slice(-Math.max(1, maxRows))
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
  // One run per skill, so a narrow row drops the least used whole (V30); the most used always stays.
  // A name and its count are two runs: the most used name may be shortened, never its count.
  const skillRow =
    skills.length === 0
      ? [seg(`  ${DASH}`, 'dim')]
      : skills.flatMap((x, j): Seg[] => (j === 0 ? [{ ...seg(`  ${x.name}`), fill: true }, seg(` ×${x.count}`)] : [{ ...seg(` · ${x.name} ×${x.count}`), drop: 50 + j }]))
  const servers = use.servers
  const count = (name: string) => use.mcp.find(x => x.server === name)?.count ?? 0
  const connected = servers?.filter(x => x.state === 'connected').length ?? 0
  const signIn = servers?.filter(x => x.state === 'needs-auth').length ?? 0
  const failed = servers?.filter(x => x.state === 'failed').length ?? 0
  const listed = new Set((servers ?? []).map(x => String(x.name)))
  const serverSegs = (x: NonNullable<Use['servers']>[number]): Seg[] => {
    const [mark, tone] = MARK[x.state] ?? ['○', 'dim']
    const n = count(x.name)
    return [seg(`  ${mark} `, tone), seg(String(x.name), x.state === 'connected' ? 'text' : tone), ...(n > 0 ? [seg(` ${n}`, x.state === 'connected' ? 'text' : tone)] : [])]
  }
  // Each used server with its count first, most used first, then the servers not used (V30, B12). A narrow
  // row drops whole servers: the unused from the end first, then the least used; the most used stays.
  const used = [
    ...(servers ?? []).filter(x => count(x.name) > 0).map(x => ({ n: count(x.name), segs: serverSegs(x) })),
    ...use.mcp.filter(x => !listed.has(String(x.server))).map(x => ({ n: x.count, segs: [seg('  · ', 'dim'), seg(String(x.server)), seg(` ${x.count}`)] })),
  ].sort((a, b) => b.n - a.n)
  const unused = (servers ?? []).filter(x => count(x.name) === 0).map(serverSegs)
  const entries: Seg[] = [
    // The most used server's name may be shortened, never its count.
    ...used.flatMap((e, j) => (j === 0 ? e.segs.map((s, k) => (k === 1 ? { ...s, fill: true as const } : s)) : e.segs.map(s => ({ ...s, drop: 50 + j })))),
    ...unused.flatMap((segs, j) => segs.map(s => ({ ...s, drop: 100 + j }))),
  ]
  const trouble = [signIn > 0 ? `${signIn} needs sign-in` : '', failed > 0 ? `${failed} failed` : ''].filter(Boolean).join(' · ')
  return [
    line('use-skills', [label('SKILLS'), seg(`  ${skills.length === 0 ? 'none used yet' : `${plural(skills.length, 'skill')} used`}`, 'dim')]),
    line('use-skills-list', skillRow),
    // Narrow (V30): the connected count goes before the sign-in and failed counts.
    line('use-mcp', [label('MCP'), { ...seg(servers === null ? '' : `  ${connected} connected`, 'dim'), drop: 10 }].filter(x => x.text !== ''), servers === null ? [seg(DASH, 'dim')] : trouble ? [seg(trouble, 'warn')] : []),
    line('use-mcp-list', entries.length === 0 ? [seg(`  ${DASH}`, 'dim')] : entries),
  ]
}

// ---------------------------------------------------------------- WORKERS (V11, V12, V24)

/** Worker rows drawn at most; the rest fold into one "+N more" row. Numbers 1 to 8 stay single hotkeys. */
export const WORKER_ROWS = 8

export type WorkerInput = {
  /** In the partition's order: the viewed one, then live, review and, while open, completed. */
  native: readonly AgentCard[]
  external: readonly ExternalCard[]
  managed: readonly ManagedActivity[]
  live: number
  review: number
  completed: number
  completedOpen: boolean
  viewed: string | null
  expanded: string | null
  viewDeny: string | null
  /** Every held card, so a selected card folded out of the rows still names its detail. */
  cards: readonly AgentCard[]
  loops: readonly Loop[]
  now: number
}

type Worker = {
  id: string
  parentId: string | null
  card: AgentCard | null
  name: string
  mark: string
  tone: Tone
  rank: number
  /** Still running: its elapsed time ticks, whatever its mark. */
  live: boolean
  /** A finished parent drawn only so its shown children keep their place in the tree. */
  dimmed?: boolean
  startedAt: number | null
  endedAt: number | null
  /** How long it ran by the engine's own count, when it reported one. */
  durationMs: number | null
}

const known = (t: number) => (Number.isFinite(t) && t > 0 ? t : null)

const nativeWorker = (c: AgentCard, viewed: string | null): Worker => {
  const failed = c.status === 'failed' || c.lastStop === 'max_tokens'
  const [mark, tone]: [string, Tone] =
    viewed === c.id ? ['▶', 'accent'] : c.status === 'running' ? ['●', 'good'] : c.status === 'stale' ? ['■', 'amber'] : failed ? ['✗', 'warn'] : ['○', 'dim']
  const rank = viewed === c.id ? 0 : c.status === 'running' ? 1 : c.status === 'stale' || failed ? 2 : 3
  return { id: c.id, parentId: c.parentId, card: c, name: cardTitle(c), mark, tone, rank, live: c.status === 'running', startedAt: known(c.spawnedAt), endedAt: c.endedAt, durationMs: c.endedAt !== null ? c.durationMs : null }
}

const externalWorker = (c: ExternalCard, narrow: boolean): Worker => {
  const live = isLiveExternal(c)
  const bad = c.status === 'failed' || c.status === 'cancelled'
  const label = c.status === 'handed-off' ? 'handed off' : c.status
  const unknownEnd = c.endedAt === null && c.status !== 'running' ? ' · outcome unknown' : ''
  return {
    id: `external:${c.id}:${c.sequence}`,
    parentId: null,
    card: null,
    name: `${narrow ? 'ext' : 'external'} ${c.provider} · ${label}${unknownEnd}`,
    mark: live ? '●' : bad ? '✗' : c.status === 'unknown' ? '?' : '○',
    tone: live ? 'good' : bad ? 'warn' : c.status === 'unknown' ? 'amber' : 'dim',
    rank: live ? 1 : bad || c.status === 'unknown' ? 2 : 3,
    live,
    startedAt: known(c.startedAt),
    endedAt: c.endedAt,
    durationMs: null,
  }
}

const managedWorker = (c: ManagedActivity): Worker => {
  const live = c.status === 'live' || c.status === 'starting' || c.status === 'cancel-requested'
  const bad = c.status === 'failed' || c.status === 'unavailable'
  return {
    id: `managed:${c.spawnKey}`,
    parentId: null,
    card: null,
    name: `managed ${c.provider} · ${managedLabel(c)}${c.status === 'cancel-requested' ? ' · cancel requested' : ''}${c.phase ? ` · ${c.phase}` : ''}`,
    mark: live ? '●' : bad ? '✗' : '○',
    tone: live ? 'good' : bad ? 'warn' : 'dim',
    rank: live ? 1 : bad ? 2 : 3,
    live,
    startedAt: known(c.startedAt),
    endedAt: c.endedAt,
    durationMs: null,
  }
}

/**
 * The columns of a worker row at `W` (V31): the hotkey prefix (`k: ` of a one-digit number, blank on a row with
 * no number), name (branch, mark, name), lane, elapsed.
 */
export const workerColumns = (W: number) => {
  const lane = Math.max(6, Math.min(40, Math.floor(W * 0.4)))
  // The right box's one-column margin and its widest text, "stale ×" (7).
  const time = 8
  const num = 3
  return { num, lane, time, name: Math.max(6, W - num - lane - 1 - time) }
}

/**
 * WORKERS (V11, V12, V24): one header, an axis row, then every worker as a tree on one timeline, live ones
 * first across native, external and managed, children under their parent; past the cap or the room, one
 * "+N more" row. Then one detail row for the selected native worker and, when a loop matching no worker was
 * seen, the other-loops row. Under a tab the rows are cut to `maxRows`: loops go first, then the axis, then
 * the detail row, and the workers fold before the header is ever cut.
 */
export function workerRows(d: WorkerInput, W0: number, labelled: boolean, maxRows = Number.POSITIVE_INFINITY): Row[] {
  const W = Math.max(1, cells(W0))
  const col = workerColumns(W)
  const natives = d.native.map(c => nativeWorker(c, d.viewed))
  // A finished parent the closed completed list hides still holds its children: it is drawn, dimmed, so a
  // child never reads as a root. It takes the rank of the child that pulled it, so it sits where the child would.
  const held = new Set(natives.map(w => w.id))
  const ancestors: Worker[] = []
  for (const w of natives) {
    let parent = w.parentId
    while (parent !== null && !held.has(parent)) {
      const c = d.cards.find(x => x.id === parent)
      if (!c) break
      held.add(c.id)
      ancestors.push({ ...nativeWorker(c, d.viewed), rank: w.rank, tone: 'faint', mark: '○', dimmed: true })
      parent = c.parentId
    }
  }
  const all = [...natives, ...ancestors, ...d.external.map(c => externalWorker(c, W < 52)), ...d.managed.map(managedWorker)]
  // Stable by rank: the viewed one, then live, then review, then done; the partition's order within each.
  const ordered = all.map((w, i) => ({ w, i })).sort((a, b) => a.w.rank - b.w.rank || a.i - b.i).map(x => x.w)
  const tree = workerTree(ordered)
  const depth = tree.reduce((n, r) => Math.max(n, r.depth + 1), 0)
  const nativeCount = tree.filter(r => r.item.card !== null).length

  // The header's right side names the hotkeys the rows below actually took.
  const headerOf = (numbered: number) => line(
    'workers-head',
    head('WORKERS', labelled, [
      seg(`  ${d.live} live`, 'dim'),
      ...(d.review > 0 ? [{ ...seg(` · ${d.review} review`, 'amber'), drop: 25 }] : []),
      ...(d.completed > 0 ? [seg(' · ', 'dim'), press('toggle-completed', `${d.completed} done ${d.completedOpen ? '▾' : '▸'}`, 'dim', 'h')] : []),
      ...(depth > 1 ? [{ ...seg(` · depth ${depth}`, 'dim'), drop: 30 }] : []),
    ]),
    // Narrow (V30): the transcript hint goes first, then the depth; counts and Buttons stay.
    d.viewed !== null
      ? [press('view-main', 'main view', 'accent', 'm')]
      : numbered > 0
        ? [{ ...seg(numbered === 1 ? '1 transcript' : `1-${numbered} transcript`, 'faint'), drop: 40 }]
        : [],
  )

  const selected = d.cards.find(c => c.id === (d.viewed ?? d.expanded)) ?? null
  const hasDetail = nativeCount > 0 || selected !== null
  const hasLoops = d.loops.length > 0
  // How many worker rows the room takes, and whether a "+N more" row is drawn; optional rows drop in order.
  const plan = (extras: number) => {
    const room = Math.min(WORKER_ROWS, maxRows - 1 - extras)
    if (tree.length <= room) return { shown: tree.length, more: false, ok: room >= Math.min(1, tree.length) }
    return { shown: Math.max(0, room - 1), more: true, ok: room >= 2 }
  }
  let withLoops = hasLoops
  let withAxis = tree.some(r => r.item.startedAt !== null)
  let withDetail = hasDetail
  const extras = () => Number(withLoops) + Number(withAxis) + Number(withDetail)
  for (const drop of ['loops', 'axis', 'detail'] as const) {
    if (plan(extras()).ok) break
    if (drop === 'loops') withLoops = false
    if (drop === 'axis') withAxis = false
    if (drop === 'detail') withDetail = false
  }
  const p = plan(extras())
  const shown = tree.slice(0, Math.max(0, p.shown))
  if (!shown.some(r => r.item.startedAt !== null)) withAxis = false

  // Lanes from the shown rows' kept times only (V12): the axis runs from the earliest shown start to now.
  const spans = laneSpans(shown.map(r => ({ startedAt: r.item.startedAt, endedAt: r.item.endedAt })), d.now, col.lane)
  const starts = shown.map(r => r.item.startedAt).filter((t): t is number => t !== null)
  const axisStart = Math.min(...starts, d.now)
  const pad = ' '.repeat(col.num + col.name + 1)
  const from = fmtClock(axisStart).slice(0, 5)
  const axisText = col.lane >= textCells(from) + 4 ? `${from}${' '.repeat(col.lane - textCells(from) - 3)}now` : `${' '.repeat(Math.max(0, col.lane - 3))}now`
  const axis = line('workers-axis', [seg(`${pad}${axisText}`, 'faint')])

  let hotkey = 0
  const rows = shown.map((r, n) => {
    const w = r.item
    const c = w.card
    const num = c !== null && hotkey < 9 ? String(++hotkey) : ''
    // The branch is clamped so a deep worker keeps its mark and some of its name; the lane column never moves.
    const branch = clipCells(r.branch, Math.max(0, Math.floor(col.name / 2)))
    const nameRoom = Math.max(1, col.name - textCells(branch) - 2)
    const name = clipCells(w.name, nameRoom)
    const fill = ' '.repeat(Math.max(0, col.name - textCells(branch) - 2 - textCells(name)))
    const lane = spans[n]
    const barTone: Tone = w.tone === 'good' ? 'accent' : w.tone === 'accent' ? 'accent' : w.tone
    const laneSegs: Seg[] = lane
      ? [seg('·'.repeat(lane.before), 'faint'), seg('█'.repeat(lane.bar), barTone), seg('·'.repeat(lane.after), 'faint')]
      : [seg('·'.repeat(col.lane), 'faint')]
    // The number is drawn once, as the name Button's hotkey prefix; a row with none keeps that room blank (V31).
    const nameSegs: Seg[] = [
      ...(num ? [] : [seg(' '.repeat(col.num))]),
      c !== null ? press(`card-${c.id}`, name, w.dimmed ? 'faint' : 'text', num || undefined, d.viewed === c.id) : seg(name, w.tone === 'warn' ? 'warn' : 'text'),
    ]
    // Elapsed: the engine's own duration when it gave one, else from kept times; an unknown start is a dash.
    const right: Seg[] =
      c !== null && c.status === 'stale'
        ? [press(`stale-${c.id}`, 'stale ×', 'amber')]
        : w.durationMs !== null
          ? [seg(fmtTimer(w.durationMs), 'dim')]
          : w.startedAt === null
            ? [seg(DASH, 'dim')]
            : w.live && w.endedAt === null
              ? [{ text: fmtTimer(d.now - w.startedAt), tone: 'dim', since: w.startedAt }]
              : [seg(fmtTimer(Math.max(0, (w.endedAt ?? d.now) - w.startedAt)), 'dim')]
    return line(
      `worker-${w.id}`,
      [seg(branch, 'dim'), seg(`${w.mark} `, w.tone), ...nameSegs, seg(`${fill} `), ...laneSegs],
      right,
    )
  })

  // In narrow the detail row stays one run (V30): where it does not fit, the tool count, the model and the
  // context go, each whole, then the reason a transcript is not shown; the type is shortened last.
  const fullRight: Seg[] = selected === null ? [] : d.viewed === selected.id ? [seg('in main view', 'agent')] : d.viewDeny ? [seg(`not shown: ${d.viewDeny}`, 'amber')] : []
  const fitsRow = (text: string, right: Seg[]) => W >= 52 || lineWidth([seg('  ▸ '), seg(text)], right) <= W
  const detailParts = (c: AgentCard) => ({
    model: ` · ${prettyModel(c.model) || DASH}`,
    ctx: ` · ctx ${c.steps > 0 ? kTokens(c.ctx) : DASH}`,
    tools: ` · ${plural(c.toolCount, 'tool')}`,
  })
  const detailRight = selected !== null && d.viewDeny && d.viewed !== selected.id && !fitsRow(String(selected.type), fullRight) ? [] : fullRight
  const detailText = (c: AgentCard) => {
    const p = detailParts(c)
    const kept = new Set<keyof typeof p>(['model', 'ctx', 'tools'])
    const text = () => `${c.type}${(['model', 'ctx', 'tools'] as const).filter(k => kept.has(k)).map(k => p[k]).join('')}`
    for (const k of ['tools', 'model', 'ctx'] as const) {
      if (fitsRow(text(), detailRight)) break
      kept.delete(k)
    }
    return text()
  }
  const more = tree.length - shown.length
  const moreRow = p.more || more > 0 ? [line('workers-more', [seg(`  +${more} more`, 'faint')])] : []
  const detail = !withDetail
    ? []
    : selected === null
      ? [line('workers-detail', [seg('  ▸ a number opens its transcript', 'faint')])]
      : [
          line(
            'workers-detail',
            [seg('  ▸ ', 'accent'), { ...seg(detailText(selected)), ...(W < 52 ? { fill: true as const } : {}) }],
            detailRight,
          ),
        ]
  const active = d.loops.filter(l => isLoopActive(l, d.now)).length
  const loopRow = withLoops
    ? [
        line(
          'workers-loops',
          [seg('other loops', 'dim'), seg(` ${d.loops.length} seen`), seg(` · ${active} active`, 'dim')],
          d.loops.slice(-Math.max(4, W - 32)).map(l => (isLoopActive(l, d.now) ? seg('●', 'good') : l.isDone ? seg('✓', 'dim') : seg('○', 'faint'))),
        ),
      ]
    : []
  // An empty state names what is empty (V30): with some done and none live, none live.
  const empty = tree.length === 0 && !withLoops ? [line('workers-none', [seg(d.completed > 0 ? '  none live' : '  no workers yet', 'faint')])] : []
  return [headerOf(hotkey), ...(withAxis ? [axis] : []), ...empty, ...rows, ...moreRow, ...detail, ...loopRow].slice(0, Math.max(1, maxRows))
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
  const rows = shown.map((l, i) => line(`log-${i}`, [seg(`${fmtClock(l.at).slice(0, 5)} `, 'faint'), seg(padCells(shorten(l.who, 8), 9), whoTone(l), true), { ...seg(l.text, l.kind === 'error' ? 'warn' : 'text'), fill: true }]))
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

/**
 * The list GATE draws (V4): the refusals when something that waits is newer than the press that opened the bucket
 * list, so a list left open never hides an approve; else what the person opened.
 */
export const gateListOf = (open: GateInput['open'], openAt: unknown, gateAt: number | null): GateInput['open'] =>
  gateAt !== null && gateAt > (typeof openAt === 'number' && Number.isFinite(openAt) ? openAt : Number.NEGATIVE_INFINITY) ? null : open

/**
 * When the newest check that waits on the person was recorded: a pending ask the classifier is not judging, a refusal that can be approved, at its refusal,
 * or an approval not yet retried, at its approval time, so retry stays in view until a later tab press (V28).
 */
export const gateTrigger = (g: Gate, rows: readonly DenialRow[], intervention: boolean): number | null =>
  newestOf([...g.recent.filter(waitsOnPerson).map(c => c.at), refusalTrigger(rows, intervention)])

/** The same without the asks: what the refusals list has a Button for, so in tall an ask alone closes no list (B38). */
export const refusalTrigger = (rows: readonly DenialRow[], intervention: boolean): number | null =>
  newestOf(intervention ? rows.map(r => (r.status === 'approvable' ? refusedAtOf(r.check) : r.status === 'approved' && r.grant ? r.grant.at : null)) : [])

const newestOf = (times: readonly (number | null)[]): number | null => {
  const known = times.filter((t): t is number => t !== null)
  return known.length > 0 ? Math.max(...known) : null
}

/** When the newest live worker started, native, external or managed; null when none is live. */
export const workersTrigger = (
  cards: readonly AgentCard[],
  external: readonly { status: string; startedAt: number; endedAt: number | null }[],
  managed: readonly { startedAt: number; endedAt: number | null }[],
): number | null => {
  const times = [
    ...cards.filter(c => c.status === 'running').map(c => c.spawnedAt),
    ...external.filter(isLiveExternal).map(c => c.startedAt),
    ...managed.filter(c => c.endedAt === null).map(c => c.startedAt),
  ]
  return times.length > 0 ? Math.max(...times) : null
}

/**
 * One row of tabs with counts; the drawn one bold in the accent. The labels go by the width, not by the size's name,
 * since a forced size is drawn at any width (V3, B55): short under 52 columns, and where the long row does not fit.
 */
export function tabRow(shown: readonly Panel[], drawn: Panel | null, counts: Partial<Record<Panel, number>>, width: number): Row {
  const toneOf = (p: Panel): Tone => (p === drawn ? 'accent' : 'dim')
  const tab = (p: Panel, text: string) => press(`tab-${p}`, text, toneOf(p), TAB_HOTKEY[p], p === drawn)
  const long = shown.flatMap((p, i) => {
    const n = counts[p] ?? 0
    return [...(i > 0 ? [seg('  ')] : []), tab(p, `${TAB_LABEL[p]}${n > 0 ? ` ${n}` : ''}`)]
  })
  if (width >= NARROW_BELOW_COLUMNS && lineWidth(long, []) <= width) return line('tabs', long)
  // Short (V30): a count is its own run, so a row too tight drops counts whole, the rightmost first and the
  // drawn tab's last; a tab is never dropped, so every section keeps a way in.
  const short = shown.flatMap((p, i) => {
    const n = counts[p] ?? 0
    const count: Seg[] = n > 0 ? [{ ...seg(` ${n}`, toneOf(p), p === drawn), drop: p === drawn ? 1 : 10 + i }] : []
    return [...(i > 0 ? [seg(' ')] : []), tab(p, TAB_SHORT[p]), ...count]
  })
  return line('tabs', short)
}
