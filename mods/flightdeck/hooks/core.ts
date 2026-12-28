// Pure data: defaults, reducers, formatting and layout math. Nothing here touches `$`, so every
// behaviour is testable directly (the test kit cannot raise a subagent's tool call or a
// permission check inside a call; these functions are what the hooks apply).
import type { ToolCheckResult } from 'claude-code'

import type {
  AgentCard,
  Bucket,
  Check,
  Controls,
  ExternalCard,
  ExternalState,
  Gate,
  Grant,
  Layout,
  LogLine,
  Loop,
  Main,
  Receipt,
  Refuser,
  Tally,
  ToolNote,
  ServerState,
  Todo,
  Turn,
  Usage,
  Use,
  Verdict,
  View,
} from '../types'
import { scrub } from './hygiene'
import type { Hygiene, SafeText, Scrubbed } from './hygiene'
import type { ManagedActivity } from './managed'
import { layoutOption, savedLayout } from './layout'
import { booleanOr, fieldsOf, isObject, numberOr, oneOf, optional, rowsOf, storedText, stringOr, textField } from './stored'
import type { Stored } from './stored'
import { cutCells, textCells } from './width'

export const SCHEMA_VERSION = 8

export const isCurrentSchema = (meta: unknown) => isObject(meta) && meta.schemaVersion === SCHEMA_VERSION

/** Schema 7 differs from 8 only by the advisor's state, which a migration drops; older schemas are discarded. */
export const isMigratableSchema = (meta: unknown) => isObject(meta) && meta.schemaVersion === 7

export const CAP = { description: 80, name: 40, detail: 64, who: 40, line: 160, cause: 40, viewDeny: 64, subject: 120, sessionId: 64, version: 40, scope: 16 } as const

export const NO_TEXT = '' as SafeText

const UNCUT = Number.MAX_SAFE_INTEGER

const fitted = (whole: Scrubbed, cap: number, derive: (masked: SafeText) => string = s => s): Scrubbed => {
  const text = derive(whole.text)
  if (text === whole.text && text.length <= cap) return { text: text as SafeText, masked: whole.masked }
  const again = scrub(text, cap)
  return { text: again.text, masked: whole.masked + again.masked }
}

export const kept = (raw: unknown, cap: number, derive?: (masked: SafeText) => string): Scrubbed => fitted(scrub(raw, UNCUT), cap, derive)

// ---------------------------------------------------------------- defaults

export const DEFAULT_MAIN: Main = { model: '', effort: '', mode: '', steps: 0, isRunning: false, speed: null, cachePct: null, version: null, speedHistory: [], cache: null }
export const DEFAULT_USAGE: Usage = {
  pct: null,
  tokens: null,
  window: 0,
  costUsd: null,
  limits: [],
  compactions: 0,
  lastCompactAt: null,
}
const ZERO: Tally = { rule: 0, granted: 0, ask: 0, cleared: 0, deny: 0 }
export const DEFAULT_GATE: Gate = { recent: [], totals: { file: ZERO, shell: ZERO, other: ZERO }, grants: [] }
export const DEFAULT_TURN: Turn = { edits: 0, errorStreak: 0, errors: 0, startedAt: 0, costAtStart: null }
export const DEFAULT_VIEW: View = { expanded: null, viewDeny: null, gateOpen: null, layout: null, armed: null, gateExpanded: false, completedOpen: false }
export const DEFAULT_HYGIENE: Hygiene = { masked: 0, rejected: 0 }
export const DEFAULT_USE: Use = { skills: [], mcp: [], servers: null }
export const DEFAULT_CONTROLS: Controls = { gateVisible: null, logVisible: null, intervention: true }

// ---------------------------------------------------------------- stored state, read back

// Every read and every update of state goes through one of these (V37). Each builds its value field by field: an
// entry that is not an object, or that has no id to match it by, is left out, a field of the wrong type reads as its
// default, and a key this build does not know is dropped. A reading with no default (a limit's percent, a finished
// turn's figures) takes its whole row with it, so no figure is made up (V8).

/** A stored list, or empty when what is stored is not a list. */
export const listOf = <T>(stored: unknown): T[] => (Array.isArray(stored) ? (stored as T[]) : [])

const idOf = (row: Stored): string | null => stringOr(row.id, '') || null

/** Nothing stored reads as the defaults; a stored value that cannot be read leaves approval and retry off, not on. */
export const normalizeControls = (stored: unknown): Controls => {
  if (stored === undefined || stored === null) return DEFAULT_CONTROLS
  const c = fieldsOf(stored)
  return { gateVisible: booleanOr(c.gateVisible, null), logVisible: booleanOr(c.logVisible, null), intervention: c.intervention === true }
}

export const normalizeUsage = (stored: unknown): Usage => {
  const u = fieldsOf(stored)
  return {
    pct: numberOr(u.pct, null),
    tokens: numberOr(u.tokens, null),
    window: numberOr(u.window, 0),
    costUsd: numberOr(u.costUsd, null),
    limits: rowsOf(u.limits).flatMap(l => {
      const pct = numberOr(l.pct, null)
      return typeof l.kind === 'string' && pct !== null ? [{ kind: l.kind, pct, ...optional(l, 'resetsAt', v => numberOr(v, null)) }] : []
    }),
    compactions: numberOr(u.compactions, 0),
    lastCompactAt: numberOr(u.lastCompactAt, null),
  }
}

export const normalizeTurn = (stored: unknown): Turn => {
  const t = fieldsOf(stored)
  return {
    edits: numberOr(t.edits, 0),
    errorStreak: numberOr(t.errorStreak, 0),
    errors: numberOr(t.errors, 0),
    startedAt: numberOr(t.startedAt, 0),
    costAtStart: numberOr(t.costAtStart, null),
  }
}

export const normalizeReceipt = (stored: unknown): Receipt | null => {
  const r = fieldsOf(stored)
  const [durationMs, agents, edits, errors] = [numberOr(r.durationMs, null), numberOr(r.agents, null), numberOr(r.edits, null), numberOr(r.errors, null)]
  if (durationMs === null || agents === null || edits === null || errors === null || typeof r.reason !== 'string') return null
  return { durationMs, agents, edits, errors, costDelta: numberOr(r.costDelta, null), reason: r.reason }
}

export const normalizeLoops = (stored: unknown): Loop[] =>
  rowsOf(stored).flatMap(l => {
    const id = idOf(l)
    return id ? [{ id, steps: numberOr(l.steps, 0), firstAt: numberOr(l.firstAt, 0), lastAt: numberOr(l.lastAt, 0), isDone: l.isDone === true }] : []
  })

