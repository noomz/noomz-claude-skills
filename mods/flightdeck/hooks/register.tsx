import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiPressArgument } from 'claude-code'

import type { AgentCard, Bucket, Check, Controls, ExternalState, Gate, Layout, LogLine, Loop, Main, Receipt, Refuser, Todo, Turn, Usage, Use, View } from '../types'
import { TODO_DESCRIPTION, TODO_SCHEMA, applyTodo, describeTodos, lastTodoId, normalizeTodos, parseTodo, tickTodo, todoText, todoToolDescription } from './todos'
import type { AppliedTodo, TodoChange } from './todos'
import { EMPTY_EXTERNAL, abortExternal, externalId, externalNotice, externalProvider, finishExternal, normalizeExternal, noticeExternal, startExternal } from './external'
import { MANAGED_LIMIT, MANAGED_LINE_CAP, advanceManaged, failManaged, finishManaged, identifyManaged, managedArgv, managedHeader, managedLabel, managedPhase, managedPrompt, requestCancelManaged, startManaged } from './managed'
import type { ManagedActivity } from './managed'
import { scrub } from './hygiene'
import { forgetStoredText } from './stored'
import { lifetime } from './lifetime'
import type { Lifetime, Live } from './lifetime'
import { modeMemory } from './mode'
import type { ModeMemory } from './mode'
import { MIN_COLUMNS, STRIP_ROWS, layoutOption, pickSize, stripRows } from './layout'
import { stripLines } from './strip'
import type { StripWorker } from './strip'
import { fitLine, rowsHeight, topRows } from './stats'
import { LOG_ROWS, gateListOf, gateRows, gateTrigger, logRowsOf, pickTab, refusalTrigger, tabRow, todoRows, useRows, workerRows, workersTrigger } from './sections'
import type { Attention, Row, Seg, StatSize, Tone } from './stats'
import type { Hygiene, SafeText, Scrubbed } from './hygiene'
import {
  CAP,
  DEFAULT_CONTROLS,
  DEFAULT_GATE,
  DEFAULT_HYGIENE,
  DEFAULT_MAIN,
  DEFAULT_TURN,
  DEFAULT_USAGE,
  DEFAULT_VIEW,
  EDIT_TOOLS,
  SCHEMA_VERSION,
  isCurrentSchema,
  isMigratableSchema,
  afterCall,
  applyStep,
  bucketOf,
  cachePctOf,
  cacheReadPct,
  cacheCountsOf,
  countUse,
  mcpServerOf,
  normalizeUse,
  serversOf,
  DEFAULT_USE,
  normalizeMain,
  pushSpeed,
  checkOf,
  denyCause,
  cardTitle,
  kept,
  fmtClock,
  fmtDuration,
  fmtTimer,
  fmtResetIn,
  plural,
  gateSummary,
  limitLabel,
  limitOf,
  listOf,
  normalizeCard,
  normalizeCards,
  normalizeControls,
  normalizeGate,
  normalizeHygiene,
  normalizeLog,
  normalizeLoops,
  normalizeReceipt,
  normalizeTurn,
  normalizeUsage,
  normalizeView,
  noteTool,
  PALETTES,
  parseConfig,
  partitionWorkers,
  prettyModel,
  promptLine,
  promptSources,
  gateIn,
  receiptOf,
  reconcileStale,
  isLiveExternal,
  parentIdOf,
  recordCheck,
  refuserOf,
  pendingAsks,
  settleCheck,
  shorten,
  stepSpeed,
  stepLoop,
  textFields,
  subjectLine,
  toolDetail,
  takeBackCheck,
} from './core'
import type { Config, Panel, Settle } from './core'
import { approve, askSubject, DENIED_ROWS, denialRows, gateAttention, grantMemory, grantedVerdict, isJudged, keepGrants, markOf, markRetried, resetGate, retryPlan, retryText, unmarkRetried, useGrant } from './grants'
import type { Approval, DenialRow, GrantMemory, Moment } from './grants'

const PANE = 'flightdeck'
const TODO_TOOL = 'mcp__flightdeck__todo'
// What every tool.call carries beside the model's own input.
const CALL_KEYS = new Set(['tool', 'tool_use_id', 'agentId', 'consent'])
const TITLE = 'Flightdeck'
const PANE_COLUMNS = 66
const REFUSER_LABEL: Record<Refuser, string> = { person: 'you', dontAsk: 'dontAsk', hook: 'hook' }


// ---------------------------------------------------------------- state

const meta = atom({ plugin: 'flightdeck', key: 'meta' } as const, { schemaVersion: 0 })
const main = atom({ plugin: 'flightdeck', key: 'main' } as const, DEFAULT_MAIN)
const usage = atom({ plugin: 'flightdeck', key: 'usage' } as const, DEFAULT_USAGE)
// Retired with the advisor: read by nothing, kept declared so the migration can write null over them.
const retiredArchitect = atom({ plugin: 'flightdeck', key: 'architect' } as const, null)
const retiredRoster = atom({ plugin: 'flightdeck', key: 'roster' } as const, null)
const gate = atom({ plugin: 'flightdeck', key: 'gate' } as const, DEFAULT_GATE)
const agents = atom({ plugin: 'flightdeck', key: 'agents' } as const, [])
const external = atom({ plugin: 'flightdeck', key: 'external' } as const, EMPTY_EXTERNAL)
const controls = atom({ plugin: 'flightdeck', key: 'controls' } as const, DEFAULT_CONTROLS)
const loops = atom({ plugin: 'flightdeck', key: 'loops' } as const, [])
const log = atom({ plugin: 'flightdeck', key: 'log' } as const, [])
const turn = atom({ plugin: 'flightdeck', key: 'turn' } as const, DEFAULT_TURN)
const receipt = atom({ plugin: 'flightdeck', key: 'receipt' } as const, null)
const view = atom({ plugin: 'flightdeck', key: 'view' } as const, DEFAULT_VIEW)
const hygiene = atom({ plugin: 'flightdeck', key: 'hygiene' } as const, DEFAULT_HYGIENE)
const use = atom({ plugin: 'flightdeck', key: 'use' } as const, DEFAULT_USE)
const todos = atom({ plugin: 'flightdeck', key: 'todos' } as const, [])
const todoLast = atom({ plugin: 'flightdeck', key: 'todoLast' } as const, 0)

/**
 * The change of a write that a reset may overtake: once one has, it changes nothing (V36). Callers ask `isLive`
 * before the write too: a hook reads state as of one moment (B36), so after a reset it may still be handed the old
 * text. The loader wants each atom named in its own `update` call, so this wraps only the change.
 */
const whileLive = <T,>(isLive: Live, change: (value: T) => T) => (value: T): T => (isLive() ? change(value) : value)

// Every read goes through these, so a value saved under an older shape still reads.
async function getMain($: EngineInterface): Promise<Main> {
  return normalizeMain(await read($, main))
}
async function getUsage($: EngineInterface): Promise<Usage> {
  return normalizeUsage(await read($, usage))
}
async function getGate($: EngineInterface): Promise<Gate> {
  return normalizeGate(await read($, gate))
}
async function getCards($: EngineInterface): Promise<AgentCard[]> {
  return normalizeCards(await read($, agents))
}
/** Reads the roster only while a card is running or stale; answers whether a card changed. */
async function checkStale($: EngineInterface): Promise<boolean> {
  const cards = await getCards($)
  if (!cards.some(c => c.status === 'running' || c.status === 'stale')) return false
  const roster = await $.agent.list().catch(() => null)
  if (roster === null) return false
  let isChanged = false
  await update($, agents, list => {
    const before = normalizeCards(list)
    const after = reconcileStale(before, roster, cards)
    isChanged = after !== before
    return after
  })
  return isChanged
}

async function getExternal($: EngineInterface): Promise<ExternalState> {
  return normalizeExternal(await read($, external))
}
async function getControls($: EngineInterface): Promise<Controls> {
  return normalizeControls(await read($, controls))
}
async function getLoops($: EngineInterface): Promise<Loop[]> {
  return normalizeLoops(await read($, loops))
}
async function getLog($: EngineInterface): Promise<LogLine[]> {
  return normalizeLog(await read($, log))
}
async function getTurn($: EngineInterface): Promise<Turn> {
  return normalizeTurn(await read($, turn))
}
async function getReceipt($: EngineInterface): Promise<Receipt | null> {
  return normalizeReceipt(await read($, receipt))
}
async function getView($: EngineInterface): Promise<View> {
  return normalizeView(await read($, view))
}
async function getTodos($: EngineInterface): Promise<Todo[]> {
  return normalizeTodos(await read($, todos))
}
/** One change to the todo list, from the tool, the command or a Button: applied to the list as stored, or refused whole. */
async function changeTodos($: EngineInterface, isLive: Live, change: TodoChange, masked: number): Promise<AppliedTodo> {
  const before = await getTodos($)
  // Tried first, so a refused change uses up no ids.
  const trial = applyTodo(before, change, lastTodoId(await read($, todoLast), before))
  if (!trial.ok) return trial
  // The ids are taken before the list is written: two changes at once never share one, and a removal never frees one (V15).
  let last = 0
  if (change.add?.length || change.remove?.length) {
    if (isLive()) await update($, todoLast, whileLive(isLive, n => {
      last = lastTodoId(n, before)
      return last + (change.add?.length ?? 0)
    }))
  }
  const overtaken: AppliedTodo = { ok: false, error: 'Flightdeck was reset meanwhile, so this change was not kept.' }
  let outcome: AppliedTodo = overtaken
  if (isLive()) await update($, todos, whileLive(isLive, list => {
    outcome = applyTodo(normalizeTodos(list), change, last)
    return outcome.ok ? outcome.todos : normalizeTodos(list)
  }))
  // A reset that won the write emptied what this change had been applied to.
  if (!isLive()) return overtaken
  // The model reads the list in the tool's description, so every change asks for it again (V15).
  if (outcome.ok) $.ui.invalidate('tool.describe')
  if (outcome.ok) await tallyCount($, isLive, masked)
  return outcome
}
/** The tool `todo`: only the main loop may change the list; the input is narrowed before anything is applied. */
async function answerTodo($: EngineInterface, isLive: Live, e: { agentId?: string }) {
  if (e.agentId !== undefined) return { deny: 'Only the main conversation changes the todo list.' }
  const input = Object.fromEntries(Object.entries(e).filter(([k]) => !CALL_KEYS.has(k)))
  const parsed = parseTodo(input)
  if (!parsed.ok) return { deny: parsed.error }
  const outcome = await changeTodos($, isLive, parsed.change, parsed.masked)
  return outcome.ok ? { result: describeTodos(outcome.todos) } : { deny: outcome.error }
}
async function getUse($: EngineInterface): Promise<Use> {
  return normalizeUse(await read($, use))
}
async function getHygiene($: EngineInterface): Promise<Hygiene> {
  return normalizeHygiene(await read($, hygiene))
}

