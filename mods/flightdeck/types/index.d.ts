/** Text that went through scrub() in hooks/hygiene.ts; the same brand, restated because a contract imports nothing. */
export type SafeText = string & { readonly __safe: true }

export type Hygiene = { masked: number; rejected: number }

export type Bucket = 'file' | 'shell' | 'other'

export type Refuser = 'person' | 'dontAsk' | 'hook'

export type Main = {
  model: string
  effort: string
  mode: string
  steps: number
  isRunning: boolean
  /** The main loop's last answered request: time to its first piece of response, and output tokens
   *  per second over the whole request, that wait included. Null until one is measured, absent in older state. */
  speed?: { ttftMs: number; tokPerS: number | null } | null
  /** Fraction (0-100) of the last main-loop request's input tokens served from cache. */
  cachePct?: number | null
  /** The engine's version as `$.session.version()` gave it at session start, masked and capped; null until read. */
  version: SafeText | null
  /** Output tokens per second of the main loop's last measured requests, oldest first, capped. Numbers only. */
  speedHistory: number[]
  /** The last main-loop request's input tokens read from cache and sent new; null when the engine gave neither. */
  cache: { read: number; fresh: number } | null
}

export type Usage = {
  pct: number | null
  tokens: number | null
  window: number
  costUsd: number | null
  /** `resetsAt`: when the window resets, in ms since the epoch; null when the API gave no time,
   *  absent in state saved before it was kept. */
  limits: { kind: string; pct: number; resetsAt?: number | null }[]
  compactions: number
  lastCompactAt: number | null
}

export type CheckBase = {
  /** The call's tool_use_id; a refusal's id is its call's. */
  id: string
  bucket: Bucket
  detail: SafeText
  /** The loop the call ran in; null for the main loop. */
  agentId: string | null
  at: number
}

/**
 * rule: core allowed it. granted: allowed because you approved it here. cleared: asked, then ran.
 * ask: put to the decider, pending; `approvable` when the ask was plain and its identity is held, `isJudged` when
 * the decider is auto mode's classifier, so nothing waits on the person.
 * deny by rule, hook or policy: core refused it; `cause` names the rule or hook. deny refused: asked,
 * then refused; approvable only in the `epoch` (the memory generation) that holds its identity and only
 * when the refuser is not a hook. `refuser` is null when the loop's end settled it, with no sentence to read.
 */
export type Check =
  | (CheckBase & { verdict: 'rule' | 'cleared' | 'granted' })
  | (CheckBase & { verdict: 'ask'; approvable: boolean; isJudged?: true })
  | (CheckBase & { verdict: 'deny'; by: 'rule' | 'hook' | 'policy'; cause: SafeText })
  | (CheckBase & { verdict: 'deny'; by: 'refused'; refuser: Refuser | null; approvable: boolean; epoch: string; retriedAt: number | null; /** When it was refused; `at` is when it was asked. Absent in older state. */ refusedAt?: number })

export type Verdict = Check['verdict']

export type Tally = Record<Verdict, number>

/** One approval, as drawn: the refusal it came from and what you saw. The call itself is never kept. */
export type Grant = { denialId: string; bucket: Bucket; detail: SafeText; at: number; uses: number; epoch: string }

export type Gate = { recent: Check[]; totals: Record<Bucket, Tally>; grants: Grant[] }

export type ToolNote = { text: SafeText; isError: boolean }

export type AgentCard = {
  id: string
  type: SafeText
  model: string
  description: SafeText
  status: string
  spawnedAt: number
  endedAt: number | null
  /** The card it was spawned from, by id; null for the main loop's spawns, a parent no card holds, and state older than this field. */
  parentId: string | null
  /** How long its loop ran, from its turn.complete. */
  durationMs: number | null
  /** The agent's context now: input + cache read + cache write of its latest step. */
  ctx: number
  /** Output tokens summed over its steps. */
  out: number
  steps: number
  lastStop: string | null
  tools: ToolNote[]
  /** Tool calls it made, counted where its last few are noted; capped. 0 for state older than this field. */
  toolCount: number
}

/** A model loop whose id matches no card: a workflow agent, a compaction or a memory fork. */
export type ExternalProvider = 'codex' | 'pi' | 'hermes' | 'grok'
export type ExternalStatus = 'running' | 'handed-off' | 'completed' | 'failed' | 'cancelled' | 'unknown'
export type ExternalCard = {
  kind: 'external'
  id: SafeText
  taskId: SafeText | null
  provider: ExternalProvider
  status: ExternalStatus
  sequence: number
  startedAt: number
  endedAt: number | null
}
export type ExternalNotice = { id: SafeText; taskId: SafeText; status: 'completed' | 'failed' | 'cancelled'; at: number }
export type ExternalState = { cards: ExternalCard[]; notices: ExternalNotice[] }

export type Loop = { id: string; steps: number; firstAt: number; lastAt: number; isDone: boolean }

export type LogLine = {
  at: number
  who: SafeText
  text: SafeText
  agentId: string | null
  kind: 'info' | 'error' | 'done'
}

export type Turn = {
  edits: number
  errorStreak: number
  errors: number
  startedAt: number
  costAtStart: number | null
}

export type Receipt = {
  durationMs: number
  agents: number
  edits: number
  errors: number
  costDelta: number | null
  reason: string
}

/** One todo: `isActive` on at most one, never on a done one. Text masked and capped at 200. */
export type Todo = { id: string; text: SafeText; isDone: boolean; isActive?: boolean }

export type ServerState = 'connected' | 'pending' | 'failed' | 'needs-auth' | 'disabled'

/**
 * USE: which skills and MCP servers this session used, by name and count, the most recently used last and
 * capped; and the engine's server list as it last stood, masked. `servers` is null when the engine serves none.
 * Names only: no arguments, prompts or results.
 */
export type Use = {
  skills: { name: SafeText; count: number }[]
  mcp: { server: SafeText; count: number }[]
  servers: { name: SafeText; scope: SafeText; state: ServerState }[] | null
}

export type Controls = { gateVisible: boolean | null; logVisible?: boolean | null; intervention: boolean }

/** The `layout` option (V3): `auto` picks by the seat; `open`, `tabs` and `strip` force tall, short and the strip. */
export type Layout = 'auto' | 'open' | 'tabs' | 'strip'

/**
 * `expanded`: the card whose summary shows because Claude Code would not show its transcript, and why.
 * `armed`: the refusal your last approve press picked; only a press on that same row approves.
 */
export type View = {
  expanded: string | null
  viewDeny: SafeText | null
  gateOpen: Bucket | 'denied' | null
  /** When the person last pressed one of GATE's list Buttons (V4). */
  gateOpenAt?: number | null
  layout: Layout | null
  armed: string | null
  gateExpanded?: boolean
  completedOpen?: boolean
  /** The section tab the person last pressed, and when (V4); null before any press. */
  tab?: 'todo' | 'gate' | 'agents' | 'use' | 'log' | null
  tabAt?: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'flightdeck': {
      meta: { schemaVersion: number }
      main: Main
      usage: Usage
      gate: Gate
      agents: AgentCard[]
      external: ExternalState
      controls: Controls
      loops: Loop[]
      log: LogLine[]
      turn: Turn
      receipt: Receipt | null
      view: View
      use: Use
      todos: Todo[]
      /** The highest todo id number given out since the last reset, 0 to 9999: an id is never used again (V15). */
      todoLast: number
      /** Retired with the advisor in schema 8: the migration from 7 writes null over what was kept here. */
      architect: null
      roster: null
      hygiene: Hygiene
    }
  }
}