export const normalizeHygiene = (stored: unknown): Hygiene => {
  const h = fieldsOf(stored)
  return { masked: numberOr(h.masked, 0), rejected: numberOr(h.rejected, 0) }
}

const BUCKETS = ['file', 'shell', 'other'] as const
const GATE_LISTS = [...BUCKETS, 'denied'] as const
const REFUSERS = ['person', 'dontAsk', 'hook'] as const

/** The view as stored, its text masked and capped again; a layout from before the four sizes reads as its replacement (V17). */
export const normalizeView = (stored: unknown): View => {
  const v = fieldsOf(stored)
  return {
    expanded: stringOr(v.expanded, null),
    viewDeny: typeof v.viewDeny === 'string' ? storedText(v.viewDeny, CAP.viewDeny) : null,
    gateOpen: oneOf(GATE_LISTS, v.gateOpen, null),
    ...optional(v, 'gateOpenAt', x => numberOr(x, null)),
    layout: savedLayout(v.layout),
    armed: stringOr(v.armed, null),
    gateExpanded: v.gateExpanded === true,
    completedOpen: v.completedOpen === true,
    ...optional(v, 'tab', x => oneOf(ALL_PANELS, x, null)),
    ...optional(v, 'tabAt', x => numberOr(x, null)),
  }
}

/** One stored check; none when it has no id or a verdict nobody gives. A refusal it cannot read is not approvable. */
const checksOf = (c: Stored): Check[] => {
  const id = idOf(c)
  if (!id) return []
  const base = { id, bucket: oneOf(BUCKETS, c.bucket, 'other' as const), detail: textField(c.detail, CAP.detail), agentId: stringOr(c.agentId, null), at: numberOr(c.at, 0) }
  if (c.verdict === 'rule' || c.verdict === 'cleared' || c.verdict === 'granted') return [{ ...base, verdict: c.verdict }]
  const approvable = c.approvable === true
  if (c.verdict === 'ask') return [{ ...base, verdict: 'ask', approvable, ...(c.isJudged === true ? { isJudged: true as const } : {}) }]
  if (c.verdict !== 'deny') return []
  if (c.by !== 'refused') return [{ ...base, verdict: 'deny', by: oneOf(['rule', 'hook'], c.by, 'policy' as const), cause: textField(c.cause, CAP.cause) }]
  const refusedAt = numberOr(c.refusedAt, null)
  return [
    {
      ...base,
      verdict: 'deny',
      by: 'refused',
      refuser: oneOf(REFUSERS, c.refuser, null),
      approvable,
      epoch: stringOr(c.epoch, ''),
      retriedAt: numberOr(c.retriedAt, null),
      ...(refusedAt === null ? {} : { refusedAt }),
    },
  ]
}

const tallyOf = (stored: unknown): Tally => {
  const t = fieldsOf(stored)
  return { rule: numberOr(t.rule, 0), granted: numberOr(t.granted, 0), ask: numberOr(t.ask, 0), cleared: numberOr(t.cleared, 0), deny: numberOr(t.deny, 0) }
}

export const normalizeGate = (stored: unknown): Gate => {
  const g = fieldsOf(stored)
  const totals = fieldsOf(g.totals)
  return {
    recent: rowsOf(g.recent).flatMap(checksOf),
    totals: { file: tallyOf(totals.file), shell: tallyOf(totals.shell), other: tallyOf(totals.other) },
    grants: rowsOf(g.grants).flatMap((x): Grant[] =>
      typeof x.denialId === 'string'
        ? [{ denialId: x.denialId, bucket: oneOf(BUCKETS, x.bucket, 'other' as const), detail: textField(x.detail, CAP.detail), at: numberOr(x.at, 0), uses: numberOr(x.uses, 0), epoch: stringOr(x.epoch, '') }]
        : [],
    ),
  }
}

const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A parent id as kept (V11): a plain id of at most 64 characters, else none. */
export const parentIdOf = (raw: unknown): string | null => (typeof raw === 'string' && PLAIN_ID.test(raw) ? raw : null)

export const normalizeCard = (stored: unknown): AgentCard => {
  const c = fieldsOf(stored)
  return {
    id: stringOr(c.id, ''),
    type: typeof c.type === 'string' ? storedText(c.type, CAP.name) : ('agent' as SafeText),
    model: stringOr(c.model, ''),
    description: textField(c.description, CAP.description),
    status: stringOr(c.status, 'running'),
    spawnedAt: numberOr(c.spawnedAt, 0),
    endedAt: numberOr(c.endedAt, null),
    parentId: parentIdOf(c.parentId),
    durationMs: numberOr(c.durationMs, null),
    ctx: numberOr(c.ctx, 0),
    out: numberOr(c.out, 0),
    steps: numberOr(c.steps, 0),
    lastStop: stringOr(c.lastStop, null),
    tools: rowsOf(c.tools).map((t): ToolNote => ({ text: textField(t.text, CAP.detail), isError: t.isError === true })),
    toolCount: Math.min(TOOL_COUNT_CAP, Math.max(0, Math.floor(numberOr(c.toolCount, 0)))),
  }
}

export const normalizeCards = (stored: unknown): AgentCard[] => rowsOf(stored).filter(idOf).map(normalizeCard)

const ENDED_AGENT = new Set(['completed', 'failed', 'killed'])

/**
 * A running card the roster no longer runs is stale, and a stale card it runs again is running; an unread
 * roster changes nothing. `asked` is the cards as they stood when the roster was requested: one added or
 * changed since is newer than the roster and keeps its status (V26).
 */
export function reconcileStale(cards: AgentCard[], roster: readonly { id: string; status: string }[] | null, asked: readonly AgentCard[] = cards): AgentCard[] {
  if (roster === null) return cards
  const then = new Map(asked.map(c => [c.id, JSON.stringify(c)]))
  let isChanged = false
  const next = cards.map(c => {
    if (c.status !== 'running' && c.status !== 'stale') return c
    if (then.get(c.id) !== JSON.stringify(c)) return c
    const current = roster.find(a => a.id === c.id)
    const status = !current || ENDED_AGENT.has(current.status) ? 'stale' : 'running'
    if (status === c.status) return c
    isChanged = true
    return { ...c, status }
  })
  return isChanged ? next : cards
}

export const normalizeLog = (stored: unknown): LogLine[] =>
  rowsOf(stored).flatMap((l): LogLine[] =>
    typeof l.text === 'string'
      ? [{ at: numberOr(l.at, 0), who: textField(l.who, CAP.who), text: storedText(l.text, CAP.line), agentId: stringOr(l.agentId, null), kind: oneOf(['error', 'done'], l.kind, 'info' as const) }]
      : [],
  )

// ---------------------------------------------------------------- config