async function audit($: EngineInterface, endedSessionId: string | null) {
  const [m, u, td, l, a, x, g, v, h] = await Promise.all([getMain($), getUse($), getTodos($), getLog($), getCards($), getExternal($), getGate($), getView($), getHygiene($)])
  const fields = textFields({ main: m, use: u, todos: td, log: l, agents: a, external: x, gate: g, view: v })
  const rows = new Map<string, string[]>()
  for (const f of fields) {
    const [key = '', ...rest] = f.path.split('.')
    rows.set(key, [...(rows.get(key) ?? []), `${rest.join('.')} ${f.length}`])
  }
  $.ui.log(`flightdeck audit · ${plural(fields.length, 'stored text field')} · ${h.masked} masked · lengths in UTF-16 units`)
  if (endedSessionId !== null) $.ui.log(`session: ended ID ${endedSessionId.length}`)
  for (const [key, entries] of rows) $.ui.log(`${key}: ${entries.join(', ')}`)
}

async function resetUnlessCurrentSchema($: EngineInterface, life: Lifetime, memory: GrantMemory) {
  const stored = await read($, meta)
  if (isCurrentSchema(stored)) return
  if (isMigratableSchema(stored)) await migrateFrom7($)
  else await discardState($, life, memory)
}

// Schema 7 kept the advisor's consults, advice, roster and log lines. The version is stamped last, so a migration
// that stops partway runs again at the next start.
async function migrateFrom7($: EngineInterface) {
  await update($, retiredArchitect, () => null)
  await update($, retiredRoster, () => null)
  // The normalizers drop the advisor's own fields with every other key this build does not know.
  await update($, view, x => normalizeView(x))
  await update($, turn, x => normalizeTurn(x))
  // Before the normalizer, which reads any kind it does not know as info (V14).
  await update($, log, list => normalizeLog(listOf<{ kind?: unknown } | null>(list).filter(l => l?.kind !== 'consult')))
  await update($, main, m => normalizeMain(m))
  await update($, agents, list => normalizeCards(list))
  await update($, use, x => normalizeUse(x))
  await update($, todos, x => normalizeTodos(x))
  const kept = await getTodos($)
  await update($, todoLast, n => lastTodoId(n, kept))
  await update($, meta, () => ({ schemaVersion: SCHEMA_VERSION }))
}

async function tallyCount($: EngineInterface, isLive: Live, masked: number) {
  if (masked > 0 && isLive()) await update($, hygiene, whileLive(isLive, h => ({ ...normalizeHygiene(h), masked: normalizeHygiene(h).masked + masked })))
}

async function tally($: EngineInterface, isLive: Live, ...found: Scrubbed[]) {
  await tallyCount($, isLive, found.reduce((n, f) => n + f.masked, 0))
}

async function scrubAndTally($: EngineInterface, isLive: Live, raw: unknown, cap: number): Promise<SafeText> {
  const s = scrub(raw, cap)
  await tally($, isLive, s)
  return s.text
}

/** One log line; `isLive` from when what it tells of began, so no line of a session outlives its reset (V36). */
async function say($: EngineInterface, isLive: Live, who: string, text: string, kind: LogLine['kind'] = 'info', agentId: string | null = null) {
  const [at, w, t] = await Promise.all([$.clock.now(), scrubAndTally($, isLive, who, CAP.who), scrubAndTally($, isLive, text, CAP.line)])
  const line: LogLine = { at, who: w, text: t, kind, agentId }
  if (isLive()) await update($, log, whileLive(isLive, list => [...normalizeLog(list), line].slice(-60)))
  return line
}

async function unsay($: EngineInterface, line: LogLine) {
  await update($, log, list => normalizeLog(list).filter(l => !(l.at === line.at && l.who === line.who && l.text === line.text && l.agentId === line.agentId)))
}

async function refreshStatus($: EngineInterface, cfg: Config) {
  if (!cfg.statusLine) return $.ui.status(undefined)
  const [u, g, cards] = await Promise.all([getUsage($), getGate($), getCards($)])
  const running = cards.filter(c => c.status === 'running').length
  const s = gateSummary(g)
  const parts = [
    u.pct !== null ? `ctx ${Math.round(u.pct)}%` : null,
    cards.length > 0 ? `agents ${running}/${cards.length}` : null,
    s.deny > 0 ? `denied ${s.deny}` : null,
  ]
  // Only fields with something to say; with none, no status entry at all.
  const shown = parts.filter(Boolean)
  $.ui.status(shown.length > 0 ? shown.join(' · ') : undefined)
}

async function whoIs($: EngineInterface, agentId: string | undefined) {
  if (!agentId) return 'main'
  const card = (await getCards($)).find(c => c.id === agentId)
  return card ? shorten(cardTitle(card), 14) : 'agent'
}

async function openPane($: EngineInterface) {
  // columns apply when docked beside the transcript, rows when seated inline above the prompt.
  return $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS, rows: STRIP_ROWS })
}

async function resetSession($: EngineInterface, life: Lifetime, memory: GrantMemory) {
  life.end()
  await update($, meta, () => ({ schemaVersion: SCHEMA_VERSION }))
  // The model, mode and engine version describe the host, not the session, so they outlive a reset.
  await update($, main, m => {
    const x = normalizeMain(m)
    return { ...DEFAULT_MAIN, model: x.model, mode: x.mode, version: x.version }
  })
  await update($, retiredArchitect, () => null)
  await update($, gate, g => resetGate(normalizeGate(g), memory.epoch, memory.isHeld))
  await update($, agents, () => [])
  await update($, external, () => EMPTY_EXTERNAL)
  await update($, loops, () => [])
  await update($, log, () => [])
  await update($, turn, () => DEFAULT_TURN)
  await update($, receipt, () => null)
  await update($, view, () => DEFAULT_VIEW)
  await update($, retiredRoster, () => null)
  await update($, hygiene, () => DEFAULT_HYGIENE)
  // The server list is the host's, not the session's: a reset clears the counts and keeps it.
  await update($, use, x => ({ ...DEFAULT_USE, servers: normalizeUse(x).servers }))
  await update($, todoLast, () => 0)
  await update($, todos, () => [])
  $.ui.invalidate('tool.describe')
  // The context gauge waits for the next measurement rather than showing the pre-clear fill.
  await update($, usage, x => ({ ...normalizeUsage(x), pct: null, tokens: null }))
  // Last: the updates above read the old state once more.
  forgetStoredText()
}

/** The engine's server list kept as USE draws it; read at session start and on each change the engine raises. */
async function keepServers($: EngineInterface, isLive: Live, raw: unknown) {
  const { servers, masked } = serversOf(raw)
  await tallyCount($, isLive, masked)
  await update($, use, x => ({ ...normalizeUse(x), servers }))
}

/** The engine's version, read once per session start; a host that cannot answer keeps none. */
async function keepVersion($: EngineInterface, isLive: Live) {
  const v = await $.session.version().catch(() => null)
  const version = v && typeof v.version === 'string' && v.version !== '' ? await scrubAndTally($, isLive, v.version, CAP.version) : null
  await update($, main, m => ({ ...normalizeMain(m), version }))
}

/** The permission mode in the engine's own state, as it stood when this hook began; null when it cannot be read. */
async function engineMode($: EngineInterface) {
  const mode = (await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => null))?.value
  return typeof mode === 'string' && mode !== '' ? mode : null
}

/**
 * What the engine knows about the host and the session, read afresh: its version, the server list, the permission
 * mode and the usage. At a start, and after a swap, which empties `$.state` and may raise no start (V34).
 */
async function readHost($: EngineInterface, isLive: Live, heard: ModeMemory, modeSince: number) {
  await keepVersion($, isLive)
  const servers = await $.state.get({ plugin: 'engine', key: 'servers' }).catch(() => null)
  await keepServers($, isLive, servers?.value)
  // No mode event fires at startup, so the mode the session starts in is read (V32).
  const mode = await engineMode($)
  if (mode !== null) heard.loaded(mode, modeSince)
  await keepMode($, heard)
  // A host without usage (headless, an SDK host, a session not yet bound) just goes without it.
  const u = await $.session.usage().catch(() => null)
  if (u) {
    await update($, usage, x => ({
      ...normalizeUsage(x),
      pct: u.context.percent ?? null,
      tokens: u.context.tokens ?? null,
      window: u.context.window,
      costUsd: u.cost?.usd ?? null,
      limits: u.rateLimits.map(limitOf),
    }))
  }
}

async function discardState($: EngineInterface, life: Lifetime, memory: GrantMemory) {
  await resetSession($, life, memory)
  await update($, main, () => DEFAULT_MAIN)
  await update($, usage, () => DEFAULT_USAGE)
}

/** The session's cost read fresh, not from the last measurement: the receipt subtracts two of these. */
async function costNow($: EngineInterface): Promise<number | null> {
  const u = await $.session.usage().catch(() => null)
  return u?.cost?.usd ?? null
}

/** Keeps the mode for the pane. It writes what is heard by the time it lands, so a late write brings back no older mode. */
async function keepMode($: EngineInterface, heard: ModeMemory) {
  await update($, main, x => {
    const m = normalizeMain(x)
    const mode = heard.mode()
    return mode === null || m.mode === mode ? m : { ...m, mode }
  })
}