/** The sections below the stats (I.sections). Retired names (main, loops, receipt, architect) are ignored. */
export type Panel = 'todo' | 'gate' | 'agents' | 'use' | 'log'
export const ALL_PANELS: readonly Panel[] = ['todo', 'gate', 'agents', 'use', 'log']
export const DEFAULT_PANELS: readonly Panel[] = ALL_PANELS

export type Config = {
  gateLabel: string
  panels: Panel[]
  layout: Layout
  palette: Palette
  openOnStart: boolean
  statusLine: boolean
  /** The person may add and tick todos (V15); off by default, the list is the model's. */
  todoEdits: boolean
}

/** The plugin's `/config` values, read leniently: anything malformed falls back to the default. */
export const parseConfig = (o: Readonly<Record<string, unknown>>): Config => {
  const str = (k: string, d: string) => (typeof o[k] === 'string' && o[k] !== '' ? (o[k] as string) : d)
  const bool = (k: string, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d)
  const panels = str('panels', DEFAULT_PANELS.join(','))
    .split(',')
    .map(s => s.trim())
    .filter((p): p is Panel => (ALL_PANELS as readonly string[]).includes(p))
  const layout = str('layout', 'auto')
  return {
    gateLabel: str('gateLabel', 'GATE'),
    panels: panels.length > 0 ? [...new Set(panels)] : [...DEFAULT_PANELS],
    layout: layoutOption(layout),
    palette: str('palette', 'theme') === 'pastel' ? 'pastel' : 'theme',
    openOnStart: bool('openOnStart', true),
    statusLine: bool('statusLine', true),
    todoEdits: bool('todoEdits', false),
  }
}

// ---------------------------------------------------------------- palette

export type Palette = 'theme' | 'pastel'
export type Colors = Record<'main' | 'agent' | 'gate' | 'cleared' | 'amber' | 'warn' | 'dim' | 'faint' | 'text', string>

/**
 * `theme` names the person's own theme colours (they follow light, dark and colour-blind themes);
 * `pastel` is fixed hex tuned for dark terminals.
 */
export const PALETTES: Record<Palette, Colors> = {
  theme: {
    main: 'claude',
    agent: 'suggestion',
    gate: 'success',
    cleared: 'permission',
    amber: 'warning',
    warn: 'error',
    dim: 'inactive',
    faint: 'subtle',
    text: 'text',
  },
  pastel: {
    main: '#7dd3fc',
    agent: '#93c5fd',
    gate: '#86efac',
    cleared: '#5eead4',
    amber: '#fcd34d',
    warn: '#fca5a5',
    dim: '#6b7280',
    faint: '#3f4654',
    text: '#e5e7eb',
  },
}

// ---------------------------------------------------------------- formatting

/** `claude-opus-5-5` → `Opus 5.5`; anything else is shown as given. */
/**
 * A model id as people say it, from any provider's spelling: `claude-opus-5-5[1m]` → `Opus 5.5 1M`,
 * `us.anthropic.claude-sonnet-4-5-20250929-v1:0` → `Sonnet 4.5`, `claude-3-5-haiku-20241022` →
 * `Haiku 3.5`. Anything else is shown as given, cut to 22 cells.
 */
export const prettyModel = (id: string) => {
  if (!id) return '—'
  const cap = (f: string) => f.charAt(0).toUpperCase() + f.slice(1)
  const big = /\[1m\]|-1m\b/i.test(id) ? ' 1M' : ''
  const now = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?![\d])/i.exec(id)
  if (now?.[1] && !/^\d/.test(now[1])) return `${cap(now[1].toLowerCase())} ${now[2]}${now[3] ? `.${now[3]}` : ''}${big}`
  const old = /claude-(\d+)(?:-(\d))?-([a-z]+)/i.exec(id)
  if (old?.[3]) return `${cap(old[3].toLowerCase())} ${old[1]}${old[2] ? `.${old[2]}` : ''}${big}`
  return shorten(id, 22)
}

const MASK = '[masked]'

/** `s` on one line in at most `n` terminal cells, never cut inside a mask or a character. */
export const shorten = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim()
  if (n <= 0) return ''
  if (textCells(one) <= n) return one
  let at = cutCells(one, n - 1).length
  const open = one.lastIndexOf('[', at - 1)
  if (open >= 0 && open + MASK.length > at && one.startsWith(MASK, open)) at = open
  return `${one.slice(0, at).trimEnd()}…`
}

export const kTokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)

export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

/** A running clock as the live cards draw it: m:ss, or XhYY past an hour. */
export const fmtTimer = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

export const fmtClock = (ms: number) => (ms > 0 ? new Date(ms).toTimeString().slice(0, 8) : '--:--:--')

/** `1 error`, `2 errors`. */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const fmtUsd = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)

/**
 * How fast a request answered, from three readings of the clock: when it was sent, when its first
 * piece of response arrived, and when it stopped. Null when no response came. `tokPerS` is over the
 * whole request, the wait for the first piece included: a response can arrive in one burst at its
 * end, and timed from its first piece that burst reads as thousands of tokens per second. It is null
 * when there is no usage or no time to divide by.
 */
export const stepSpeed = (sentAt: number, firstAt: number | null, stopAt: number, outTokens: number | null) => {
  if (firstAt === null) return null
  const requestMs = stopAt - sentAt
  return {
    ttftMs: Math.max(0, firstAt - sentAt),
    tokPerS: outTokens !== null && outTokens > 0 && requestMs > 0 ? (outTokens * 1000) / requestMs : null,
  }
}

/** A stored speed, or null when what is stored is not one: the pane draws only numbers from state. */
export const speedOf = (stored: unknown): NonNullable<Main['speed']> | null => {
  if (!isObject(stored) || !Number.isFinite(stored.ttftMs)) return null
  const tokPerS = Number.isFinite(stored.tokPerS) ? (stored.tokPerS as number) : null
  return { ttftMs: stored.ttftMs as number, tokPerS }
}

/** How many speed measurements the main loop keeps: one bar each in the SPEED history. */
export const SPEED_HISTORY = 30

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The history with one more measurement, oldest dropped past the cap; a rate that is not a number is not kept. */
export const pushSpeed = (history: readonly number[], tokPerS: number | null): number[] =>
  isCount(tokPerS) ? [...history, tokPerS].slice(-SPEED_HISTORY) : [...history]

/** The last, average and peak rate of a history; null when it holds none. */
export const speedStats = (history: readonly number[]) => {
  if (history.length === 0) return null
  return { last: history[history.length - 1] as number, avg: history.reduce((a, b) => a + b, 0) / history.length, peak: Math.max(...history) }
}

/** `ttft 0.8s · 42 tok/s`; the rate is left off when it is unknown. */
export const fmtSpeed = (s: { ttftMs: number; tokPerS: number | null }) =>
  `ttft ${(s.ttftMs / 1000).toFixed(1)}s` + (s.tokPerS !== null ? ` · ${Math.round(s.tokPerS)} tok/s` : '')

/** A rate-limit reading as the pane keeps it, its ISO reset time turned into ms since the epoch. */
export const limitOf = (r: { kind: string; percentUsed: number; resetsAt?: string }) => {
  const at = r.resetsAt ? Date.parse(r.resetsAt) : NaN
  return { kind: r.kind, pct: r.percentUsed, resetsAt: Number.isFinite(at) ? at : null }
}

/** Time left until a window resets, its two largest units: `25m`, `3h10m`, `4d2h`; empty when unknown or past. */
export const fmtResetIn = (resetsAt: unknown, now: number) => {
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || resetsAt <= now) return ''
  const m = Math.max(1, Math.floor((resetsAt - now) / 60_000))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  if (d > 0) return `${d}d${h}h`
  return h > 0 ? `${h}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

/** A rate-limit window's short name: `five_hour` → `5h`, `seven_day_opus` → `7d opus`. */
export const limitLabel = (kind: string) =>
  kind
    .replace(/five[_ -]?hours?/i, '5h')
    .replace(/seven[_ -]?days?/i, '7d')
    .replace(/[_-]+/g, ' ')
    .trim()

// ---------------------------------------------------------------- tools and gate

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'NotebookEdit', 'Glob', 'Grep'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
export const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

export const bucketOf = (tool: string): Bucket =>
  FILE_TOOLS.has(tool) ? 'file' : SHELL_TOOLS.has(tool) ? 'shell' : 'other'

const lastSegments = (path: string, n: number) => path.split(/[\\/]/).filter(Boolean).slice(-n).join('/')

const OPENING_PROGRAM = /^[ \t\r\n]*([\w./][\w./-]*)(?=[ \t\r\n]|$)/

const programOf = (command: string) => OPENING_PROGRAM.exec(command)?.[1] ?? ''

const HOST = /^[a-z0-9._-]+$|^\[[0-9a-f:.]+\]$/i

/**
 * A URL's parsed host, when its authority reads as `host` or `user:pass@host`: a user name or
 * password with a percent-encoded character (a space, a quote, an `=`, a second `@`) is prose
 * the parser split at an `@`, and a host outside the DNS or IP shape is not a host. A URL holding a
 * tab or a line break has no host, since the parser drops those and can glue a credential into one.
 */
const hostOf = (url: string) => {
  try {
    if (/[\t\n\r]/.test(url)) return ''
    const u = new URL(url)
    if (u.username.includes('%') || u.password.includes('%') || !HOST.test(u.hostname)) return ''
    const at = url.toLowerCase().indexOf(u.hostname)
    return at < 0 ? u.hostname : url.slice(at, at + u.hostname.length)
  } catch {
    return ''
  }
}

const KEY_MARK = /[=:'"`\s]|--/
const DRIVE = /^[A-Za-z]:[\\/]/
const FRAME = ' → '
const SLASH = /[\\/]/

const programPart = (word: SafeText) => (SLASH.test(word) ? lastSegments(word, 1) : word)

const pathSegments = (path: SafeText) => lastSegments(path, 2)

const TOOL_NAMES = new Map<string, Scrubbed>()

const toolName = (tool: string): Scrubbed => {
  const known = TOOL_NAMES.get(tool)
  if (known) return known
  if (TOOL_NAMES.size >= 64) TOOL_NAMES.clear()
  const name = scrub(tool, CAP.detail)
  TOOL_NAMES.set(tool, name)
  return name
}

// Masked apart, a tool named after a key, such as mcp__vault__setPassword, still reads the part beside it as its value.
const readsApart = (name: SafeText, shown: SafeText) => {
  const line = `${name}${FRAME}${shown}`
  return scrub(line, UNCUT).text === line
}

const detailOf = (tool: string, part: string, derive?: (masked: SafeText) => string): Scrubbed => {
  const name = toolName(tool)
  const room = CAP.detail - name.text.length - FRAME.length
  if (!part || room < 1) return name
  const shown = kept(part, room, derive)
  return shown.text && readsApart(name.text, shown.text) ? { text: `${name.text}${FRAME}${shown.text}` as SafeText, masked: name.masked + shown.masked } : name
}

export const toolDetail = (tool: string, input: unknown): Scrubbed => {
  const i = isObject(input) ? input : {}
  const str = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '')
  const path = str('file_path') || str('notebook_path') || str('path')
  if (str('command')) return detailOf(tool, programOf(str('command')), programPart)
  if (!path) return detailOf(tool, hostOf(str('url')))
  const holdsKey = KEY_MARK.test(DRIVE.test(path) ? path.slice(2) : path)
  return holdsKey ? detailOf(tool, path, pathSegments) : detailOf(tool, lastSegments(path, 2))
}

/**
 * What an approval would match, for the denied list: the tool, a mark of the call's identity so that
 * two calls that differ only past the cut still read apart, and the masked head of the command, path,
 * search, URL or input. Held in module memory beside the identity, never in state.
 */
export const subjectLine = (tool: string, input: unknown, mark: string): Scrubbed => {
  const i = isObject(input) ? input : {}
  const str = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '')
  const search = str('pattern') && `${str('pattern')} in ${str('path') || '.'}`
  const raw = str('command') || str('file_path') || str('notebook_path') || search || str('url') || JSON.stringify(i)
  const name = toolName(tool)
  const head = `${name.text} ${mark}`
  const room = Math.max(5, CAP.subject - head.length - FRAME.length)
  // Cut the masked text in the middle: a file name or a command's last argument tells two calls apart.
  const middle = (s: string) => (s.length <= room ? s : `${s.slice(0, Math.ceil((room - 3) / 2))}...${s.slice(s.length - Math.floor((room - 3) / 2))}`)
  const shown = kept(raw, room, middle)
  // Checked without the mark, as detailOf checks it: the mark is not part of what a reader takes as the key.
  if (!readsApart(name.text, shown.text)) return { text: head as SafeText, masked: name.masked }
  return { text: `${head}${FRAME}${shown.text}` as SafeText, masked: name.masked + shown.masked }
}

const isApprovable = (c: Check) => (c.verdict === 'ask' || (c.verdict === 'deny' && c.by === 'refused')) && c.approvable

const KEPT_APPROVABLE = 8

const isDeniedApprovable = (c: Check) => c.verdict === 'deny' && isApprovable(c)