/** Takes off GATE every grant the memory no longer holds, as it stands when the write lands (V38). */
async function clearForgotten($: EngineInterface, memory: GrantMemory) {
  await update($, gate, g => keepGrants(normalizeGate(g), memory.isHeld))
}

async function forgetSession($: EngineInterface, memory: GrantMemory) {
  memory.reset()
  await clearForgotten($, memory)
}

async function settleCalls($: EngineInterface, memory: GrantMemory, ids: readonly string[], ran: { didRun: true } | { didRun: false; refuser: Refuser | null }) {
  // What memory holds is settled before the first await: a reset meanwhile must not date these calls to the new epoch.
  const held = ids.map(id => ({ id, isHeld: memory.settle(id, ran.didRun), epoch: memory.epoch }))
  const at = await $.clock.now()
  const settled = (g: Gate) => held.reduce((x, { id, ...h }) => settleCheck(x, id, ran.didRun ? ran : { ...ran, ...h, at }), g)
  const g0 = await getGate($)
  if (settled(g0) === g0) return false
  await update($, gate, g => settled(normalizeGate(g)))
  return true
}

/** Puts the grant on GATE, then lets it act; `asOf` is the press, which `forget all` or a reset since ends (V38, B58). */
async function approveDenial($: EngineInterface, isLive: Live, memory: GrantMemory, row: DenialRow, asOf: Moment, enabled: () => boolean) {
  const { id, detail } = row.check
  const refuse = (why: string) => say($, isLive, 'gate', `${why} · ${detail}`, 'error')
  if (!enabled() || !memory.holds(id, memory.now())) return refuse('cannot approve, call forgotten')
  // Approvals were forgotten since the press, or another press is writing this same one.
  if (!memory.beginApproval(id, asOf)) return refuse('not approvable now')
  let approval: Approval | null = null
  try {
    const at = await $.clock.now()
    let isShown = false
    await update($, gate, g => {
      const stored = normalizeGate(g)
      isShown = false
      // Overtaken: a grant of this refusal may be a newer press's by now, so it is left alone.
      if (!enabled() || !memory.holds(id, asOf)) return stored
      // A grant left by an approval forgotten since, its clear still on the way, does not stand for this one.
      const before = keepGrants(stored, x => x !== id || memory.acts(x))
      const after = approve(before, id, at, asOf.epoch)
      isShown = after !== before
      return after
    })
    if (isShown && enabled()) approval = memory.approve(id, asOf)
  } finally {
    memory.endApproval(id, asOf)
  }
  if (approval === null) {
    await clearForgotten($, memory)
    return refuse('not approvable now')
  }
  const line = await say($, isLive, 'gate', `approved for this session · ${detail}`)
  if (!memory.isGranted(approval)) await unsay($, line)
}

async function pressApprove($: EngineInterface, isLive: Live, memory: GrantMemory, row: DenialRow, enabled: () => boolean) {
  if (!enabled()) return
  // Before the first await: the press counts from here, whatever is still being written.
  const asOf = memory.now()
  const id = row.check.id
  let isArmed = false
  await update($, view, x => {
    const v = normalizeView(x)
    isArmed = v.armed === id
    return { ...v, armed: isArmed ? null : id }
  })
  if (!enabled()) return
  if (isArmed) return approveDenial($, isLive, memory, row, asOf, enabled)
  await say($, isLive, 'gate', `press again to approve · ${row.check.detail}`)
}

async function retryDenial($: EngineInterface, isLive: Live, memory: GrantMemory, row: DenialRow, enabled: () => boolean) {
  if (!enabled()) return
  const epoch = memory.epoch
  const agentId = row.check.agentId
  const status = agentId === null ? undefined : (await $.agent.list()).find(a => a.id === agentId)?.status
  if (!enabled() || epoch !== memory.epoch) return
  const plan = retryPlan(row, status)
  if (plan.kind === 'none') return say($, isLive, 'gate', `no retry, ${plan.why} · ${row.check.detail}`, 'error')
  const at = await $.clock.now()
  let isMarked = false
  await update($, gate, g => {
    const before = normalizeGate(g)
    const after = enabled() && epoch === memory.epoch ? markRetried(before, row.check.id, at, epoch) : before
    isMarked = after !== before
    return after
  })
  if (!isMarked) return
  const undo = async (why: string) => {
    await update($, gate, g => unmarkRetried(normalizeGate(g), row.check.id, at))
    await say($, isLive, 'gate', `retry not delivered, press again · ${why}`, 'error', row.check.agentId)
  }
  // Read after the last await: an approval forgotten meanwhile is not told to the model.
  const line = memory.approvedLine(row.check.id)
  if (!enabled() || epoch !== memory.epoch || line === null) return undo(row.check.detail)
  const text = retryText(line)
  if (plan.kind === 'main') {
    // It resolves only when that turn starts; a press must return well before.
    void $.prompt.submit({ text }).catch(() => undo(row.check.detail))
    return say($, isLive, 'gate', `retry queued for main · ${row.check.detail}`)
  }
  const sent = await $.session.send({ to: { agentId: plan.agentId }, text }).catch(() => ({ isDelivered: false as const, reason: 'send failed' }))
  if (!sent.isDelivered) return undo(sent.reason)
  await say($, isLive, 'gate', `${plan.resumes ? 'retry resumes agent' : 'retry sent'} · ${row.check.detail}`, 'info', plan.agentId)
}

async function forgetGrants($: EngineInterface, isLive: Live, memory: GrantMemory) {
  memory.forgetGrants()
  await clearForgotten($, memory)
  await say($, isLive, 'gate', 'approvals forgotten')
}

async function toggleView($: EngineInterface, isLive: Live, id: string, viewed: string | null) {
  if (viewed === id) {
    await $.ui.view({})
    return
  }
  if (viewed === null && (await getView($)).expanded === id) {
    await update($, view, x => ({ ...normalizeView(x), expanded: null, viewDeny: null }))
    return
  }
  const shown = await $.ui.view({ agentId: id })
  const viewDeny = shown.deny === undefined ? null : await scrubAndTally($, isLive, shown.deny, CAP.viewDeny)
  if (isLive()) await update($, view, whileLive(isLive, x => ({ ...normalizeView(x), expanded: viewDeny === null ? null : id, viewDeny })))
}

// ---------------------------------------------------------------- hooks

// One snapshot of everything a Pane draw reads, taken once per draw.
async function loadDeck($: EngineInterface) {
  const [m, u, g, cards, x, control, lp, lines, t, r, v, hy, td, use_, now] = await Promise.all([
    getMain($),
    getUsage($),
    getGate($),
    getCards($),
    getExternal($),
    getControls($),
    getLoops($),
    getLog($),
    getTurn($),
    getReceipt($),
    getView($),
    getHygiene($),
    getTodos($),
    getUse($),
    $.clock.now(),
  ])
  return { main: m, usage: u, gate: g, cards, external: x, controls: control, loops: lp, log: lines, turn: t, receipt: r, view: v, hygiene: hy, todos: td, use: use_, now }
}
type Deck = Awaited<ReturnType<typeof loadDeck>>
type Els = ReturnType<EngineInterface['ui']['resolve']>
type SectionCtx = {
  cfg: Config
  C: (typeof PALETTES)[keyof typeof PALETTES]
  memory: GrantMemory
  /** Whether no reset has come since this pane was drawn (V36). */
  isLive: Live
  enabled: () => boolean
  managed: ManagedActivity[]
  viewed: string | null
  isFocused: boolean | undefined
  surface: string
  /** The masked current session id, null when unknown or ended. */
  sessionId: string | null
  /** A copy outcome still in its moment, else null. */
  notice: Attention | null
  copyId: (surface: UiPressArgument['surface']) => void
  addTodo: () => void
}

/** How long a copy outcome stays on the attention row. */
const NOTICE_MS = 3000
/** The fewest rows a section under a tab should get before the stats shrink to one row each. */
const SECTION_MIN = 4
/** The most rows a section other than GATE takes under a tab. */
const SECTION_MAX = 20

/** The current session id, masked; null when the host has none or still answers the ended one (V6). */
async function currentSessionId($: EngineInterface, endedSessionId: string | null): Promise<string | null> {
  const id = scrub(await $.session.id().catch(() => ''), CAP.sessionId).text
  return id && id !== endedSessionId ? id : null
}

/**
 * Copies the current session id to the surface the press came from, under the stale-id rule of
 * `/flightdeck id`, and says how it went on the attention row for a moment (V6).
 */
async function copySessionId(
  $: EngineInterface,
  surface: UiPressArgument['surface'],
  endedSessionId: string | null,
  show: (next: Attention | null, prev?: Attention) => void,
) {
  const id = await currentSessionId($, endedSessionId)
  const copied = id !== null ? await $.ui.copy({ text: id, surface }).catch(() => ({ isCopied: false as const })) : null
  const n: Attention =
    copied === null
      ? { text: 'session id unavailable', tone: 'warn', review: false }
      : copied.isCopied
        ? { text: 'session id copied', tone: 'good', review: false }
        : { text: 'could not copy the session id', tone: 'warn', review: false }
  flash($, n, show)
}

/** Shows a notice on the attention row for a moment, then clears it unless another took its place. */
function flash($: EngineInterface, n: Attention, show: (next: Attention | null, prev?: Attention) => void) {
  show(n)
  $.ui.invalidate('ui.render')
  $.clock.after(NOTICE_MS, () => {
    show(null, n)
    $.ui.invalidate('ui.render')
  })
}

/** The add Button: starts `/flightdeck todo ` in an empty prompt box; a draft is never replaced (V15). */
async function addTodoPress($: EngineInterface, show: (next: Attention | null, prev?: Attention) => void) {
  const box = await $.prompt.read().catch(() => null)
  if (box !== null && box.text.trim() !== '') return flash($, { text: 'the prompt holds a draft · run /flightdeck todo <text>', tone: 'warn', review: false }, show)
  const filled = await $.prompt.fill({ text: '/flightdeck todo ' }).catch(() => ({ isFilled: false }))
  if (!filled.isFilled) flash($, { text: 'no prompt box here · run /flightdeck todo <text>', tone: 'warn', review: false }, show)
}