/** `list` without its oldest entries that `isKept` does not hold, down to `max` where they allow it. */
const dropOldest = (list: Check[], max: number, isKept: (c: Check) => boolean): Check[] => {
  let extra = list.length - max
  return extra <= 0 ? list : list.filter(c => isKept(c) || extra-- <= 0)
}

/**
 * The checks to keep: the newest `max`, and past those the refusal behind each of `grants` for as long as it
 * acts (V28, B42), the newest approvable refusals not approved yet, and pending asks up to twice `max` in all.
 */
export const trimRecent = (list: Check[], max: number, grants: readonly Grant[] = []): Check[] => {
  if (list.length <= max) return list
  const isApproved = (c: Check) => c.verdict === 'deny' && c.by === 'refused' && grants.some(x => x.denialId === c.id && x.epoch === c.epoch)
  const approved = new Set(list.filter(isApproved))
  const approvable = new Set(list.filter(c => isDeniedApprovable(c) && !approved.has(c)).slice(-KEPT_APPROVABLE))
  const kept = dropOldest(list, max, c => c.verdict === 'ask' || approved.has(c) || approvable.has(c))
  return dropOldest(kept, max * 2, c => approved.has(c))
}

const counted = (g: Gate, bucket: Bucket, plus: Verdict, minus?: Verdict) => {
  const t = g.totals[bucket]
  const next: Tally = { ...t, [plus]: t[plus] + 1 }
  if (minus) next[minus] = Math.max(0, t[minus] - 1)
  return { ...g.totals, [bucket]: next }
}

export const recordCheck = (g: Gate, c: Check): Gate => ({
  ...g,
  recent: trimRecent([...g.recent, c], 80, g.grants),
  totals: counted(g, c.bucket, c.verdict),
})

export const denyCause = (v: ToolCheckResult) => v.rule ?? v.hook ?? ''

export const checkOf = (
  base: { id: string; bucket: Bucket; detail: SafeText; agentId: string | null; at: number },
  v: ToolCheckResult,
  o: { isGranted: boolean; approvable: boolean; isJudged: boolean; cause: SafeText },
): Check => {
  if (o.isGranted) return { ...base, verdict: 'granted' }
  if (v.decision === 'allow') return { ...base, verdict: 'rule' }
  if (v.decision === 'ask') return { ...base, verdict: 'ask', approvable: o.approvable, ...(o.isJudged ? { isJudged: true as const } : {}) }
  return { ...base, verdict: 'deny', by: v.rule ? 'rule' : v.hook ? 'hook' : 'policy', cause: o.cause }
}

/** An ask the person answers; one auto mode's classifier is judging waits on nobody here (V4, B60). */
export const waitsOnPerson = (c: Check): boolean => c.verdict === 'ask' && c.isJudged !== true

/** Outside auto mode the classifier answers nothing: an ask it was judging as the mode changed may be the person's now (B60). */
export const gateIn = (g: Gate, mode: string): Gate =>
  mode === '' || mode === 'auto' ? g : { ...g, recent: g.recent.map(c => (c.verdict === 'ask' && c.isJudged ? { ...c, isJudged: undefined } : c)) }

export type Settle = { didRun: true } | { didRun: false; isHeld: boolean; epoch: string; refuser: Refuser | null; at: number }

// The engine's sentences for a call nobody let run, as Claude Code 2.1.353 words them to a `tool.call` hook
// (V29). No structured denial marker reaches the hook: its result holds only `isError` and the text. A
// person's No reads PERSON_NO in the main loop and PERSON_NO_AGENT in a subagent. A call a Code Mode script
// made has the same sentence inside <tool_use_error>, and in a subagent behind "Permission denied for <tool>: ".
// The prefix and dontAsk's sentence name the call's own tool, so a tool's error text naming another cannot
// pass for it. PERSON_NO_AGENT is matched whole: "Permission for this tool use was denied: it requires
// interactive approval" and "... It requires approval, and this session has no approval surface" are no
// person's No. A rewording fails safe: the call reads as ran, so its row is cleared and never approvable.
const PERSON_NO = "The user doesn't want to proceed with this tool use"
const PERSON_NO_AGENT = 'Permission for this tool use was denied. The tool use was rejected'
const SCRIPT_ERROR = '<tool_use_error>'

/** The engine's own sentence, out of a script call's error wrapper and its "Permission denied for <tool>: ". */
const refusalText = (tool: string, text: string) => {
  const inner = text.startsWith(SCRIPT_ERROR) ? text.slice(SCRIPT_ERROR.length) : text
  const prefix = `Permission denied for ${tool}: `
  return inner.startsWith(prefix) ? inner.slice(prefix.length) : inner
}

export const refuserOf = (tool: string, r: { deny?: string; isError?: boolean; text?: string }): Refuser | null => {
  if (r.deny !== undefined) return 'hook'
  if (r.isError !== true) return null
  const text = refusalText(tool, r.text ?? '')
  if (text.startsWith(PERSON_NO) || text.startsWith(PERSON_NO_AGENT)) return 'person'
  const dontAsk = [`Permission to use ${tool} denied`, `Permission to use ${tool} has been denied`]
  return dontAsk.some(s => text.startsWith(s)) ? 'dontAsk' : null
}

/**
 * The asks still open in one loop (`null` for the main loop). A loop's turn cannot end while it has a
 * dialog open or a tool running, so at its turn.complete each of these was refused: a backstop for a
 * refusal whose text refuserOf does not match.
 */
export const pendingAsks = (g: Gate, agentId: string | null) => g.recent.filter(c => c.verdict === 'ask' && c.agentId === agentId)

export const settleCheck = (g: Gate, id: string, s: Settle): Gate => {
  const c = g.recent.find(r => r.id === id && r.verdict === 'ask')
  if (!c || c.verdict !== 'ask') return g
  const { approvable: wasPlain, isJudged: _, ...base } = c
  const next: Check = s.didRun
    ? { ...base, verdict: 'cleared' }
    : { ...base, verdict: 'deny', by: 'refused', refuser: s.refuser, approvable: wasPlain && s.isHeld && s.refuser !== 'hook', epoch: s.epoch, retriedAt: null, refusedAt: s.at }
  return {
    ...g,
    recent: g.recent.map(r => (r === c ? next : r)),
    totals: counted(g, c.bucket, next.verdict, 'ask'),
  }
}

/**
 * A check recorded as allowed by an approval that no longer held when it was answered: the row waits on the
 * decider like any ask, and the approval gets its use back (V35).
 */
export const takeBackCheck = (g: Gate, id: string, denialId: string | null, approvable: boolean, isJudged: boolean): Gate => {
  const c = g.recent.find(r => r.id === id && (r.verdict === 'granted' || r.verdict === 'ask'))
  if (!c) return g
  const next: Check = { id: c.id, bucket: c.bucket, detail: c.detail, agentId: c.agentId, at: c.at, verdict: 'ask', approvable, ...(isJudged ? { isJudged: true as const } : {}) }
  const recent = g.recent.map(r => (r === c ? next : r))
  if (c.verdict === 'ask') return { ...g, recent }
  return {
    recent,
    totals: counted(g, c.bucket, 'ask', 'granted'),
    grants: g.grants.map(x => (x.denialId === denialId ? { ...x, uses: Math.max(0, x.uses - 1) } : x)),
  }
}

export const gateSummary = (g: Gate) => {
  const all = (['file', 'shell', 'other'] as const).reduce(
    (s, k) => ({
      rule: s.rule + g.totals[k].rule,
      granted: s.granted + g.totals[k].granted,
      ask: s.ask + g.totals[k].ask,
      cleared: s.cleared + g.totals[k].cleared,
      deny: s.deny + g.totals[k].deny,
    }),
    { ...ZERO },
  )
  return { ...all, total: all.rule + all.granted + all.ask + all.cleared + all.deny }
}

// ---------------------------------------------------------------- turn

/**
 * The turn after one tool call. Errors count in the main loop only (a subagent's failure is its
 * own); edits count from every loop, so delegated work still reaches "before done".
 */
export const afterCall = (t: Turn, c: { inSubagent: boolean; hasFailed: boolean; isEdit: boolean }): Turn => ({
  ...t,
  errorStreak: c.inSubagent ? t.errorStreak : c.hasFailed ? t.errorStreak + 1 : 0,
  errors: t.errors + (!c.inSubagent && c.hasFailed ? 1 : 0),
  edits: t.edits + (c.isEdit ? 1 : 0),
})

export const receiptOf = (t: Turn, o: { durationMs: number; agentsSince: number; costNow: number | null; reason: string }): Receipt => ({
  durationMs: o.durationMs,
  agents: o.agentsSince,
  edits: t.edits,
  errors: t.errors,
  costDelta: o.costNow !== null && t.costAtStart !== null && o.costNow - t.costAtStart >= 0.005 ? o.costNow - t.costAtStart : null,
  reason: o.reason,
})

// ---------------------------------------------------------------- agents and loops

export type StepUsage = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number } | null | undefined

/** Fraction (0-100) of the last request's input tokens served from cache; null when unavailable or neither reads nor writes occurred. */
export const cacheReadPct = (usage: StepUsage): number | null => {
  if (!usage) return null
  const input = typeof usage.input_tokens === 'number' && Number.isFinite(usage.input_tokens) ? Math.max(0, usage.input_tokens) : 0
  const read = typeof usage.cache_read_input_tokens === 'number' && Number.isFinite(usage.cache_read_input_tokens) ? Math.max(0, usage.cache_read_input_tokens) : 0
  const create = typeof usage.cache_creation_input_tokens === 'number' && Number.isFinite(usage.cache_creation_input_tokens) ? Math.max(0, usage.cache_creation_input_tokens) : 0
  if (read === 0 && create === 0) return null
  const total = input + read + create
  if (total <= 0) return null
  return Math.round((read / total) * 100)
}

/** A stored cache percentage in 0..100, or null when absent or invalid. */
export const cachePctOf = (stored: unknown): number | null =>
  typeof stored === 'number' && Number.isFinite(stored) && stored >= 0 && stored <= 100 ? Math.round(stored) : null