/** The tick Button: done if open, open again if done; the same state write as the command. */
async function tickTodoPress($: EngineInterface, isLive: Live, id: string) {
  if (isLive()) await update($, todos, whileLive(isLive, x => tickTodo(normalizeTodos(x), id)))
  $.ui.invalidate('tool.describe')
}

/** A tab press keeps the pick and its time (V4): a view-state write, never one made while drawing. */
async function pickTabPress($: EngineInterface, tab: Panel) {
  const at = await $.clock.now()
  await update($, view, x => ({ ...normalizeView(x), tab, tabAt: at }))
}

/** The attention row's review Button: the refusals in GATE, picked as a tab press would. */
async function reviewGatePress($: EngineInterface) {
  const at = await $.clock.now()
  await update($, view, x => ({ ...normalizeView(x), tab: 'gate' as const, tabAt: at, gateOpen: null }))
}

// The section draws, built from one deck. Each takes its width; the Pane handler lays them out.
function sections($: EngineInterface, els: Els, deck: Deck, ctx: SectionCtx) {
  const { Box, Text, Button } = els
  const hasClient = 'Client' in els
  const { cfg, C, memory, isLive, viewed, managed: managedAll } = ctx
  const { main: m, usage: u, gate: stored, cards, external: x, controls: control, loops: lp, log: lines, turn: t, receipt: r, view: v, hygiene: hy, todos: td, use: used, now } = deck
  const g = gateIn(stored, m.mode)
  const modelName = prettyModel(m.model)
  const cachePct = cachePctOf(m.cachePct)
  const part = partitionWorkers(cards, x.cards, managedAll, { viewed, expanded: v.expanded, completedOpen: Boolean(v.completedOpen) })
  const s = gateSummary(g)
  const att = gateAttention(g, memory.epoch, control.intervention)
  const gateAllowed = control.gateVisible !== false && (control.gateVisible === true || cfg.panels.includes('gate'))
  const logShown = control.logVisible ?? cfg.panels.includes('log')
  // The other-loops row is the last row of WORKERS (V24).
  const showLoops = cfg.panels.includes('agents') && lp.length > 0
  /** The sections a person can see, in the `panels` order; WORKERS is a tab even before any worker. */
  // GATE and LOG asked for by `/flightdeck gate show` and `log show` are among them, last, though `panels` leaves them out (V36, B46, B56).
  const panels = [...new Set<Panel>([...cfg.panels, 'gate', 'log'])]
  const tabsShown = panels.filter(p => (p === 'gate' ? gateAllowed : p === 'log' ? logShown : true))
  const openShown = tabsShown.filter(p => p !== 'agents' || part.hasAny || showLoops)
  const denied = denialRows(g, DENIED_ROWS, memory.epoch)
  const gateAt = gateAllowed ? gateTrigger(g, denied, control.intervention) : null
  // Under a tab an ask opens GATE and so takes a list's place; in tall only what the refusals can act on does (V4).
  let isGateTabbed = false
  const gateList = (x: View) => gateListOf(x.gateOpen, x.gateOpenAt, isGateTabbed ? gateAt : refusalTrigger(denied, control.intervention))
  const drawnTab = pickTab({ shown: tabsShown, tab: v.tab, tabAt: v.tabAt, gateAt, workersAt: workersTrigger(cards, x.cards, managedAll) })
  const decider = m.mode === 'auto' ? 'classifier' : 'you'

  // A start time of 0 is unknown (state saved before it was recorded): no clock, not decades.
  const clock = (key: string, since: number, endAt: number | null, color: string) =>
    since <= 0 ? (
      <Text color={color}>—</Text>
    ) : hasClient ? (
      <els.Client key={key} module="./elapsed.tsx" props={{ since, now, endAt, color }} />
    ) : (
      <Text color={color}>{fmtTimer((endAt ?? now) - since)}</Text>
    )

  const hairline = (w: number) => <Text color={C.faint}>{'─'.repeat(Math.max(1, w))}</Text>


  const attentionParts = [
    att.pending > 0 ? `${att.pending} pending` : null,
    att.approvable > 0 ? `${att.approvable} approvable` : null,
    att.approved > 0 ? `${att.approved} approved` : null,
    att.denied > 0 ? `${att.denied} denied` : null,
  ].filter((p): p is string => p !== null)
  const tone = (t: Tone) => ({ accent: C.main, text: C.text, dim: C.dim, faint: C.faint, good: C.gate, amber: C.amber, warn: C.warn, agent: C.agent })[t]
  /** The gate's notice; `review` only where GATE is not the section drawn. */
  const gateNotice = (review: boolean): Attention | null =>
    gateAllowed && att.hasActionable ? { text: `! ${attentionParts.join(' · ')}`, tone: att.pending > 0 ? 'amber' : 'warn', review } : null
  /** Opens a list, or closes it when it is the one drawn: a stored list that gave way opens on the first press. */
  const toggleGate = async (to: Bucket | 'denied') => {
    const at = await $.clock.now()
    await update($, view, x => {
      const cur = normalizeView(x)
      return { ...cur, gateOpen: gateList(cur) === to ? null : to, gateOpenAt: at }
    })
  }
  // Every Button a row names by its press key, mapped to what it does.
  const onPress = (key: string, p: UiPressArgument) => {
    if (key === 'copy-id') return ctx.copyId(p.surface)
    if (key === 'gate-review') return reviewGatePress($)
    if (key === 'todo-add') return cfg.todoEdits ? ctx.addTodo() : undefined
    if (key === 'gate-forget') return forgetGrants($, isLive, memory)
    if (key === 'gate-denied') return toggleGate('denied')
    if (key === 'gate-file' || key === 'gate-shell' || key === 'gate-other') return toggleGate(key.slice(5) as Bucket)
    if (key.startsWith('tab-')) return pickTabPress($, key.slice(4) as Panel)
    if (key === 'toggle-completed') return toggleCompleted()
    if (key === 'view-main') return $.ui.view({})
    if (key.startsWith('card-')) return toggleView($, isLive, key.slice(5), viewed)
    if (key.startsWith('stale-')) {
      const card = cards.find(c => c.id === key.slice(6))
      return card ? dismissStale(card) : undefined
    }
    if (key.startsWith('todo-')) return cfg.todoEdits ? tickTodoPress($, isLive, key.slice(5)) : undefined
    // Two rows can share a call id; the row a Button acts on is the one whose status draws it (V10).
    const approveRow = denied.find(r => key === `ok-${r.check.id}` && r.status === 'approvable')
    if (approveRow) return pressApprove($, isLive, memory, approveRow, () => ctx.enabled())
    const retryRow = denied.find(r => key === `re-${r.check.id}` && r.status === 'approved')
    if (retryRow) return retryDenial($, isLive, memory, retryRow, () => ctx.enabled())
  }
  // Runs of plain text share one Text; a Button or a clock stands alone.
  const runs = (key: string, segs: Seg[]) => {
    const out: JSX.Element[] = []
    let plain: Seg[] = []
    const flush = () => {
      if (plain.length === 0) return
      const group = plain
      out.push(
        <Text key={`${key}-t${out.length}`} wrap="truncate">
          {group.map((s, i) => (
            <Text key={String(i)} color={tone(s.tone)} bold={s.bold}>
              {s.text}
            </Text>
          ))}
        </Text>,
      )
      plain = []
    }
    for (const s of segs) {
      if (s.press === undefined && s.since === undefined) {
        plain.push(s)
        continue
      }
      flush()
      const pressKey = s.press
      if (pressKey !== undefined)
        out.push(
          <Button key={pressKey} plain label={s.text} hotkey={s.hotkey} onPress={p => onPress(pressKey, p)}>
            <Text color={tone(s.tone)} bold={s.bold}>
              {s.text}
            </Text>
          </Button>,
        )
      // A row can hold several clocks (the strip's WORKERS): each is keyed by its place in the row.
      else if (s.since !== undefined) out.push(<Box key={`${key}-clock${out.length}`} flexShrink={0}>{clock(`${key}-clock${out.length}`, s.since, null, tone(s.tone))}</Box>)
    }
    flush()
    return out
  }
  const lineBox = (key: string, w: number, left: Seg[], right: Seg[]) => (
    <Box key={key} justifyContent="space-between" width={w}>
      <Box flexShrink={1}>{left.length > 0 ? runs(`${key}-l`, left) : <Text> </Text>}</Box>
      {right.length > 0 ? (
        <Box flexShrink={0} marginLeft={1}>
          {runs(`${key}-r`, right)}
        </Box>
      ) : null}
    </Box>
  )
  const drawRow = (row: Row, w: number) => {
    if (row.kind === 'blank') return <Text key={row.key}> </Text>
    if (row.kind === 'rule') return <Box key={row.key}>{hairline(w)}</Box>
    if (row.kind === 'wrap')
      return (
        <Box key={row.key} width={w}>
          <Text wrap="wrap" color={tone(row.tone)}>
            {row.text}
          </Text>
        </Box>
      )
    if (row.kind === 'line') {
      const f = fitLine(row.left, row.right, w)
      return lineBox(row.key, w, f.left, f.right)
    }
    const cw = Math.max(1, Math.floor((w - 2) / 2))
    const [a, b] = row.cells.map(c => fitLine(c.left, c.right, cw))
    return (
      <Box key={row.key} columnGap={2} width={w}>
        {lineBox(`${row.key}-a`, cw, a!.left, a!.right)}
        {lineBox(`${row.key}-b`, cw, b!.left, b!.right)}
      </Box>
    )
  }
  const topInput = (review: boolean) => ({ main: m, usage: u, turn: t, receipt: r, masked: hy.masked, now, sessionId: ctx.sessionId, attention: ctx.notice ?? gateNotice(review) })
  /** The top block and stats (I.top, I.stats): fixed rows for the size, ending in the rule. */
  const topBlock = (w: number, size: StatSize, review = false) => (
    <Box key="top" flexDirection="column" width={w}>
      {topRows(size, w, topInput(review)).map(row => drawRow(row, w))}
    </Box>
  )
  const topCount = (w: number, size: StatSize) => topRows(size, w, topInput(false)).length
  const rowsBox = (key: string, rows: Row[], w: number) => (
    <Box key={key} flexDirection="column" width={w}>
      {rows.map(row => drawRow(row, w))}
    </Box>
  )


  const gateSection = (w: number, labelled: boolean, maxRows?: number) => {
    isGateTabbed = !labelled
    return gateRows(
      {
        gate: g,
        rows: denied,
        open: gateList(v),
        armed: v.armed,
        intervention: control.intervention,
        liveGrants: att.liveGrants,
        decider,
        gateLabel: cfg.gateLabel,
        lineOf: id => memory.lineOf(id),
        agentOf: id => {
          const card = cards.find(c => c.id === id)
          return card ? cardTitle(card) : null
        },
      },
      w,
      labelled,
      maxRows,
    )
  }

  const dismissStale = async (card: AgentCard) => {
    const asked = await getCards($)
    const latest = await $.agent.list().catch(() => null)
    // A roster that cannot be read confirms nothing: the card stays, and stays stale (V26).
    if (latest === null) return
    const isThis = (c: AgentCard) => c.id === card.id && c.spawnedAt === card.spawnedAt
    await update($, agents, list => reconcileStale(normalizeCards(list), latest, asked).filter(c => !isThis(c) || c.status !== 'stale'))
    await refreshStatus($, cfg)
  }
  const toggleCompleted = () =>
    update($, view, x => {
      const cur = normalizeView(x)
      return { ...cur, completedOpen: !cur.completedOpen }
    })


  const todoSection = (w: number, labelled: boolean, maxRows?: number) => todoRows(td, w, labelled, maxRows, cfg.todoEdits)
  const useSection = () => useRows(used)
  const logSection = (n: number, labelled: boolean) => logRowsOf(lines, n, labelled, viewed)
  const tabCounts = { todo: td.filter(x => !x.isDone).length, gate: att.pending + att.approvable, agents: part.liveCount }
  /** WORKERS (V11, V12, V24): the tree on one timeline, the detail row and the other-loops row, cut to `maxRows` under a tab. */
  const workersSection = (w: number, labelled: boolean, maxRows?: number) =>
    workerRows(
      {
        native: part.visibleNative,
        external: part.visibleExternal,
        managed: part.visibleManaged,
        live: part.liveCount,
        review: part.reviewCount,
        completed: part.completedCount,
        completedOpen: Boolean(v.completedOpen),
        viewed,
        expanded: v.expanded,
        viewDeny: v.viewDeny,
        cards,
        loops: lp,
        now,
      },
      w,
      labelled,
      maxRows,
    )

  /** The strip (V3): at most five rows from the same deck; its attention row draws no review Button, as no section is drawn. */
  const stripSection = (w: number, n: number) => {
    const isLive = (c: { status: string; endedAt?: number | null }) => c.status === 'running'
    const live: StripWorker[] = [
      ...cards.filter(isLive).map(c => ({ name: String(cardTitle(c)), tone: 'good' as Tone, since: c.spawnedAt > 0 ? c.spawnedAt : null, at: c.spawnedAt })),
      ...x.cards.filter(isLiveExternal).map(c => ({ name: c.provider, tone: 'good' as Tone, since: c.startedAt > 0 ? c.startedAt : null, at: c.startedAt })),
      ...managedAll.filter(c => c.endedAt === null).map(c => ({ name: c.provider, tone: 'good' as Tone, since: c.startedAt > 0 ? c.startedAt : null, at: c.startedAt })),
    ]
      .sort((a, b) => b.at - a.at)
      .map(({ at: _, ...w }) => w)
    const active = td.find(t => t.isActive && !t.isDone)
    const last = lines.at(-1)
    return stripLines(
      {
        ...topInput(false),
        model: m.model,
        viewed,
        todos: { done: td.filter(t => t.isDone).length, total: td.length, active: active ? String(active.text) : null },
        workers: live,
        idle: cards.length + x.cards.length + managedAll.length - live.length,
        stale: cards.filter(c => c.status === 'stale').length,
        gate: gateAllowed ? { denied: s.deny, pending: att.pending, approvable: att.approvable } : null,
        use: { skills: used.skills.length, servers: used.servers === null ? null : used.servers.filter(v => v.state === 'connected').length },
        isLogShown: logShown,
        logLine: last ? `${last.who} ${last.text}` : null,
      },
      w,
      n,
    )
  }

  return {
    topBlock, topCount, rowsBox, tabsShown, openShown, drawnTab, tabCounts, liveGrants: att.liveGrants, gateSection, todoSection, useSection, logSection, workersSection, stripSection,
  }
}