/** A request's input tokens read from cache and sent new; null when the engine reported neither. */
export const cacheCountsOf = (usage: StepUsage): Main['cache'] => {
  if (!usage) return null
  const read = isCount(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : null
  const fresh = isCount(usage.input_tokens) ? usage.input_tokens : null
  return read === null && fresh === null ? null : { read: read ?? 0, fresh: fresh ?? 0 }
}

/** The main loop's stored state with each kept reading checked: a value of the wrong shape reads as none. */
export const normalizeMain = (stored: unknown): Main => {
  const m = fieldsOf(stored)
  const c = fieldsOf(m.cache)
  return {
    model: stringOr(m.model, ''),
    effort: stringOr(m.effort, ''),
    mode: stringOr(m.mode, ''),
    steps: numberOr(m.steps, 0),
    isRunning: m.isRunning === true,
    speed: speedOf(m.speed),
    cachePct: cachePctOf(m.cachePct),
    version: typeof m.version === 'string' ? storedText(m.version, CAP.version) : null,
    speedHistory: listOf<unknown>(m.speedHistory).filter(isCount).slice(-SPEED_HISTORY),
    cache: isCount(c.read) && isCount(c.fresh) ? { read: c.read, fresh: c.fresh } : null,
  }
}

export type WorkerPartition = {
  liveCount: number
  reviewCount: number
  completedCount: number
  visibleNative: AgentCard[]
  visibleExternal: ExternalCard[]
  visibleManaged: ManagedActivity[]
  hasAny: boolean
}

export const partitionWorkers = (
  cards: AgentCard[],
  external: ExternalCard[],
  managed: ManagedActivity[],
  opts: { viewed: string | null; expanded: string | null; completedOpen: boolean },
): WorkerPartition => {
  const liveNative: AgentCard[] = []
  const reviewNative: AgentCard[] = []
  const pinnedNative: AgentCard[] = []
  const completedNative: AgentCard[] = []

  for (const c of cards) {
    if (c.status === 'running') liveNative.push(c)
    else if (c.status === 'stale' || c.status === 'failed' || c.lastStop === 'max_tokens') reviewNative.push(c)
    else if (c.id === opts.viewed || c.id === opts.expanded) pinnedNative.push(c)
    else completedNative.push(c)
  }

  const activeExternal: ExternalCard[] = []
  const reviewExternal: ExternalCard[] = []
  const completedExternal: ExternalCard[] = []
  for (const c of external) {
    if (isLiveExternal(c)) activeExternal.push(c)
    else if (c.status === 'failed' || c.status === 'cancelled' || c.status === 'unknown') reviewExternal.push(c)
    else completedExternal.push(c)
  }

  const activeManaged: ManagedActivity[] = []
  const reviewManaged: ManagedActivity[] = []
  const completedManaged: ManagedActivity[] = []
  for (const c of managed) {
    if (c.status === 'live' || c.status === 'cancel-requested' || c.status === 'starting') activeManaged.push(c)
    else if (c.status === 'failed' || c.status === 'unavailable') reviewManaged.push(c)
    else completedManaged.push(c)
  }

  const liveCount = liveNative.length + activeExternal.length + activeManaged.length
  const reviewCount = reviewNative.length + reviewExternal.length + reviewManaged.length
  const completedCount = completedNative.length + completedExternal.length + completedManaged.length

  const orderedVisible = [...pinnedNative, ...liveNative, ...reviewNative, ...(opts.completedOpen ? [...completedNative].reverse() : [])]
  const visibleNative = opts.viewed
    ? [...orderedVisible.filter(c => c.id === opts.viewed), ...orderedVisible.filter(c => c.id !== opts.viewed)]
    : orderedVisible
  const visibleExternal = [...activeExternal, ...reviewExternal, ...(opts.completedOpen ? [...completedExternal].reverse() : [])]
  const visibleManaged = [...activeManaged, ...reviewManaged, ...(opts.completedOpen ? [...completedManaged].reverse() : [])]
  const hasAny = cards.length > 0 || external.length > 0 || managed.length > 0 || opts.viewed !== null

  return { liveCount, reviewCount, completedCount, visibleNative, visibleExternal, visibleManaged, hasAny }
}

/** A card after one of its model requests: its context is the latest step's whole input; output adds up. */
export const applyStep = (c: AgentCard, s: { model: string; usage: StepUsage; stopReason: string | null }): AgentCard => {
  const u = s.usage ?? {}
  const ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  return {
    ...c,
    model: c.model || s.model,
    steps: c.steps + 1,
    ctx: ctx > 0 ? ctx : c.ctx,
    out: c.out + (u.output_tokens ?? 0),
    lastStop: s.stopReason,
  }
}

/** The most tool calls a card counts; past it the count holds. */
export const TOOL_COUNT_CAP = 99_999

export const noteTool = (c: AgentCard, n: ToolNote): AgentCard => ({
  ...c,
  tools: [...c.tools, n].slice(-3),
  toolCount: Math.min(TOOL_COUNT_CAP, (Number.isFinite(c.toolCount) ? Math.max(0, Math.floor(c.toolCount)) : 0) + 1),
})

export const stepLoop = (loops: Loop[], id: string, at: number): Loop[] => {
  const found = loops.find(l => l.id === id)
  const next = found
    ? loops.map(l => (l === found ? { ...l, steps: l.steps + 1, lastAt: at } : l))
    : [...loops, { id, steps: 1, firstAt: at, lastAt: at, isDone: false }]
  return next.slice(-60)
}

export const LOOP_ACTIVE_MS = 15_000
export const isLoopActive = (l: Loop, now: number) => !l.isDone && now - l.lastAt < LOOP_ACTIVE_MS

/** A worker in the tree: its id and the id of the worker it was spawned from, if any. */
export type TreeNode = { id: string; parentId: string | null }
export type TreeRow<T> = { item: T; depth: number; branch: string }

/**
 * Workers as a tree: each root in the order given, each child under its parent in the order given, at any
 * depth. A worker whose parent is not in the list is a root; a cycle is broken where it closes. `branch` is
 * the mark drawn before the name: empty for a root, else one column of `│ ` or blanks per open ancestor
 * and `├ ` or `└ ` for the worker itself.
 */
export const workerTree = <T extends TreeNode>(items: readonly T[]): TreeRow<T>[] => {
  const ids = new Set(items.map(i => i.id))
  const children = new Map<string, T[]>()
  const roots: T[] = []
  for (const i of items) {
    if (i.parentId !== null && i.parentId !== i.id && ids.has(i.parentId)) children.set(i.parentId, [...(children.get(i.parentId) ?? []), i])
    else roots.push(i)
  }
  const out: TreeRow<T>[] = []
  const seen = new Set<string>()
  const walk = (i: T, depth: number, rails: string, isLast: boolean) => {
    if (seen.has(i.id)) return
    seen.add(i.id)
    out.push({ item: i, depth, branch: depth === 0 ? '' : rails + (isLast ? '└ ' : '├ ') })
    const kids = (children.get(i.id) ?? []).filter(k => !seen.has(k.id))
    const next = depth === 0 ? '' : rails + (isLast ? '  ' : '│ ')
    kids.forEach((k, n) => walk(k, depth + 1, next, n === kids.length - 1))
  }
  roots.forEach(r => walk(r, 0, '', true))
  // Workers left unvisited sit only on a cycle: each is drawn as a root, so none is lost.
  for (const i of items) if (!seen.has(i.id)) walk(i, 0, '', true)
  return out
}

export type Span = { startedAt: number | null; endedAt: number | null }
export type LaneCells = { before: number; bar: number; after: number }

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * Each worker's lane on one axis of `width` cells from the earliest known start to `now`, from kept times
 * only: a running lane reaches the right edge, an ended one stops at its end, and a worker whose start is
 * unknown gets no lane (null), not a guess. Every lane is at least one cell.
 */
export const laneSpans = (spans: readonly Span[], now: number, width: number): (LaneCells | null)[] => {
  const w = Math.max(1, Math.floor(width))
  const starts = spans.map(s => s.startedAt).filter(isTime)
  const axisStart = Math.min(...starts, now)
  const axis = Math.max(1, now - axisStart)
  const cell = (t: number) => Math.min(w, Math.max(0, ((t - axisStart) / axis) * w))
  return spans.map(s => {
    if (!isTime(s.startedAt)) return null
    const from = Math.min(w - 1, Math.floor(cell(s.startedAt)))
    const to = isTime(s.endedAt) ? Math.max(from + 1, Math.ceil(cell(Math.max(s.endedAt, s.startedAt)))) : w
    return { before: from, bar: to - from, after: w - to }
  })
}

// ---------------------------------------------------------------- use: skills and MCP

/** How many skill names and how many MCP server names USE keeps, the most recently used last. */
export const USE_CAP = 20
/** How many of the engine's servers USE keeps. */
export const SERVERS_CAP = 30
const SERVER_STATES = new Set<string>(['connected', 'pending', 'failed', 'needs-auth', 'disabled'])

/** The server an MCP tool's name names (`mcp__claude_ai_Gmail__create_draft` → `claude_ai_Gmail`); null for any other tool. */
export const mcpServerOf = (tool: string): string | null => /^mcp__(.+?)__./.exec(tool)?.[1] ?? null

/** A use list with `name` counted once more and moved last; past the cap the least recently used drops. */
export const countUse = <K extends 'name' | 'server'>(list: readonly ({ [P in K]: SafeText } & { count: number })[], key: K, name: SafeText) => {
  const found = list.find(x => x[key] === name)
  const rest = list.filter(x => x !== found)
  return [...rest, { [key]: name, count: (found?.count ?? 0) + 1 } as { [P in K]: SafeText } & { count: number }].slice(-USE_CAP)
}

/**
 * The engine's server list as USE keeps it: each name and scope masked and capped, an unknown state left out,
 * the list capped; null when the engine serves none. `masked` counts what the masking hid.
 */
export const serversOf = (raw: unknown): { servers: Use['servers']; masked: number } => {
  if (!Array.isArray(raw)) return { servers: null, masked: 0 }
  let masked = 0
  const servers: NonNullable<Use['servers']> = []
  for (const s of raw.slice(0, SERVERS_CAP)) {
    if (!isObject(s) || typeof s.state !== 'string' || !SERVER_STATES.has(s.state)) continue
    const name = kept(s.name, CAP.name)
    const scope = kept(s.scope, CAP.scope)
    masked += name.masked + scope.masked
    servers.push({ name: name.text, scope: scope.text, state: s.state as ServerState })
  }
  return { servers, masked }
}

const useRows = <K extends 'name' | 'server'>(stored: unknown, key: K) =>
  listOf<unknown>(stored)
    .filter((x): x is Record<string, unknown> => isObject(x) && typeof x[key] === 'string' && isCount(x.count))
    .map(x => ({ [key]: storedText(x[key], CAP.name), count: x.count as number }) as { [P in K]: SafeText } & { count: number })
    .slice(-USE_CAP)

/** Stored USE with each row checked: a row of the wrong shape is left out, a list of the wrong shape is empty. */
export const normalizeUse = (stored: unknown): Use => {
  const u = fieldsOf(stored)
  const servers = Array.isArray(u.servers)
    ? listOf<unknown>(u.servers)
        .filter((s): s is Record<string, unknown> => isObject(s) && typeof s.name === 'string' && typeof s.scope === 'string' && typeof s.state === 'string' && SERVER_STATES.has(s.state))
        .map(s => ({ name: storedText(s.name, CAP.name), scope: storedText(s.scope, CAP.scope), state: s.state as ServerState }))
        .slice(0, SERVERS_CAP)
    : null
  return { skills: useRows(u.skills, 'name'), mcp: useRows(u.mcp, 'server'), servers }
}

/** A card's title row: the task in the agent's own words, the type only when there is none. */
export const cardTitle = (c: AgentCard): SafeText => c.description || c.type

// `prompt.submit` origin kinds the engine queues itself; a person's own (composer, bridge, sdk, a
// Slack ping), a plugin's, and any kind not named here read as typed.
const ENGINE_TURNS = new Map<string, string>([
  ['task-notification', 'message delivered'],
  ['peer', 'message delivered'],
  ['peer-send-message', 'message delivered'],
  ['projects-relay', 'message delivered'],
  ['coordinator', 'message delivered'],
  ['channel', 'message delivered'],
  ['observer', 'message delivered'],
  ['observer-activity', 'message delivered'],
  ['scheduled-trigger', 'scheduled task'],
])

export const isEngineTurn = (source: string | undefined): source is string => source !== undefined && ENGINE_TURNS.has(source)

const promptKey = (text: string) => {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

const PENDING_MAX = 32
const TYPED_MAX = 4096

/** Keyed by prompt text: prompt.submit carries no turn id for an idle session, and turn.start carries only the text. */
export const promptSources = () => {
  const pending = new Map<number, string>()
  let typed: Set<number> | 'overflowed' = new Set()
  return {
    submit(text: string, source: string | undefined) {
      const key = promptKey(text)
      if (isEngineTurn(source)) {
        pending.set(key, source)
        if (pending.size > PENDING_MAX) pending.delete(pending.keys().next().value as number)
      } else if (typed !== 'overflowed' && !typed.has(key)) {
        if (typed.size < TYPED_MAX) typed.add(key)
        else typed = 'overflowed'
      }
    },
    start(text: string) {
      const key = promptKey(text)
      const source = pending.get(key)
      pending.delete(key)
      return typed === 'overflowed' || typed.has(key) ? undefined : source
    },
  }
}

export const promptLine = (text: string, source: string | undefined): { who: string; text: string } => {
  const engine = source === undefined ? undefined : ENGINE_TURNS.get(source)
  return engine ? { who: 'engine', text: engine } : { who: 'you', text: `new turn · ${plural([...text].length, 'char')}` }
}

/** An external run still working: running, or handed off to the background with no end seen (V4). */
export const isLiveExternal = (c: { status: string; endedAt: number | null }) => c.status === 'running' || (c.status === 'handed-off' && c.endedAt === null)

export const elapsedOf = (c: AgentCard, now: number) => (c.endedAt ?? now) - c.spawnedAt

type Held = { main?: Main; use?: Use; todos?: Todo[]; log: LogLine[]; agents: AgentCard[]; external?: ExternalState; gate: Gate; view: View }

export const textFields = (h: Held): { path: string; length: number }[] =>
  [
    ['main.version', h.main?.version ?? ''] as const,
    ...(h.todos ?? []).map((t, i) => [`todos.${i}.text`, t.text] as const),
    ...(h.use?.skills ?? []).map((s, i) => [`use.skills.${i}.name`, s.name] as const),
    ...(h.use?.mcp ?? []).map((s, i) => [`use.mcp.${i}.server`, s.server] as const),
    ...(h.use?.servers ?? []).flatMap((s, i) => [[`use.servers.${i}.name`, s.name], [`use.servers.${i}.scope`, s.scope]] as const),
    ...h.log.flatMap((l, i) => [[`log.${i}.who`, l.who], [`log.${i}.text`, l.text]] as const),
    ...h.agents.flatMap((c, i) => [
      [`agents.${i}.type`, c.type] as const,
      [`agents.${i}.description`, c.description] as const,
      [`agents.${i}.parentId`, c.parentId ?? ''] as const,
      ...c.tools.map((n, j) => [`agents.${i}.tools.${j}.text`, n.text] as const),
    ]),
    ...(h.external?.cards ?? []).flatMap((c, i) => [[`external.cards.${i}.id`, c.id], [`external.cards.${i}.taskId`, c.taskId ?? '']] as const),
    ...(h.external?.notices ?? []).flatMap((n, i) => [[`external.notices.${i}.id`, n.id], [`external.notices.${i}.taskId`, n.taskId]] as const),
    ...h.gate.recent.flatMap((c, i) => [
      [`gate.recent.${i}.detail`, c.detail] as const,
      ...(c.verdict === 'deny' && c.by !== 'refused' ? [[`gate.recent.${i}.cause`, c.cause] as const] : []),
    ]),
    ...h.gate.grants.map((g, i) => [`gate.grants.${i}.detail`, g.detail] as const),
    ['view.viewDeny', h.view.viewDeny ?? ''] as const,
  ]
    .filter(([, text]) => text.length > 0)
    .map(([path, text]) => ({ path, length: text.length }))