export const register: Register = (on, options) => {
  const cfg = parseConfig(options)
  const C = PALETTES[cfg.palette]
  const memory = grantMemory()
  const life = lifetime()
  let endedSessionId: string | null = null
  let sessionId: string | null = null
  let notice: Attention | null = null
  let externalSequence = 0
  let interventionEnabled = true
  // The person's switches as last given, noted before any write: a load or a command's late write puts these back,
  // never an older one (V36, B50).
  const switched: Partial<Controls> = {}
  const withSwitched = (c: Controls): Controls => ({ ...c, ...switched })
  const heardMode = modeMemory()
  let managedEnabled = false
  let managedEpoch = 0
  let managedSequence = 0
  const managedRuns = new Map<string, { activity: ManagedActivity; stop: () => void }>()
  // Live runs first, oldest first, then finished runs newest first: a row budget never hides a running child behind history.
  const managedView = (): ManagedActivity[] => {
    const all = [...managedRuns.values()].map(run => run.activity)
    const byStart = (a: ManagedActivity, b: ManagedActivity) => a.startedAt - b.startedAt || a.spawnKey.localeCompare(b.spawnKey)
    return [...all.filter(a => a.endedAt === null).sort(byStart), ...all.filter(a => a.endedAt !== null).sort(byStart).reverse()]
  }
  const stopManaged = () => {
    managedEpoch += 1
    for (const run of managedRuns.values()) run.stop()
    managedRuns.clear()
  }

  on('session.start', async ($, e, next) => {
    const modeSince = heardMode.now()
    await $.command.register({
      name: 'flightdeck',
      description: 'Flightdeck dashboard, session id, gate and log controls, todos, reset, audit, and layout',
      argumentHint: '[open|close|id|todo <text>|reset|audit|layout|gate|log|intervention]',
    })
    await resetUnlessCurrentSchema($, life, memory)
    sessionId = await currentSessionId($, endedSessionId)
    await readHost($, life.begin(), heardMode, modeSince)
    await update($, external, state => {
      const cards = normalizeExternal(state).cards.map(c => (c.status === 'running' ? { ...c, status: 'unknown' as const } : c))
      return { cards, notices: [] }
    })
    await forgetSession($, memory)
    interventionEnabled = withSwitched(await getControls($)).intervention
    // After the reset and grant work above, and never able to skip it: a host that cannot take the tool
    // starts without it.
    await $.tool.register({ name: 'todo', description: TODO_DESCRIPTION, inputSchema: TODO_SCHEMA }).catch(() => undefined)
    if (cfg.openOnStart) void openPane($).catch(() => undefined)
    await checkStale($)
    await refreshStatus($, cfg)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    endedSessionId = scrub(e.sessionId, CAP.sessionId).text
    sessionId = null
    stopManaged()
    $.ui.invalidate('ui.render')
    await forgetSession($, memory)
    if (e.reason === 'clear' || e.reason === 'resume') {
      await resetSession($, life, memory)
      await refreshStatus($, cfg)
    }
    return next(e)
  })

  // A /clear raises no session.start and leaves `$.state` empty, so once the new conversation is bound the id and
  // what the engine knows are read again (V6, V34). The controls are the person's, not the session's: they carry over.
  on('session.load', async ($, e, next) => {
    const modeSince = heardMode.now()
    const held = await getControls($)
    const loaded = await next(e)
    sessionId = await currentSessionId($, endedSessionId)
    const now = await update($, controls, () => withSwitched(held))
    interventionEnabled = withSwitched(now).intervention
    await resetUnlessCurrentSchema($, life, memory)
    await readHost($, life.begin(), heardMode, modeSince)
    await refreshStatus($, cfg)
    $.ui.invalidate('ui.render')
    return loaded
  })

  on('command.run', { command: 'flightdeck' }, async ($, e) => {
    const isLive = life.begin()
    const [verb = 'open', arg = ''] = e.args.trim().split(/\s+/)
    if (verb === 'todo') {
      const kept = todoText(e.args.trim().slice('todo'.length).trim())
      if (kept === null) return { text: describeTodos(await getTodos($)) }
      if (!cfg.todoEdits) return { text: 'Todo edits are off: the model keeps the list. Turn on todoEdits in /plugin to add your own.' }
      const outcome = await changeTodos($, isLive, { add: [kept.text] }, kept.masked)
      return { text: outcome.ok ? `Todo added: ${outcome.todos[outcome.todos.length - 1]?.id ?? ''}.` : `Todo not added: ${outcome.error}` }
    }
    if (verb === 'close') {
      await $.ui.close({ id: PANE })
      return { text: 'Flightdeck closed.' }
    }
    if (verb === 'id') {
      return { text: `Flightdeck session id: ${(await currentSessionId($, endedSessionId)) ?? 'unavailable'}` }
    }
    if (verb === 'gate' && (arg === 'show' || arg === 'hide')) {
      const show = arg === 'show'
      switched.gateVisible = show
      await update($, controls, c => withSwitched(normalizeControls(c)))
      await update($, view, x => {
        const cur = normalizeView(x)
        return show ? { ...cur, gateExpanded: true } : { ...cur, gateExpanded: false, gateOpen: null, armed: null }
      })
      return { text: `Flightdeck gate panel ${show ? 'shown' : 'hidden'}; native permissions unchanged.${show ? ' The strip draws GATE as counts only; its refusals show when the pane has room for sections.' : ''}` }
    }
    if (verb === 'log' && (arg === 'show' || arg === 'hide')) {
      const show = arg === 'show'
      switched.logVisible = show
      await update($, controls, c => withSwitched(normalizeControls(c)))
      return { text: `Flightdeck session log ${show ? 'shown' : 'hidden'}; bounded collection continues.${show ? ' The strip draws only the newest LOG line; the rest shows when the pane has room for sections.' : ''}` }
    }
    if (verb === 'intervention' && (arg === 'on' || arg === 'off')) {
      switched.intervention = arg === 'on'
      if (arg === 'off') {
        interventionEnabled = false
        await forgetSession($, memory)
      }
      await update($, controls, c => withSwitched(normalizeControls(c)))
      // As last switched, which may be off again by now.
      interventionEnabled = switched.intervention
      return { text: `Flightdeck approval and retry ${arg}; native permissions unchanged.` }
    }
    if (verb === 'reset') {
      stopManaged()
      $.ui.invalidate('ui.render')
      await forgetSession($, memory)
      await resetSession($, life, memory)
      await refreshStatus($, cfg)
      return { text: 'Flightdeck reset.' }
    }
    if (verb === 'managed') {
      if (arg === 'off') {
        managedEnabled = false
        stopManaged()
        $.ui.invalidate('ui.render')
        return { text: 'Flightdeck managed activity off. Nothing was retained.' }
      }
      if (arg === 'on') {
        managedEnabled = true
        return { text: 'Flightdeck managed activity on. /flightdeck managed <prompt> starts one new pi-bolt session. Native permissions unchanged.' }
      }
      if (arg === 'cancel') {
        const live = [...managedRuns.values()].filter(run => run.activity.endedAt === null)
        for (const run of live) {
          run.activity = requestCancelManaged(run.activity, run.activity.spawnKey, await $.clock.now())
          run.stop()
        }
        if (live.length) $.ui.invalidate('ui.render')
        return { text: live.length ? 'Flightdeck managed cancel requested. No transcript is available.' : 'Flightdeck managed activity has nothing running.' }
      }
      if (!managedEnabled) return { text: 'Flightdeck managed is off. /flightdeck managed on enables one new pi-bolt session per command.' }
      const prompt = managedPrompt(e.args.trim().slice(verb.length))
      if (!prompt) return { text: 'Usage: /flightdeck managed <prompt>. The prompt must be one line of at most 4000 characters.' }
      // Read the clock first: the limit check, the reservation and the spawn below share one synchronous step.
      const epoch = managedEpoch
      const startedAt = await $.clock.now()
      if (!managedEnabled || epoch !== managedEpoch) return { text: 'Flightdeck managed pi-bolt unavailable: managed activity was turned off or reset. Nothing was launched.' }
      if ([...managedRuns.values()].filter(run => run.activity.endedAt === null).length >= MANAGED_LIMIT) return { text: 'Flightdeck managed activity unavailable: two sessions are already running.' }
      const spawnKey = `pi-bolt-${++managedSequence}`
      let activity = startManaged(spawnKey, startedAt)
      const child = $.process.spawn({ argv: managedArgv(prompt), input: '' })
      const stop = () => { void child.return({ code: null, signal: null }).catch(() => undefined) }
      managedRuns.set(spawnKey, { activity, stop })
      $.ui.invalidate('ui.render')
      let sawHeader = false
      let pending = ''
      let skipping = false
      const current = () => epoch === managedEpoch ? managedRuns.get(spawnKey) : undefined
      // A cancel writes the shared row; read it back before each transition so it is never overwritten.
      const latest = () => {
        const run = current()
        if (run) activity = run.activity
        return activity
      }
      const keep = (next: ManagedActivity) => {
        activity = next
        const run = current()
        if (run) {
          run.activity = next
          $.ui.invalidate('ui.render')
        }
      }
      const take = async (piece: string) => {
        if (skipping) {
          const newline = piece.indexOf('\n')
          if (newline === -1) return
          piece = piece.slice(newline + 1)
          skipping = false
        }
        pending += piece
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          if (!current() || latest().endedAt !== null) return
          const at = await $.clock.now()
          if (!sawHeader) {
            const header = managedHeader(line)
            sawHeader = true
            if (header) keep(identifyManaged(latest(), spawnKey, header.sessionId, at))
            else {
              // An ended row no longer counts toward the cap, so its process must end too.
              keep(failManaged(latest(), spawnKey, at))
              stop()
            }
          } else {
            const phase = managedPhase(line)
            if (phase) keep(advanceManaged(latest(), spawnKey, phase, at))
          }
        }
        if (pending.length > MANAGED_LINE_CAP) {
          pending = ''
          skipping = true
        }
      }
      try {
        for (;;) {
          const step = await child.next()
          if (step.done) {
            const at = await $.clock.now()
            if (current()) keep(finishManaged(latest(), spawnKey, step.value.code, step.value.signal, at))
            break
          }
          if (step.value.stream === 'stdout') await take(step.value.text)
        }
      } catch {
        const at = await $.clock.now()
        if (current()) keep(failManaged(latest(), spawnKey, at))
      }
      if (epoch !== managedEpoch || !current()) return { text: 'Flightdeck managed pi-bolt unavailable. No transcript is available.' }
      const finished = [...managedRuns.entries()].filter(([, run]) => run.activity.endedAt !== null)
      for (const [key] of finished.slice(0, Math.max(0, finished.length - 2))) managedRuns.delete(key)
      $.ui.invalidate('ui.render')
      return { text: `Flightdeck managed pi-bolt ${managedLabel(activity)}. No transcript is available.` }
    }
    if (verb === 'audit') {
      await audit($, endedSessionId)
      return {}
    }
    if (verb === 'layout') {
      const layout: Layout | null = arg === 'auto' || arg === 'open' || arg === 'tabs' || arg === 'strip' ? arg : null
      if (!layout) return { text: 'Usage: /flightdeck layout auto|open|tabs|strip' }
      await update($, view, v => ({ ...normalizeView(v), layout }))
      const opened = await openPane($)
      return { text: opened.isPlaced ? `Flightdeck layout: ${layout}.` : `Layout set to ${layout}; the pane is not shown yet: ${opened.reason}` }
    }
    const opened = await openPane($)
    if (!opened.isPlaced) return { text: `Flightdeck is not shown yet: ${opened.reason}` }
    return { text: 'Flightdeck opened. Focus it with ctrl+x tab; 1-8 inspect a worker, m returns to main, h completed workers; in tabs, t g w u l pick TODO, GATE, WORKERS, USE, LOG.' }
  })

  const sources = promptSources()
  // Not classic.UserPromptSubmit: a seated cc-plugin-sec-default skips user plugins on every classic event.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') {
      const notice = externalNotice(e.text, await $.clock.now())
      if (notice) await update($, external, state => noticeExternal(normalizeExternal(state), notice))
    }
    sources.submit(e.text, e.origin?.kind)
    return next(e)
  })

  // The permission mode as it changes: Shift+Tab, the model's plan-mode tools, a dialog's choice (V32).
  on('state.set', { plugin: 'engine', key: 'mode' }, async ($, e, next) => {
    // The engine raises this once the change has landed, and tells the next one when this hook ends: the mode is
    // noted first, and the pane's write is not waited for, or plan mode would wait behind it (B57).
    if (typeof e.value === 'string' && e.value !== '') {
      heardMode.changed(e.value)
      void keepMode($, heardMode).catch(() => undefined)
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    const isLive = life.begin()
    // TURN and the working mark are the main loop's; a subagent's start changes neither (V23).
    if (!e.agentId) {
      if (sessionId === null) sessionId = await currentSessionId($, endedSessionId)
      $.ui.invalidate('ui.render')
      const [now, cost] = await Promise.all([$.clock.now(), costNow($)])
      await update($, turn, () => ({ ...DEFAULT_TURN, startedAt: now, costAtStart: cost }))
      await update($, main, m => ({ ...normalizeMain(m), isRunning: true }))
      if (await checkStale($)) await refreshStatus($, cfg)
    }
    const source = sources.start(e.text)
    if (e.text) {
      const p = promptLine(e.text, source)
      await say($, isLive, p.who, p.text)
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const isLive = life.begin()
    // The main loop's model is known when its request starts; a long first request shouldn't read "—".
    if (!e.agentId) {
      await update($, main, m => {
        const x = normalizeMain(m)
        return { ...x, model: e.model, effort: String(e.effort ?? x.effort), steps: x.steps + 1 }
      })
      // Time the response as it passes: the first piece that is not the engine's envelope, then the
      // stop chunk. Two clock reads in the stream and nothing stored until it has ended.
      const sentAt = await $.clock.now()
      let firstAt: number | null = null
      let stopAt: number | null = null
      const s = next(e)
      // The loop above this hook owns a failed or abandoned request; this stream only watches it.
      s.result.catch(() => undefined)
      for await (const c of s) {
        if (c.kind === 'stop') stopAt = await $.clock.now()
        else if (firstAt === null && c.kind !== 'engine') firstAt = await $.clock.now()
        yield c
      }
      const result = await s.result
      const speed = result.usage && stopAt !== null ? stepSpeed(sentAt, firstAt, stopAt, result.usage.output_tokens) : null
      const cachePct = cacheReadPct(result.usage)
      const cache = cacheCountsOf(result.usage)
      // Speed and cache reuse are pane readings: failing to keep them must not fail the request.
      if (speed || result.usage !== undefined) {
        await update($, main, m => {
          const x = normalizeMain(m)
          return { ...x, ...(speed ? { speed, speedHistory: pushSpeed(x.speedHistory, speed.tokPerS) } : {}), cachePct, cache }
        }).catch(() => undefined)
      }
      return result
    }
    const result = yield* next(e)
    const id = e.agentId
    const cards = await getCards($)
    if (cards.some(c => c.id === id)) {
      const step = { model: e.model, usage: result.usage, stopReason: result.stopReason }
      await update($, agents, list => normalizeCards(list).map(c => (c.id === id ? applyStep(c, step) : c)))
      if (result.stopReason === 'max_tokens') await say($, isLive, await whoIs($, id), 'hit max_tokens', 'error', id)
    } else {
      const now = await $.clock.now()
      await update($, loops, l => stepLoop(normalizeLoops(l), id, now))
    }
    return result
  })

  on('session.measure', async ($, e, next) => {
    await update($, usage, x => ({
      ...normalizeUsage(x),
      pct: e.context.percent ?? null,
      tokens: e.context.tokens ?? null,
      window: e.context.window,
      costUsd: e.cost?.usd ?? null,
      limits: e.rateLimits.map(limitOf),
    }))
    const isStaleChanged = await checkStale($)
    if (isStaleChanged || e.changed.includes('context')) await refreshStatus($, cfg)
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const isLive = life.begin()
    const done = await next(e)
    if (!e.agentId && e.trigger !== 'precompute') {
      const now = await $.clock.now()
      await update($, usage, x => {
        const u = normalizeUsage(x)
        return { ...u, compactions: u.compactions + 1, lastCompactAt: now }
      })
      await say($, isLive, 'main', `context compacted (${e.trigger})`)
    }
    return done
  })

  on('tool.check', async ($, e, next) => {
    // Noted before the first await: nothing approved after the check began, or after a reset, allows it (V35).
    const asOf = memory.now()
    const isLive = life.begin()
    const verdict = await next(e)
    const [currentControls, currentMain, modeAtStart] = await Promise.all([getControls($), getMain($), engineMode($)])
    // Plan mode begun before this check is in the engine's state, though its event may still be on its way (B57); begun
    // since, it is heard. The pane's copy may still wait for its write (B39), and counts only while nothing was heard.
    const isPlan = () => modeAtStart === 'plan' || (heardMode.mode() ?? currentMain.mode) === 'plan'
    const enabled = interventionEnabled && currentControls.intervention
    const subject = enabled ? askSubject(verdict, e.tool, e.input, isPlan() ? 'plan' : '', e.approver) : null
    const approval = subject === null ? null : memory.allows(subject, asOf)
    // Who answers the ask, looked at again at each write: a mode change meanwhile puts it to the person, so it is the
    // classifier's only while the engine's mode and the one last heard, where known, are both auto (B60).
    const isForClassifier = () => {
      const modes = [modeAtStart, heardMode.mode() ?? currentMain.mode].filter(mode => mode)
      return modes.length > 0 && modes.every(mode => isJudged(verdict, e.tool, mode as string))
    }
    const detail = toolDetail(e.tool, e.input)
    const isCurrent = () => interventionEnabled && asOf.epoch === memory.epoch
    const isGrantLive = () => approval !== null && isCurrent() && memory.isGranted(approval)
    let approvalLine: LogLine | null = null
    if (e.tool_use_id) {
      const isHeld = subject !== null && approval === null
      if (isHeld) {
        const line = subjectLine(e.tool, e.input, markOf(subject))
        await tally($, isLive, line)
        if (isCurrent()) memory.hold(e.tool_use_id, subject, line.text)
      }
      const cause = kept(denyCause(verdict), CAP.cause)
      await tally($, isLive, detail, cause)
      const base = { id: e.tool_use_id, bucket: bucketOf(e.tool), detail: detail.text, agentId: e.agentId ?? null, at: await $.clock.now() }
      let check = checkOf(base, verdict, { isGranted: false, approvable: false, isJudged: isForClassifier(), cause: cause.text })
      if (isLive()) await update($, gate, whileLive(isLive, g => {
        const isGranted = isGrantLive()
        check = checkOf(base, verdict, { isGranted, approvable: isCurrent() && isHeld, isJudged: isForClassifier(), cause: cause.text })
        const recorded = recordCheck(normalizeGate(g), check)
        return isGranted && approval !== null ? useGrant(recorded, approval.denialId) : recorded
      }))
      if (isGrantLive()) approvalLine = await say($, isLive, 'gate', `allowed by your approval · ${check.detail}`, 'info', check.agentId)
      // The status line updates when the call settles; only a refusal ends here.
      if (check.verdict === 'deny') {
        await say($, isLive, 'gate', `denied by ${check.by} · ${check.detail}`, 'error', check.agentId)
        await refreshStatus($, cfg)
      }
    }
    if (approval === null || subject === null) return verdict
    // The awaits above leave time for the person to forget the approval or for plan mode to begin, so what
    // allows the call is looked at again here, and nothing is awaited between this and the answer (V35).
    if (isGrantLive() && !isPlan()) return grantedVerdict(detail.text)
    if (approvalLine !== null) await unsay($, approvalLine)
    if (e.tool_use_id) {
      // Asked like any other call now, so a refusal of it can be approved, except in plan mode.
      const line = subjectLine(e.tool, e.input, markOf(subject))
      await tally($, isLive, line)
      const isHeld = isCurrent() && !isPlan()
      if (isHeld) memory.hold(e.tool_use_id, subject, line.text)
      const callId = e.tool_use_id
      // The use goes back to the approval it was counted on, never to a later one of the same refusal.
      await update($, gate, g => takeBackCheck(normalizeGate(g), callId, memory.isGranted(approval) ? approval.denialId : null, isHeld && isCurrent(), isForClassifier()))
    }
    return verdict
  })

  on('tool.call', async ($, e, next) => {
    // Noted before the call runs: a reset meanwhile empties what is kept of it, and nothing is written after (V36).
    const isLive = life.begin()
    // The model's todo calls are answered here, before anything below counts or gates a call.
    if (String(e.tool) === TODO_TOOL) return answerTodo($, isLive, e)
    const provider = e.tool === 'Bash' ? externalProvider(e.command) : null
    const callId = provider ? externalId(e.tool_use_id) : null
    const startedAt = callId ? await $.clock.now() : 0
    const sequence = callId ? ++externalSequence : 0
    if (provider && callId) {
      if (isLive()) await update($, external, whileLive(isLive, state => startExternal(normalizeExternal(state), {
        kind: 'external', id: callId, taskId: null, provider, status: 'running', sequence, startedAt, endedAt: null,
      })))
    }
    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } catch (error) {
      if (callId) await update($, external, state => abortExternal(normalizeExternal(state), callId, sequence, startedAt))
      throw error
    }
    if (callId) {
      const result = ran.result
      const backgroundId = typeof result === 'object' && result !== null && 'backgroundTaskId' in result ? externalId(result.backgroundTaskId) : null
      const at = await $.clock.now()
      await update($, external, state => finishExternal(normalizeExternal(state), callId, sequence, startedAt, backgroundId, ran.isError === true || ran.deny !== undefined, at))
    }
    const refuser = refuserOf(e.tool, ran)
    const didRun = refuser === null
    const server = didRun ? mcpServerOf(e.tool) : null
    if (server !== null) {
      const name = await scrubAndTally($, isLive, server, CAP.name)
      if (isLive()) await update($, use, whileLive(isLive, x => {
        const u = normalizeUse(x)
        return { ...u, mcp: countUse(u.mcp, 'server', name) }
      }))
    }
    // Skills are counted from the Skill tool: a seated cc-plugin-sec-default skips skill.prompt for installed mods (B14).
    if (e.tool === 'Skill' && didRun && ran.isError !== true) {
      const name = await scrubAndTally($, isLive, e.skill, CAP.name)
      if (isLive()) await update($, use, whileLive(isLive, x => {
        const u = normalizeUse(x)
        return { ...u, skills: countUse(u.skills, 'name', name) }
      }))
    }
    const isSettled = await settleCalls($, memory, [e.tool_use_id], didRun ? { didRun } : { didRun, refuser })
    // The engine's mode state reports these too; what the call means counts only while that has named no mode (V32).
    if (!e.agentId && didRun && ran.isError !== true) {
      const meant = e.tool === 'EnterPlanMode' ? 'plan' : e.tool === 'ExitPlanMode' && heardMode.mode() === 'plan' ? '' : null
      if (meant !== null && heardMode.guessed(meant)) await keepMode($, heardMode)
    }
    // A background agent hands its report back through this tool; nothing of the report is kept.
    if (String(e.tool) === 'SubagentHandback') return ran
    if (e.tool === 'Agent') {
      if (isSettled) await refreshStatus($, cfg)
      return ran
    }
    const hasFailed = didRun && ran.isError === true
    const isEdit = !hasFailed && didRun && EDIT_TOOLS.has(e.tool)
    const t0 = await getTurn($)
    if (isEdit || hasFailed || (!e.agentId && t0.errorStreak > 0)) {
      if (isLive()) await update($, turn, whileLive(isLive, t => afterCall(normalizeTurn(t), { inSubagent: Boolean(e.agentId), hasFailed, isEdit })))
    }
    const detail = toolDetail(e.tool, e)
    if (e.agentId || !didRun || hasFailed || isEdit) await tally($, isLive, detail)
    const text = detail.text
    if (e.agentId) {
      const id = e.agentId
      if (isLive()) await update($, agents, whileLive(isLive, list =>
        normalizeCards(list)
          .map(c => (c.id === id ? noteTool(c, { text, isError: hasFailed || !didRun }) : c)),
      ))
    }
    // The log keeps what is worth a glance: refusals, errors and edits; the rest is on the cards.
    if (!didRun) await say($, isLive, await whoIs($, e.agentId), `${text}  denied`, 'error', e.agentId ?? null)
    else if (hasFailed) await say($, isLive, await whoIs($, e.agentId), `${text}  ✗`, 'error', e.agentId ?? null)
    else if (isEdit) await say($, isLive, await whoIs($, e.agentId), text, 'info', e.agentId ?? null)
    if (isSettled || !didRun) await refreshStatus($, cfg)
    return ran
  })

  on('state.set', { plugin: 'engine', key: 'servers' }, async ($, e, next) => {
    const isLive = life.begin()
    const done = await next(e)
    await keepServers($, isLive, e.value)
    return done
  })

  on('agent.spawn', async ($, e, next) => {
    const isLive = life.begin()
    // Noted before the engine starts the agent: a mode set while it starts is newer and must win (V32).
    if (!e.parentAgentId && e.permissionMode && heardMode.guessed(e.permissionMode)) await keepMode($, heardMode)
    const started = await next(e)
    if (started.deny !== undefined || !started.agentId) return started
    const id = started.agentId
    // The engine wakes a finished agent under its own id, e.g. when its background task ends: revive the card, never draw a second
    if ((await getCards($)).some(c => c.id === id)) {
      await update($, agents, list =>
        normalizeCards(list)
          .map(c => (c.id === id ? { ...c, status: 'running', endedAt: null, durationMs: null } : c)),
      )
      await say($, isLive, await whoIs($, id), 'woken', 'info', id)
      await refreshStatus($, cfg)
      return started
    }
    const [type, description] = await Promise.all([scrubAndTally($, isLive, e.name ?? e.subagentType, CAP.name), scrubAndTally($, isLive, e.description, CAP.description)])
    const cards = await getCards($)
    const parent = parentIdOf(e.parentAgentId)
    const parentId = parent !== null && cards.some(c => c.id === parent) ? parent : null
    const card: AgentCard = {
      ...normalizeCard({}),
      id,
      parentId,
      type,
      model: started.model,
      description,
      spawnedAt: await $.clock.now(),
    }
    if (isLive()) await update($, agents, whileLive(isLive, list => [...normalizeCards(list), card].slice(-24)))
    await update($, loops, l => normalizeLoops(l).filter(x => x.id !== id))
    await say($, isLive, shorten(cardTitle(card), 12), `spawned · ${card.type}`, 'info', id)
    await refreshStatus($, cfg)
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const isLive = life.begin()
    const done = await next(e)
    const id = e.agentId
    const open = pendingAsks(await getGate($), id ?? null)
    if (await settleCalls($, memory, open.map(c => c.id), { didRun: false, refuser: null })) {
      for (const c of open) await say($, isLive, await whoIs($, id), `${c.detail}  denied`, 'error', id ?? null)
    }
    const now = await $.clock.now()
    if (!id) {
      const [t, cards, cost] = await Promise.all([getTurn($), getCards($), costNow($)])
      const r = receiptOf(t, {
        durationMs: e.durationMs,
        agentsSince: cards.filter(c => c.spawnedAt >= t.startedAt).length,
        costNow: cost,
        reason: e.reason,
      })
      await update($, receipt, () => r)
      await update($, main, m => ({ ...normalizeMain(m), isRunning: false }))
      await checkStale($)
      await refreshStatus($, cfg)
      return done
    }
    const cards = await getCards($)
    if (cards.some(c => c.id === id)) {
      const status = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'failed'
      await update($, agents, list =>
        normalizeCards(list)
          .map(c => (c.id === id ? { ...c, status, endedAt: now, durationMs: e.durationMs } : c)),
      )
      const card = cards.find(c => c.id === id)
      const took = card ? fmtDuration(now - card.spawnedAt) : ''
      await say($, isLive, await whoIs($, id), status === 'done' ? `done · ${took}` : status, status === 'done' ? 'done' : 'error', id)
    } else {
      await update($, loops, l => normalizeLoops(l).map(x => (x.id === id ? { ...x, isDone: true, lastAt: now } : x)))
    }
    await refreshStatus($, cfg)
    return done
  })

  // ---------------------------------------------------------------- drawing

  // ---------------------------------------------------------------- drawing

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // Taken before the deck is read, so a Button drawn before a reset writes nothing after it (V36).
    const isLive = life.begin()
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const deck = await loadDeck($)
    const managedAll = managedView()
    const { main: m, usage: u, gate: g, cards, external: x, controls: control, receipt: r, view: v, hygiene: hy } = deck
    const viewed = e.props.view?.agentId ?? null
    const {
      topBlock, topCount, rowsBox, tabsShown, openShown, drawnTab, tabCounts, liveGrants, gateSection, todoSection, useSection, logSection, workersSection, stripSection,
    } = sections($, els, deck, {
      cfg,
      C,
      memory,
      isLive,
      enabled: () => interventionEnabled,
      managed: managedAll,
      viewed,
      isFocused: e.props.isFocused,
      surface: e.surface,
      sessionId: sessionId !== null && sessionId !== endedSessionId ? sessionId : null,
      notice,
      copyId: surface =>
        void copySessionId($, surface, endedSessionId, (next, prev) => {
          if (prev === undefined || notice === prev) notice = next
        }),
      addTodo: () =>
        void addTodoPress($, (next, prev) => {
          if (prev === undefined || notice === prev) notice = next
        }),
    })
    const terminal = e.surface === 'terminal'
    // A terminal draws in the columns it has; another surface scales, so it never draws under the minimum.
    const W = terminal ? Math.max(0, Math.floor(e.props.bodyColumns)) : Math.max(MIN_COLUMNS, Math.floor(e.props.bodyColumns))

    // The size by the seat (V3): tall when every shown section fits open, else tabs.
    const bodyRows = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? 40
    const inline = e.props.placement === 'inline'
    // Seated inline above the prompt, the pane takes at most a quarter of the screen.
    const seatRows = inline && terminal && e.viewport ? Math.min(bodyRows, Math.floor(e.viewport.rows / 4)) : bodyRows
    const heightOf = (p: Panel) =>
      p === 'todo' ? todoSection(W, true).length : p === 'gate' ? rowsHeight(gateSection(W, true)) : p === 'use' ? useSection().length : p === 'log' ? LOG_ROWS + 1 : rowsHeight(workersSection(W, true))
    const tallRows = topCount(W, 'tall') + openShown.reduce((n, p) => n + heightOf(p), 0) + Math.max(0, openShown.length - 1)
    const size = pickSize({ placement: inline ? 'inline' : 'dock', columns: W, rows: seatRows, tallRows }, layoutOption(v.layout ?? cfg.layout))
    if (size === 'hidden') return <Box width={0} height={0} />
    if (size === 'strip') return rowsBox('strip', stripSection(W, stripRows(seatRows)), W)

    /** One section: labelled and whole when open in tall; under a tab, cut to `room` rows. */
    const section = (p: Panel, labelled: boolean, room: number) => {
      const cap = labelled ? undefined : room
      return p === 'todo' ? rowsBox('section-todo', todoSection(W, labelled, cap), W)
        : p === 'gate' ? rowsBox('section-gate', gateSection(W, labelled, cap), W)
        : p === 'use' ? rowsBox('section-use', useSection().slice(0, cap), W)
        : p === 'log' ? rowsBox('section-log', logSection(labelled ? LOG_ROWS : Math.max(1, room - 1), labelled), W)
        : rowsBox('section-agents', workersSection(W, labelled, cap), W)
    }

    if (size === 'tall') {
      // Forced open on a seat too low for every section is cut from the bottom, with a count (V3).
      const openRows = (p: Panel): Row[] =>
        p === 'todo' ? todoSection(W, true) : p === 'gate' ? gateSection(W, true) : p === 'use' ? useSection() : p === 'log' ? logSection(LOG_ROWS, true) : workersSection(W, true)
      const blocks = openShown.map((p, i) => ({ p, rows: [...(i > 0 ? [{ key: `gap-${p}`, kind: 'blank' } as Row] : []), ...openRows(p)] }))
      const total = blocks.reduce((n, b) => n + rowsHeight(b.rows), 0)
      const room = Math.max(0, seatRows - topCount(W, 'tall'))
      // While an approval acts, a cut holds two rows for GATE from the sections above it, so its retry and forget all
      // stay drawn (V28, B49); in the lowest seat, with one row in all, they take the count's place.
      const gateIndex = openShown.indexOf('gate')
      const held = total > room && gateIndex >= 0 && liveGrants > 0 ? 2 : 0
      const budget = total <= room ? room : Math.max(held > 0 ? 1 : 0, room - 1)
      let used = 0
      const drawn = blocks.map((b, i) => {
        const kept: Row[] = []
        const limit = held > 0 && i < gateIndex ? budget - held - 1 : budget
        // GATE cut row by row could keep approve and drop its subject (V10): it cuts by whole refusals itself.
        // The blank row above it goes when nothing is drawn there.
        const gap = used > 0 && b.rows[0]?.key === `gap-${b.p}` ? [b.rows[0]] : []
        const rows = b.p === 'gate' && used + rowsHeight(b.rows) > budget ? [...gap, ...gateSection(W, true, Math.max(1, budget - used - gap.length))] : b.rows
        for (const row of rows) {
          if (used + rowsHeight([row]) > limit) break
          kept.push(row)
          used += rowsHeight([row])
        }
        return { p: b.p, kept, cut: kept.length < rows.length }
      })
      const hidden = total - used
      return (
        <Box flexDirection="column" width={W}>
          {topBlock(W, 'tall')}
          {drawn.filter(b => b.kept.length > 0).map(b => rowsBox(`section-${b.p}`, b.kept, W))}
          {hidden > 0 && room > used ? rowsBox('tall-cut', [{ key: 'tall-cut', kind: 'line', left: [{ text: `+${hidden} more rows`, tone: 'faint' }], right: [] }], W) : null}
        </Box>
      )
    }

    // short and narrow (V4): the stats, one row of tabs with counts, then one section, all inside the body.
    // A short seat too low for the full stats, the tab row and a minimal section takes the one-row stats.
    const statSize: StatSize = size === 'narrow' || seatRows < topCount(W, 'short') + 1 + SECTION_MIN ? 'narrow' : 'short'
    // GATE takes every row left (V28); the other sections stop at a readable height.
    const left = Math.max(1, seatRows - topCount(W, statSize) - 1)
    const room = drawnTab === 'gate' ? left : Math.min(SECTION_MAX, left)
    return (
      <Box flexDirection="column" width={W}>
        {topBlock(W, statSize, drawnTab !== 'gate')}
        {rowsBox('tabs', [tabRow(tabsShown, drawnTab, tabCounts, W)], W)}
        {drawnTab ? section(drawnTab, false, room) : null}
      </Box>
    )
  })

  // The todo list rides in the tool's own description, quoted as data, so the model sees it without a call. A seated
  // cc-plugin-sec-default skips prompt.compose for installed mods; tool.describe reaches them (V15, V32).
  on('tool.describe', { tool: TODO_TOOL }, async ($, e, next) => ({
    ...(await next(e)),
    description: todoToolDescription(await getTodos($), cfg.todoEdits),
    isDeferred: false,
    breakPromptCache: true,
  }))
}
