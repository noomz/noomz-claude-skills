import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, TurnStepServerToolUse } from 'claude-code'

import type { AgentCard, Architect, Bucket, Check, Controls, ExternalState, Gate, Layout, LogLine, Loop, Main, Refuser, Roster, Turn, Usage, View } from '../types'
import { EMPTY_EXTERNAL, abortExternal, externalId, externalNotice, externalProvider, finishExternal, noticeExternal, startExternal } from './external'
import { MANAGED_LIMIT, MANAGED_LINE_CAP, advanceManaged, failManaged, finishManaged, identifyManaged, managedArgv, managedHeader, managedLabel, managedPhase, managedPrompt, requestCancelManaged, startManaged } from './managed'
import type { ManagedActivity } from './managed'
import { scrub } from './hygiene'
import { narrowBudget, paneLayout } from './layout'
import type { Hygiene, SafeText, Scrubbed } from './hygiene'
import {
  CAP,
  DEFAULT_ARCHITECT,
  DEFAULT_GATE,
  DEFAULT_HYGIENE,
  DEFAULT_MAIN,
  DEFAULT_ROSTER,
  DEFAULT_TURN,
  DEFAULT_USAGE,
  DEFAULT_VIEW,
  EDIT_TOOLS,
  SCHEMA_VERSION,
  isCurrentSchema,
  afterCall,
  addConsultAdvice,
  applyStep,
  bucketOf,
  cachePctOf,
  cacheReadPct,
  checkOf,
  denyCause,
  cardTitle,
  consultVia,
  kept,
  endConsult,
  fmtClock,
  fmtDuration,
  fmtTimer,
  fmtUsd,
  fmtResetIn,
  plural,
  gateSummary,
  gauge,
  isAdvising,
  isLoopActive,
  kTokens,
  lanes,
  limitLabel,
  limitOf,
  listOf,
  logRows,
  momentOf,
  normalize,
  normalizeCard,
  normalizeGate,
  normalizeLog,
  noteTool,
  PALETTES,
  SVG_COLORS,
  parseConfig,
  partitionWorkers,
  prettyModel,
  promptLine,
  promptSources,
  handbackOf,
  isEngineTurn,
  adviceLine,
  receiptOf,
  reconcileStale,
  recordCheck,
  refuserOf,
  pendingAsks,
  settleCheck,
  shorten,
  startConsult,
  stepSpeed,
  stepLoop,
  textFields,
  subjectLine,
  toolDetail,
} from './core'
import type { Config, Panel, Settle } from './core'
import { approve, askSubject, clearGrants, dropGrant, DENIED_ROWS, denialRows, gateAttention, grantMemory, grantedVerdict, markOf, markRetried, retryPlan, retryText, unmarkRetried, useGrant } from './grants'
import type { DenialRow, GrantMemory } from './grants'

const PANE = 'flightdeck'
const TITLE = 'Flightdeck'
const PANE_COLUMNS = 66
const REFUSER_LABEL: Record<Refuser, string> = { person: 'you', dontAsk: 'dontAsk', hook: 'hook' }


// ---------------------------------------------------------------- state

const meta = atom({ plugin: 'flightdeck', key: 'meta' } as const, { schemaVersion: 0 })
const main = atom({ plugin: 'flightdeck', key: 'main' } as const, DEFAULT_MAIN)
const usage = atom({ plugin: 'flightdeck', key: 'usage' } as const, DEFAULT_USAGE)
const architect = atom({ plugin: 'flightdeck', key: 'architect' } as const, DEFAULT_ARCHITECT)
const gate = atom({ plugin: 'flightdeck', key: 'gate' } as const, DEFAULT_GATE)
const agents = atom({ plugin: 'flightdeck', key: 'agents' } as const, [])
const external = atom({ plugin: 'flightdeck', key: 'external' } as const, EMPTY_EXTERNAL)
const DEFAULT_CONTROLS: Controls = { gateVisible: null, logVisible: null, intervention: true }
const controls = atom({ plugin: 'flightdeck', key: 'controls' } as const, DEFAULT_CONTROLS)
const loops = atom({ plugin: 'flightdeck', key: 'loops' } as const, [])
const log = atom({ plugin: 'flightdeck', key: 'log' } as const, [])
const turn = atom({ plugin: 'flightdeck', key: 'turn' } as const, DEFAULT_TURN)
const receipt = atom({ plugin: 'flightdeck', key: 'receipt' } as const, null)
const view = atom({ plugin: 'flightdeck', key: 'view' } as const, DEFAULT_VIEW)
const roster = atom({ plugin: 'flightdeck', key: 'roster' } as const, DEFAULT_ROSTER)
const hygiene = atom({ plugin: 'flightdeck', key: 'hygiene' } as const, DEFAULT_HYGIENE)

// Every read goes through these, so a value saved under an older shape still reads.
async function getMain($: EngineInterface): Promise<Main> {
  return normalize(DEFAULT_MAIN, await read($, main))
}
async function getUsage($: EngineInterface): Promise<Usage> {
  return normalize(DEFAULT_USAGE, await read($, usage))
}
async function getArchitect($: EngineInterface): Promise<Architect> {
  const a = normalize(DEFAULT_ARCHITECT, await read($, architect))
  return { ...a, consults: listOf(a.consults), ids: listOf(a.ids) }
}
async function getGate($: EngineInterface): Promise<Gate> {
  return normalizeGate(await read($, gate))
}
async function getCards($: EngineInterface): Promise<AgentCard[]> {
  return listOf<unknown>(await read($, agents)).map(normalizeCard)
}
/** Reads the roster only while a card is running or stale; answers whether a card changed. */
async function checkStale($: EngineInterface): Promise<boolean> {
  const cards = await getCards($)
  if (!cards.some(c => c.status === 'running' || c.status === 'stale')) return false
  const roster = await $.agent.list().catch(() => null)
  if (roster === null) return false
  let isChanged = false
  await update($, agents, list => {
    const before = listOf<unknown>(list).map(normalizeCard)
    const after = reconcileStale(before, roster)
    isChanged = after !== before
    return after
  })
  return isChanged
}

async function getExternal($: EngineInterface): Promise<ExternalState> {
  const value = normalize(EMPTY_EXTERNAL, await read($, external))
  return { cards: listOf(value.cards), notices: listOf(value.notices) }
}
async function getControls($: EngineInterface): Promise<Controls> {
  const value: unknown = await read($, controls)
  if (value === undefined || value === null) return DEFAULT_CONTROLS
  if (typeof value !== 'object') return { gateVisible: null, logVisible: null, intervention: false }
  const c = value as Partial<Controls>
  return {
    gateVisible: typeof c.gateVisible === 'boolean' ? c.gateVisible : null,
    logVisible: typeof c.logVisible === 'boolean' ? c.logVisible : null,
    intervention: c.intervention === true,
  }
}
async function getLoops($: EngineInterface): Promise<Loop[]> {
  return listOf<Loop>(await read($, loops))
}
async function getLog($: EngineInterface): Promise<LogLine[]> {
  return normalizeLog(await read($, log))
}
async function getTurn($: EngineInterface): Promise<Turn> {
  return normalize(DEFAULT_TURN, await read($, turn))
}
async function getView($: EngineInterface): Promise<View> {
  return normalize(DEFAULT_VIEW, await read($, view))
}
async function getRoster($: EngineInterface): Promise<Roster> {
  const r = normalize(DEFAULT_ROSTER, await read($, roster))
  return { architectTypes: listOf(r.architectTypes) }
}
async function getHygiene($: EngineInterface): Promise<Hygiene> {
  return normalize(DEFAULT_HYGIENE, await read($, hygiene))
}

async function audit($: EngineInterface, endedSessionId: string | null) {
  const [l, a, x, g, ar, r, v, h] = await Promise.all([getLog($), getCards($), getExternal($), getGate($), getArchitect($), getRoster($), getView($), getHygiene($)])
  const fields = textFields({ log: l, agents: a, external: x, gate: g, architect: ar, roster: r, view: v })
  const rows = new Map<string, string[]>()
  for (const f of fields) {
    const [key = '', ...rest] = f.path.split('.')
    rows.set(key, [...(rows.get(key) ?? []), `${rest.join('.')} ${f.length}`])
  }
  $.ui.log(`flightdeck audit · ${plural(fields.length, 'stored text field')} · ${h.masked} masked · lengths in UTF-16 units`)
  if (endedSessionId !== null) $.ui.log(`session: ended ID ${endedSessionId.length}`)
  for (const [key, entries] of rows) $.ui.log(`${key}: ${entries.join(', ')}`)
}

async function resetUnlessCurrentSchema($: EngineInterface) {
  if (!isCurrentSchema(await read($, meta))) await discardState($)
}

async function tally($: EngineInterface, ...found: Scrubbed[]) {
  const masked = found.reduce((n, f) => n + f.masked, 0)
  if (masked > 0) await update($, hygiene, h => ({ ...normalize(DEFAULT_HYGIENE, h), masked: normalize(DEFAULT_HYGIENE, h).masked + masked }))
}

async function scrubAndTally($: EngineInterface, raw: unknown, cap: number): Promise<SafeText> {
  const s = scrub(raw, cap)
  await tally($, s)
  return s.text
}

async function say($: EngineInterface, who: string, text: string, kind: LogLine['kind'] = 'info', agentId: string | null = null) {
  const [at, w, t] = await Promise.all([$.clock.now(), scrubAndTally($, who, CAP.who), scrubAndTally($, text, CAP.line)])
  const line: LogLine = { at, who: w, text: t, kind, agentId }
  await update($, log, list => [...normalizeLog(list), line].slice(-60))
}

async function refreshStatus($: EngineInterface, cfg: Config) {
  if (!cfg.statusLine) return $.ui.status(undefined)
  const [u, a, g, cards] = await Promise.all([getUsage($), getArchitect($), getGate($), getCards($)])
  const running = cards.filter(c => c.status === 'running').length
  const s = gateSummary(g)
  const parts = [
    u.pct !== null ? `ctx ${Math.round(u.pct)}%` : null,
    cards.length > 0 ? `agents ${running}/${cards.length}` : null,
    a.consults.length > 0 || a.ids.length > 0 ? `${cfg.architectLabel.toLowerCase()} ${isAdvising(a) ? 'advising' : a.consults.length}` : null,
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

async function consultStarted($: EngineInterface, cfg: Config, id: string, found: Scrubbed, startedAt?: number, task?: Scrubbed) {
  await tally($, found)
  if (task) await tally($, task)
  const via = found.text
  const t = await getTurn($)
  const moment = momentOf(t)
  const at = startedAt ?? (await $.clock.now())
  await update($, architect, a => startConsult(normalize(DEFAULT_ARCHITECT, a), { id, at, moment, via, task: task?.text }))
  if (moment === 'before done') await update($, turn, x => ({ ...normalize(DEFAULT_TURN, x), isReviewing: true }))
  await say($, cfg.architectLabel.toLowerCase(), cfg.moments ? `${moment} · ${via}` : `consulted · ${via}`, 'consult')
  await refreshStatus($, cfg)
}

async function consultEnded($: EngineInterface, cfg: Config, advice: string | null, id?: string, endedAt?: number) {
  const at = endedAt ?? (await $.clock.now())
  const line = advice ? adviceLine(advice) : null
  if (line) await tally($, line)
  const text = line?.text || null
  await update($, architect, a => endConsult(normalize(DEFAULT_ARCHITECT, a), at, text, id))
  await update($, turn, t => ({ ...normalize(DEFAULT_TURN, t), isReviewing: false }))
  await say($, cfg.architectLabel.toLowerCase(), text ? `advice: ${shorten(text, 60)}` : 'advice returned', 'consult')
  await refreshStatus($, cfg)
}

async function noteServerConsults($: EngineInterface, cfg: Config, uses: readonly TurnStepServerToolUse[]) {
  for (const use of uses) {
    if (!cfg.architect.test(use.name)) continue
    await consultStarted($, cfg, use.id, kept(`${use.name} tool`, CAP.name), use.startedAt)
    if (use.endedAt !== undefined) await consultEnded($, cfg, null, use.id, use.endedAt)
  }
}

async function noteAdvice($: EngineInterface, cfg: Config, report: string, id?: string) {
  const advice = adviceLine(report)
  if (!advice.text || advice.text === (await getArchitect($)).lastAdvice) return
  await tally($, advice)
  await update($, architect, x => addConsultAdvice(normalize(DEFAULT_ARCHITECT, x), id, advice.text))
  await say($, cfg.architectLabel.toLowerCase(), `advice: ${shorten(advice.text, 60)}`, 'consult')
}

async function isArchitectType($: EngineInterface, cfg: Config, type: string) {
  return cfg.architect.test(type) || (await getRoster($)).architectTypes.includes(scrub(type, CAP.name).text)
}

async function openPane($: EngineInterface) {
  // columns apply when docked beside the transcript, rows when seated inline above the prompt.
  return $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS, rows: 8 })
}

async function resetSession($: EngineInterface) {
  await update($, meta, () => ({ schemaVersion: SCHEMA_VERSION }))
  await update($, main, m => ({ ...DEFAULT_MAIN, model: normalize(DEFAULT_MAIN, m).model, mode: normalize(DEFAULT_MAIN, m).mode }))
  await update($, architect, () => DEFAULT_ARCHITECT)
  await update($, gate, () => DEFAULT_GATE)
  await update($, agents, () => [])
  await update($, external, () => EMPTY_EXTERNAL)
  await update($, loops, () => [])
  await update($, log, () => [])
  await update($, turn, () => DEFAULT_TURN)
  await update($, receipt, () => null)
  await update($, view, () => DEFAULT_VIEW)
  await update($, roster, () => DEFAULT_ROSTER)
  await update($, hygiene, () => DEFAULT_HYGIENE)
  // The context gauge waits for the next measurement rather than showing the pre-clear fill.
  await update($, usage, x => ({ ...normalize(DEFAULT_USAGE, x), pct: null, tokens: null }))
}

async function discardState($: EngineInterface) {
  await resetSession($)
  await update($, main, () => DEFAULT_MAIN)
  await update($, usage, () => DEFAULT_USAGE)
}

/** The session's cost read fresh, not from the last measurement: the receipt subtracts two of these. */
async function costNow($: EngineInterface): Promise<number | null> {
  const u = await $.session.usage().catch(() => null)
  return u?.cost?.usd ?? null
}

async function noteMode($: EngineInterface, mode: string | undefined) {
  if (mode) await update($, main, m => (normalize(DEFAULT_MAIN, m).mode === mode ? normalize(DEFAULT_MAIN, m) : { ...normalize(DEFAULT_MAIN, m), mode }))
}

// The exit row does not name the mode that follows, so it reads as unknown until the next spawn reports one.
async function leavePlan($: EngineInterface) {
  await update($, main, m => (normalize(DEFAULT_MAIN, m).mode === 'plan' ? { ...normalize(DEFAULT_MAIN, m), mode: '' } : normalize(DEFAULT_MAIN, m)))
}

const PLAN_ROWS = new Set(['plan_mode', 'plan_mode_reentry'])

async function forgetSession($: EngineInterface, memory: GrantMemory) {
  memory.reset()
  await update($, gate, g => clearGrants(normalizeGate(g)))
}

async function settleCalls($: EngineInterface, memory: GrantMemory, ids: readonly string[], ran: { didRun: true } | { didRun: false; refuser: Refuser | null }) {
  const settles = ids.map((id): [string, Settle] => {
    const isHeld = memory.settle(id, ran.didRun)
    return [id, ran.didRun ? ran : { ...ran, isHeld, epoch: memory.epoch }]
  })
  const settled = (g: Gate) => settles.reduce((x, [id, s]) => settleCheck(x, id, s), g)
  const g0 = await getGate($)
  if (settled(g0) === g0) return false
  await update($, gate, g => settled(normalizeGate(g)))
  return true
}

async function approveDenial($: EngineInterface, memory: GrantMemory, row: DenialRow, enabled: () => boolean) {
  const { id, detail } = row.check
  const epoch = memory.epoch
  const forgotten = () => say($, 'gate', `cannot approve, call forgotten · ${detail}`, 'error')
  if (!enabled() || !memory.holds(id, epoch)) return forgotten()
  const at = await $.clock.now()
  let isShown = false
  await update($, gate, g => {
    const before = normalizeGate(g)
    const after = enabled() && memory.epoch === epoch ? approve(before, id, at, epoch) : before
    isShown = after !== before
    return after
  })
  if (!isShown) return say($, 'gate', `not approvable now · ${detail}`, 'error')
  if (!enabled() || !memory.approve(id, epoch)) {
    await update($, gate, g => dropGrant(normalizeGate(g), id))
    return forgotten()
  }
  await say($, 'gate', `approved for this session · ${detail}`)
}

async function pressApprove($: EngineInterface, memory: GrantMemory, row: DenialRow, enabled: () => boolean) {
  if (!enabled()) return
  const id = row.check.id
  let isArmed = false
  await update($, view, x => {
    const v = normalize(DEFAULT_VIEW, x)
    isArmed = v.armed === id
    return { ...v, armed: isArmed ? null : id }
  })
  if (!enabled()) return
  if (isArmed) return approveDenial($, memory, row, enabled)
  await say($, 'gate', `press again to approve · ${row.check.detail}`)
}

async function retryDenial($: EngineInterface, memory: GrantMemory, row: DenialRow, enabled: () => boolean) {
  if (!enabled()) return
  const epoch = memory.epoch
  const agentId = row.check.agentId
  const status = agentId === null ? undefined : (await $.agent.list()).find(a => a.id === agentId)?.status
  if (!enabled() || epoch !== memory.epoch) return
  const plan = retryPlan(row, status)
  if (plan.kind === 'none') return say($, 'gate', `no retry, ${plan.why} · ${row.check.detail}`, 'error')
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
    await say($, 'gate', `retry not delivered, press again · ${why}`, 'error', row.check.agentId)
  }
  if (!enabled() || epoch !== memory.epoch) return undo(row.check.detail)
  const text = retryText(row.check.detail)
  if (plan.kind === 'main') {
    // It resolves only when that turn starts; a press must return well before.
    void $.prompt.submit({ text }).catch(() => undo(row.check.detail))
    return say($, 'gate', `retry queued for main · ${row.check.detail}`)
  }
  const sent = await $.session.send({ to: { agentId: plan.agentId }, text }).catch(() => ({ isDelivered: false as const, reason: 'send failed' }))
  if (!sent.isDelivered) return undo(sent.reason)
  await say($, 'gate', `${plan.resumes ? 'retry resumes agent' : 'retry sent'} · ${row.check.detail}`, 'info', plan.agentId)
}

async function forgetGrants($: EngineInterface, memory: GrantMemory) {
  memory.forgetGrants()
  await update($, gate, g => clearGrants(normalizeGate(g)))
  await say($, 'gate', 'approvals forgotten')
}

async function toggleView($: EngineInterface, id: string, viewed: string | null) {
  if (viewed === id) {
    await $.ui.view({})
    return
  }
  if (viewed === null && (await getView($)).expanded === id) {
    await update($, view, x => ({ ...normalize(DEFAULT_VIEW, x), expanded: null, viewDeny: null }))
    return
  }
  const shown = await $.ui.view({ agentId: id })
  const viewDeny = shown.deny === undefined ? null : await scrubAndTally($, shown.deny, CAP.viewDeny)
  await update($, view, x => ({ ...normalize(DEFAULT_VIEW, x), expanded: viewDeny === null ? null : id, viewDeny }))
}

// ---------------------------------------------------------------- hooks

// One snapshot of everything a Pane draw reads, taken once per draw.
async function loadDeck($: EngineInterface) {
  const [m, u, a, g, cards, x, control, lp, lines, t, r, v, hy, now] = await Promise.all([
    getMain($),
    getUsage($),
    getArchitect($),
    getGate($),
    getCards($),
    getExternal($),
    getControls($),
    getLoops($),
    getLog($),
    getTurn($),
    read($, receipt),
    getView($),
    getHygiene($),
    $.clock.now(),
  ])
  return { main: m, usage: u, architect: a, gate: g, cards, external: x, controls: control, loops: lp, log: lines, turn: t, receipt: r, view: v, hygiene: hy, now }
}
type Deck = Awaited<ReturnType<typeof loadDeck>>
type Els = ReturnType<EngineInterface['ui']['resolve']>
type SectionCtx = {
  cfg: Config
  C: (typeof PALETTES)[keyof typeof PALETTES]
  memory: GrantMemory
  enabled: () => boolean
  managed: ManagedActivity[]
  viewed: string | null
  isFocused: boolean | undefined
  surface: string
}

// The section draws, built from one deck. Each takes its width; the Pane handler lays them out.
function sections($: EngineInterface, els: Els, deck: Deck, ctx: SectionCtx) {
  const { Box, Text, Button } = els
  const hasClient = 'Client' in els
  const { cfg, C, memory, viewed, managed: managedAll } = ctx
  const { main: m, usage: u, architect: a, gate: g, cards, external: x, controls: control, loops: lp, log: lines, turn: t, receipt: r, view: v, hygiene: hy, now } = deck
  const modelName = prettyModel(m.model)
  const cachePct = cachePctOf(m.cachePct)
  const advising = isAdvising(a)
  const showArchitect = a.consults.length > 0 || a.ids.length > 0
  const part = partitionWorkers(cards, x.cards, managedAll, { viewed, expanded: v.expanded, completedOpen: Boolean(v.completedOpen) })
  const s = gateSummary(g)
  const att = gateAttention(g, memory.epoch, control.intervention)
  const gateAllowed = control.gateVisible !== false && (control.gateVisible === true || cfg.panels.includes('gate'))
  const gateDrawerOpen = gateAllowed && Boolean(v.gateExpanded)
  const logShown = control.logVisible ?? cfg.panels.includes('log')
  const showMain = cfg.panels.includes('main')
  const showAdvisor = cfg.panels.includes('architect') && showArchitect
  const consultsDrawerOpen = showAdvisor && Boolean(v.consultsOpen)
  const showWorkers = cfg.panels.includes('agents') && part.hasAny
  const showLoops = cfg.panels.includes('loops') && lp.length > 0
  const showReceipt = cfg.panels.includes('receipt') && Boolean(m.isRunning || r)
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

  const mainPanel = (w: number, borderless = false) => {
    const ctxGauge = u.pct !== null ? gauge(u.pct, w < 50 ? 6 : 10) : null
    const boxProps = borderless
      ? { flexDirection: 'column' as const, width: w }
      : { flexDirection: 'column' as const, borderStyle: 'round' as const, borderColor: C.main, paddingX: 1, width: w }
    return (
      <Box {...boxProps}>
        <Box justifyContent="space-between">
          <Box flexShrink={1}>
            <Text wrap="truncate">
              <Text color={C.main} bold>{modelName}</Text>
              {m.effort ? <Text dimColor>{` · ${m.effort}`}</Text> : null}
              {m.mode ? <Text dimColor>{` · last: ${m.mode}`}</Text> : null}
            </Text>
          </Box>
          <Box flexShrink={0} marginLeft={1}>
            <Text color={m.isRunning ? C.main : C.dim}>{m.isRunning ? '● working' : '○ idle'}</Text>
          </Box>
        </Box>
        {ctxGauge || cachePct !== null ? (
          <Box justifyContent="space-between">
            <Box flexShrink={1}>
              {ctxGauge ? (
                <Text wrap="truncate">
                  <Text dimColor>ctx </Text>
                  <Text color={u.pct !== null && u.pct >= 80 ? C.warn : C.main}>{ctxGauge.on}</Text>
                  <Text color={C.faint}>{ctxGauge.off}</Text>
                  <Text bold>{` ${Math.round(u.pct ?? 0)}%`}</Text>
                  {u.tokens !== null ? <Text dimColor>{` ${kTokens(u.tokens)}/${kTokens(u.window)}`}</Text> : null}
                  {u.compactions > 0 ? <Text color={C.amber}>{` ⟲${u.compactions}`}</Text> : null}
                </Text>
              ) : (
                <Text />
              )}
            </Box>
            {cachePct !== null ? (
              <Box flexShrink={0} marginLeft={1}>
                <Text dimColor>{`cached ${cachePct}%`}</Text>
              </Box>
            ) : null}
          </Box>
        ) : null}
        {u.costUsd !== null || u.limits.length > 0 ? (
          <Text wrap="truncate">
            {u.costUsd !== null ? <Text color={C.text}>{`${fmtUsd(u.costUsd)}${u.limits.length > 0 ? '  ' : ''}`}</Text> : null}
            {u.limits.slice(0, 2).map((l, i) => {
              const resetIn = fmtResetIn(l.resetsAt, now)
              return (
                <Text>
                  <Text dimColor>{`${limitLabel(l.kind)} `}</Text>
                  <Text color={l.pct >= 80 ? C.warn : C.dim} bold={l.pct >= 80}>{`${Math.round(l.pct)}%`}</Text>
                  {resetIn ? <Text dimColor>{` ↻${resetIn}`}</Text> : null}
                  {i === 0 && u.limits.length > 1 ? <Text dimColor>{'  '}</Text> : null}
                </Text>
              )
            })}
          </Text>
        ) : null}
        {m.isRunning ? (
          <Box>
            <Text color={C.main}>{'◐ turn '}</Text>
            <Box flexShrink={0}>{clock('turn-clock', t.startedAt, null, C.main)}</Box>
            <Text dimColor wrap="truncate">{` · ${plural(t.edits, 'edit')} · ${t.errors} err`}</Text>
          </Box>
        ) : r ? (
          <Text wrap="truncate">
            <Text color={r.reason === 'answer' ? C.gate : C.warn}>{r.reason === 'answer' ? '✓ ' : '✗ '}</Text>
            <Text dimColor>{`last ${fmtDuration(r.durationMs)} · ${plural(r.edits, 'edit')} · ${plural(r.errors, 'error')}`}</Text>
            {r.costDelta !== null ? <Text color={C.main}>{` · +${fmtUsd(r.costDelta)}`}</Text> : null}
          </Text>
        ) : null}
        {cfg.moments && m.isRunning && t.isReviewing ? (
          <Text color={C.arch} wrap="truncate">{`${cfg.architectLabel.toLowerCase()} reviewing before done (inferred)`}</Text>
        ) : null}
      </Box>
    )
  }

  const lastConsult = a.consults[a.consults.length - 1]
  const latestAdvice = lastConsult?.advice || a.lastAdvice
  const isEarlierAdvice = Boolean(!lastConsult?.advice && a.lastAdvice && a.consults.length > 0)
  const advisorPanel = (w: number, borderless = false) => {
    const boxProps = borderless
      ? { flexDirection: 'column' as const, width: w }
      : { flexDirection: 'column' as const, borderStyle: 'round' as const, borderColor: C.arch, borderDimColor: !advising, paddingX: 1, width: w }
    return (
      <Box {...boxProps}>
        {advising ? (
          <Box>
            <Text color={C.arch} bold>{`${cfg.architectLabel} · advising · `}</Text>
            {lastConsult ? clock('arch-clock', lastConsult.at, null, C.arch) : <Text color={C.arch}>—</Text>}
          </Box>
        ) : (
          <Text wrap="truncate">
            <Text color={C.arch} bold>{cfg.architectLabel}</Text>
            <Text dimColor>{` · ${plural(a.consults.length, 'consult')}`}</Text>
            {lastConsult ? (
              <Text dimColor>{` · last ${fmtDuration(now - (lastConsult.endAt ?? lastConsult.at))} ago (${fmtDuration((lastConsult.endAt ?? now) - lastConsult.at)})`}</Text>
            ) : null}
          </Text>
        )}
        {cfg.moments && lastConsult ? (
          <Text color={C.arch} wrap="truncate">{`◆ ${lastConsult.moment} (inferred)`}</Text>
        ) : null}
        {latestAdvice ? (
          <Text color={C.arch} wrap="truncate">{`» ${isEarlierAdvice ? '(earlier) ' : ''}${latestAdvice}`}</Text>
        ) : null}
      </Box>
    )
  }

  const consultsPanel = (w: number) => (
    <Box flexDirection="column" borderStyle="round" borderColor={C.arch} paddingX={1} width={w}>
      <Text color={C.arch} bold>{`${cfg.architectLabel} · history (${a.consults.length})`}</Text>
      {a.consults.slice(-6).reverse().map(c => (
        <Box key={`consult-${c.id}`} flexDirection="column">
          <Text dimColor wrap="truncate">
            {`${fmtClock(c.at)} · ${c.via}${c.task ? ` · ${c.task}` : ''}${c.endAt !== null ? ` (${fmtDuration(c.endAt - c.at)})` : ' (running)'}${cfg.moments ? ` · ${c.moment}` : ''}`}
          </Text>
          {c.advice ? <Text color={C.arch} wrap="truncate">{`  » ${c.advice}`}</Text> : null}
        </Box>
      ))}
    </Box>
  )

  const attentionParts = [
    att.pending > 0 ? `${att.pending} pending` : null,
    att.approvable > 0 ? `${att.approvable} approvable` : null,
    att.approved > 0 ? `${att.approved} approved` : null,
    att.denied > 0 ? `${att.denied} denied` : null,
  ].filter((p): p is string => p !== null)
  const openGateReview = () =>
    update($, view, x => {
      const cur = normalize(DEFAULT_VIEW, x)
      return { ...cur, gateExpanded: true, gateOpen: att.approvable > 0 || att.approved > 0 ? 'denied' : cur.gateOpen }
    })
  const toggleGateDrawer = () =>
    update($, view, x => {
      const cur = normalize(DEFAULT_VIEW, x)
      return cur.gateExpanded
        ? { ...cur, gateExpanded: false, gateOpen: null, armed: null }
        : { ...cur, gateExpanded: true }
    })
  const permissionBanner = (w: number, borderless = false) => (
    <Box justifyContent="space-between" width={w} paddingX={borderless ? 0 : 2}>
      <Box flexShrink={1}>
        <Text color={att.pending > 0 ? C.amber : C.warn} bold wrap="truncate">
          {`! ${attentionParts.join(' · ')}`}
        </Text>
      </Box>
      <Box flexShrink={0} marginLeft={1}>
        <Button key="gate-review" plain label="review ▸" onPress={openGateReview} />
      </Box>
    </Box>
  )

  const verdictColor = (c: Check) =>
    c.verdict === 'rule' ? C.gate : c.verdict === 'cleared' ? C.cleared : c.verdict === 'granted' ? C.main : c.verdict === 'ask' ? C.amber : C.warn
  const verdictLabel = (c: Check) =>
    c.verdict === 'rule' ? 'allowed' : c.verdict === 'cleared' ? decider : c.verdict === 'granted' ? 'approved' : c.verdict === 'ask' ? 'pending' : 'denied'
  const toggleGate = (to: Bucket | 'denied') => () =>
    update($, view, x => ({ ...normalize(DEFAULT_VIEW, x), gateOpen: normalize(DEFAULT_VIEW, x).gateOpen === to ? null : to }))
  const causeLabel = (d: DenialRow['check']) =>
    d.by === 'refused' ? (d.refuser ? `refused · ${REFUSER_LABEL[d.refuser]}` : 'refused') : d.by === 'policy' ? d.by : `${d.by} ${d.cause}`
  const rowLabel = (r: DenialRow) =>
    r.status === 'expired'
      ? 'expired'
      : r.status === 'blocked'
        ? 'not approvable'
        : r.status === 'approvable' || !r.grant
          ? ''
          : `${r.status} · ${r.grant.uses === 0 ? 'not used yet' : `used ${r.grant.uses}×`}`
  const deniedList = (w: number) => {
    const rows = denialRows(g, DENIED_ROWS, memory.epoch)
    const armed = rows.find(r => r.status === 'approvable' && r.check.id === v.armed)
    const approveKey = armed ?? rows.find(r => r.status === 'approvable')
    const newestRetryable = rows.find(r => r.status === 'approved')
    // One wrapped subject line, under only the row a press would act on, bounds the list's height.
    const lineRow = approveKey ?? rows.find(r => r.status === 'approved' || r.status === 'retried')
    const live = g.grants.filter(x => x.epoch === memory.epoch).length
    return (
      <Box flexDirection="column">
        {rows.length === 0 ? <Text color={C.faint}>no denials yet</Text> : null}
        {rows.map(r => {
          const card = r.check.agentId === null ? undefined : cards.find(c => c.id === r.check.agentId)
          const where = r.check.agentId === null ? '' : ` · ${card ? shorten(cardTitle(card), 12) : 'agent'}`
          const label = rowLabel(r)
          const line = r === lineRow ? memory.lineOf(r.check.id) : null
          return (
            <Box key={`row-${r.check.id}`} flexDirection="column">
              <Box columnGap={1}>
                <Box flexShrink={1}>
                  <Text wrap="truncate">
                    <Text color={C.warn}>✗ </Text>
                    <Text color={C.dim}>{`${shorten(causeLabel(r.check), 18)} `}</Text>
                    <Text dimColor={r.check.agentId !== null}>{`${r.check.detail}${where}`}</Text>
                  </Text>
                </Box>
                {label ? <Text color={r.status === 'expired' ? C.faint : C.main}>{label}</Text> : null}
                {control.intervention && r.status === 'approvable' ? (
                  <Button key={`ok-${r.check.id}`} plain label={r === armed ? 'confirm' : 'approve'} hotkey={r === approveKey ? 'a' : undefined} onPress={() => pressApprove($, memory, r, () => ctx.enabled())} />
                ) : null}
                {control.intervention && r.status === 'approved' ? (
                  <Button key={`re-${r.check.id}`} plain label="retry" hotkey={r === newestRetryable ? 'r' : undefined} onPress={() => retryDenial($, memory, r, () => ctx.enabled())} />
                ) : null}
              </Box>
              {line ? <Text wrap="wrap" color={C.main}>{`  ${line}`}</Text> : null}
            </Box>
          )
        })}
        <Box columnGap={2}>
          <Text dimColor>{`${live} approved this session${w >= 56 ? ' · only the exact call' : ''}`}</Text>
          {live > 0 ? <Button key="gate-forget" plain hotkey="x" label="forget all" onPress={() => forgetGrants($, memory)} /> : null}
        </Box>
      </Box>
    )
  }
  const gatePanel = (w: number) => {
    const strip = g.recent.slice(-Math.max(8, w - 4))
    const open = v.gateOpen
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={C.gate} paddingX={1} width={w}>
        <Box justifyContent="space-between">
          <Text color={C.gate} bold>
            {cfg.gateLabel} · permissions
          </Text>
          <Box><Text dimColor>{plural(s.total, 'check')}</Text><Text dimColor>{` · intervention ${control.intervention ? 'on' : 'off'}`}</Text></Box>
        </Box>
        <Box>
          {strip.length === 0 ? <Text color={C.faint}>no checks yet</Text> : null}
          {strip.map(c => (
            <Text color={verdictColor(c)} dimColor={c.agentId !== null}>
              {c.verdict === 'deny' ? '✗' : '■'}
            </Text>
          ))}
        </Box>
        <Text wrap="truncate">
          <Text color={C.gate}>■</Text>
          <Text dimColor>{` ${s.rule} allowed  `}</Text>
          <Text color={C.cleared}>■</Text>
          <Text dimColor>{` ${s.cleared} ${decider}  `}</Text>
          {s.granted > 0 ? <Text color={C.main}>{`■ ${s.granted} approved  `}</Text> : null}
          {s.ask > 0 ? <Text color={C.amber}>{`■ ${s.ask} pending  `}</Text> : null}
          <Text color={s.deny > 0 ? C.warn : C.dim}>{`✗ ${s.deny} denied`}</Text>
          {w >= 80 && g.recent.some(c => c.agentId !== null) ? <Text color={C.faint}>{'  dim: in subagents'}</Text> : null}
        </Text>
        <Box columnGap={2}>
          {(['file', 'shell', 'other'] as const).map((b: Bucket) => {
            const tl = g.totals[b]
            const n = tl.rule + tl.granted + tl.ask + tl.cleared + tl.deny
            return <Button key={`gate-${b}`} plain hotkey={b[0]} label={`${b} ${n}${open === b ? ' ▾' : ''}`} dimColor={n === 0} onPress={toggleGate(b)} />
          })}
          <Button key="gate-denied" plain hotkey="d" label={`denied ${s.deny}${open === 'denied' ? ' ▾' : ''}`} dimColor={s.deny === 0} onPress={toggleGate('denied')} />
        </Box>
        {open === 'denied'
          ? deniedList(w)
          : open
            ? g.recent
                .filter(c => c.bucket === open)
                .slice(-5)
                .map(c => (
                  <Text wrap="truncate">
                    <Text color={verdictColor(c)}>{c.verdict === 'deny' ? '✗ ' : '■ '}</Text>
                    <Text color={C.dim}>{`${verdictLabel(c).padEnd(10)} `}</Text>
                    <Text dimColor={c.agentId !== null}>{shorten(c.detail, Math.max(10, w - 18))}</Text>
                  </Text>
                ))
            : null}
      </Box>
    )
  }

  const statusColor = (c: AgentCard) => (c.status === 'stale' ? C.amber : c.status === 'failed' || c.lastStop === 'max_tokens' ? C.warn : c.status === 'done' ? C.gate : C.agent)
  const glyph = (c: AgentCard) => (c.status === 'running' ? '◐' : c.status === 'done' ? '✓' : c.status === 'failed' ? '✗' : '■')
  const viewOnPress = (id: string) => () => toggleView($, id, viewed)
  const dismissStale = async (card: AgentCard) => {
    const latest = await $.agent.list().catch(() => null)
    const isThis = (c: AgentCard) => c.id === card.id && c.spawnedAt === card.spawnedAt
    // A roster that cannot be read cannot confirm the card is stale: it reads as running until an event checks again.
    await update($, agents, list => {
      const cards = listOf<unknown>(list).map(normalizeCard)
      if (latest === null) return cards.map(c => (isThis(c) && c.status === 'stale' ? { ...c, status: 'running' } : c))
      return reconcileStale(cards, latest).filter(c => !isThis(c) || c.status !== 'stale')
    })
    await refreshStatus($, cfg)
  }
  const staleTag = (card: AgentCard) => (
    <Button key={`stale-${card.id}`} plain label="stale ×" onPress={() => dismissStale(card)} />
  )
  const toggleCompleted = () =>
    update($, view, x => {
      const cur = normalize(DEFAULT_VIEW, x)
      return { ...cur, completedOpen: !cur.completedOpen }
    })

  const extLabel = (status: string) => (status === 'handed-off' ? 'handed off' : status)

  const workersPanel = (w: number, maxRows?: number, borderless = false) => {
    const allNative = part.visibleNative.slice(0, 6)
    const allExternal = part.visibleExternal.slice(0, 6)
    const allManaged = part.visibleManaged
    const limit = maxRows === undefined ? Number.MAX_SAFE_INTEGER : maxRows
    const shownNative = allNative.slice(0, limit)
    const remAfterNative = Math.max(0, limit - shownNative.length)
    const shownExternal = allExternal.slice(0, remAfterNative)
    const remAfterExternal = Math.max(0, remAfterNative - shownExternal.length)
    const shownManaged = allManaged.slice(0, remAfterExternal)
    const clipped =
      (part.visibleNative.length - shownNative.length) +
      (part.visibleExternal.length - shownExternal.length) +
      (part.visibleManaged.length - shownManaged.length)
    const headerText =
      part.liveCount > 0
        ? `workers · ${part.liveCount} live${part.reviewCount > 0 ? ` · ${part.reviewCount} review` : ''}`
        : part.reviewCount > 0
          ? `needs review (${part.reviewCount})`
          : part.completedCount > 0 || part.visibleNative.length > 0
            ? `workers · ${cards.length + x.cards.length + managedAll.length} completed`
            : 'workers'
    const showDesktopTimeline = ctx.surface !== 'terminal' && cards.length > 0 && part.completedCount === 0
    const showCompletedToggle = part.completedCount > 0 || showDesktopTimeline
    const completedLabel = part.completedCount > 0
      ? `${v.completedOpen ? '▾' : '▸'} ✓ ${part.completedCount} completed`
      : `${v.completedOpen ? '▾' : '▸'} timeline`
    const borderColor = part.liveCount === 0 && part.reviewCount > 0 ? C.amber : C.agent
    const boxProps = borderless
      ? { flexDirection: 'column' as const, width: w }
      : {
          flexDirection: 'column' as const,
          borderStyle: 'round' as const,
          borderColor,
          borderDimColor: part.liveCount === 0 && part.reviewCount === 0 && viewed === null,
          paddingX: 1,
          width: w,
        }

    return (
      <Box {...boxProps}>
        <Box justifyContent="space-between">
          <Text bold color={part.liveCount === 0 && part.reviewCount > 0 ? C.amber : C.agent} wrap="truncate">
            {headerText}
          </Text>
          <Box flexShrink={0} marginLeft={1}>
            {viewed ? (
              <Button key="view-main" plain hotkey="m" label="main view" onPress={() => $.ui.view({})} />
            ) : shownNative.length === 1 ? (
              <Text color={C.faint}>1 transcript</Text>
            ) : shownNative.length > 1 ? (
              <Text color={C.faint}>{`1-${shownNative.length} transcript`}</Text>
            ) : null}
          </Box>
        </Box>
        {shownNative.map((c, i) => {
          const isViewed = viewed === c.id
          const lastTool = c.tools[c.tools.length - 1]
          const sameModel = !c.model || prettyModel(c.model) === modelName
          const detail =
            c.lastStop === 'max_tokens' ? (
              <Text color={C.warn} wrap="truncate"> max_tokens</Text>
            ) : lastTool ? (
              <Text color={lastTool.isError ? C.warn : C.dim} wrap="truncate">{` last: ${lastTool.text}`}</Text>
            ) : !sameModel ? (
              <Text dimColor wrap="truncate">{` ${prettyModel(c.model)}`}</Text>
            ) : c.status === 'running' && c.steps === 0 ? (
              <Text dimColor wrap="truncate"> starting…</Text>
            ) : null
          return (
            <Box key={`worker-${c.id}`} justifyContent="space-between">
              <Box flexShrink={1}>
                <Text color={statusColor(c)} bold={isViewed}>{`${isViewed ? '▶' : glyph(c)} `}</Text>
                <Button key={`card-${c.id}`} plain hotkey={String(i + 1)} label={shorten(cardTitle(c), w < 50 ? 16 : 24)} onPress={viewOnPress(c.id)} />
                {detail}
              </Box>
              <Box flexShrink={0} marginLeft={1}>
                {c.status === 'stale' ? (
                  staleTag(c)
                ) : (
                  <Box>
                    {c.steps > 0 ? <Text dimColor>{`${kTokens(c.ctx)} `}</Text> : null}
                    {clock(`card-clock-${c.id}`, c.spawnedAt, c.endedAt, C.dim)}
                  </Box>
                )}
              </Box>
            </Box>
          )
        })}
        {shownExternal.map(c => (
          <Text key={`ext-${c.id}`} color={c.status === 'failed' ? C.warn : C.agent} wrap="truncate">
            {`· external ${c.provider} · ${extLabel(c.status)}${c.endedAt === null && c.status !== 'running' ? ' · outcome unknown' : ''}`}
          </Text>
        ))}
        {shownManaged.map(c => (
          <Text key={`mgd-${c.spawnKey}`} color={c.status === 'failed' || c.status === 'unavailable' ? C.warn : C.agent} wrap="truncate">
            {`managed ${c.provider} · ${managedLabel(c)}${c.status === 'cancel-requested' ? ' · cancel requested' : ''}${c.phase ? ` · ${c.phase}` : ''} · no transcript`}
          </Text>
        ))}
        {clipped > 0 ? <Text color={C.faint} wrap="truncate">{`+${clipped} more`}</Text> : null}
        {showCompletedToggle ? (
          <Box>
            <Button key="toggle-completed" plain hotkey="h" label={completedLabel} onPress={toggleCompleted} />
          </Box>
        ) : null}
      </Box>
    )
  }

  const expandedCard = cards.find(c => c.id === (viewed ?? v.expanded))
  const expandedPanel = (w: number) =>
    expandedCard ? (
      <Box flexDirection="column" borderStyle="single" borderColor={C.agent} paddingX={1} width={w}>
        {viewed === expandedCard.id ? (
          <Text color={C.agent} wrap="truncate">transcript in main view · its number or m returns</Text>
        ) : v.viewDeny ? (
          <Text color={C.amber} wrap="truncate">{`not shown: ${v.viewDeny}`}</Text>
        ) : null}
        <Text bold wrap="wrap">
          {expandedCard.description || expandedCard.type}
        </Text>
        <Text dimColor wrap="truncate">{`${expandedCard.type} · ${prettyModel(expandedCard.model)} · ${expandedCard.status}${expandedCard.durationMs !== null ? ` · ${fmtDuration(expandedCard.durationMs)}` : ''} · ${plural(expandedCard.steps, 'step')}`}</Text>
        {expandedCard.tools.length === 0 ? <Text color={C.faint}>no tool calls yet</Text> : null}
        {expandedCard.tools.map(n => (
          <Text color={n.isError ? C.warn : C.text} wrap="truncate">
            {`${n.isError ? '✗' : '·'} ${n.text}`}
          </Text>
        ))}
      </Box>
    ) : null

  const loopsPanel = (w: number) => {
    if (lp.length === 0) return null
    const active = lp.filter(l => isLoopActive(l, now)).length
    const dots = lp.slice(-Math.max(4, w - 38))
    return (
      <Box width={w}>
        <Text bold>other loops </Text>
        <Text dimColor>{`${lp.length} seen · ${active} active  `}</Text>
        {dots.map(l => (
          <Text color={isLoopActive(l, now) ? C.agent : l.isDone ? C.dim : C.faint}>{isLoopActive(l, now) ? '●' : l.isDone ? '✓' : '○'}</Text>
        ))}
      </Box>
    )
  }

  const receiptPanel = (w: number) => (
    <Box flexDirection="column" borderStyle="round" borderColor={C.main} borderDimColor={!m.isRunning && !(cfg.moments && t.isReviewing)} paddingX={1} width={w}>
      {m.isRunning ? (
        <Box>
          <Text color={C.main} wrap="truncate">{`◐ back to ${modelName.toLowerCase()} · turn `}</Text>
          <Box flexShrink={0}>{clock('receipt-turn-clock', t.startedAt, null, C.main)}</Box>
          {w >= 60 ? <Text dimColor wrap="truncate">{` · ${plural(t.edits, 'edit')} · ${plural(t.errors, 'error')}`}</Text> : null}
        </Box>
      ) : r ? (
        <Text wrap="truncate">
          <Text color={r.reason === 'answer' ? C.gate : C.warn}>{r.reason === 'answer' ? '✓ ' : '✗ '}</Text>
          <Text>{`last turn ${fmtDuration(r.durationMs)} · ${plural(r.agents, 'agent')} · ${plural(r.edits, 'edit')} · ${plural(r.errors, 'error')}`}</Text>
          {r.costDelta !== null ? <Text color={C.main}>{` · +${fmtUsd(r.costDelta)}`}</Text> : null}
        </Text>
      ) : (
        <Text color={C.faint}>no turn finished yet</Text>
      )}
      {cfg.moments && t.isReviewing ? <Text color={C.arch}>{`${cfg.architectLabel.toLowerCase()} reviewing before done (inferred)`}</Text> : null}
    </Box>
  )
  const colorOf = (l: LogLine) =>
    l.kind === 'error' ? C.warn : l.kind === 'consult' ? C.arch : l.who === 'main' ? C.main : l.who === 'gate' ? C.gate : l.who === 'you' ? C.text : C.agent
  const logPanel = (w: number, nLog: number) => {
    const shownLines = (viewed ? lines.filter(l => l.agentId === viewed) : lines).slice(-nLog)
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={C.faint} paddingX={1} marginTop={1} width={w}>
        <Text dimColor>{viewed ? 'session log · this agent' : 'session log'}</Text>
        {shownLines.length === 0 ? <Text color={C.faint}>nothing yet</Text> : null}
        {shownLines.map(l => (
          <Box>
            <Box width={9} flexShrink={0}>
              <Text color={C.faint}>{fmtClock(l.at)}</Text>
            </Box>
            <Box width={13} flexShrink={0}>
              <Text color={colorOf(l)} bold wrap="truncate">
                {l.who}
              </Text>
            </Box>
            <Text color={l.kind === 'error' ? C.warn : C.text} wrap="truncate">
              {l.text}
            </Text>
          </Box>
        ))}
      </Box>
    )
  }

  const toggleConsultsDrawer = () =>
    update($, view, x => {
      const cur = normalize(DEFAULT_VIEW, x)
      return { ...cur, consultsOpen: !cur.consultsOpen }
    })
  const toggleLogDrawer = () =>
    update($, controls, c => ({ ...normalize(DEFAULT_CONTROLS, c), logVisible: !logShown }))

  const footerBar = (w: number, borderless = false) => {
    const focusHint = !ctx.isFocused ? (w < 52 ? '^X Tab' : 'Ctrl+X Tab to focus') : ''
    const maskHint = hy.masked > 0 ? `${hy.masked} masked` : ''
    const rightText = [maskHint, focusHint].filter(Boolean).join(' · ')
    const gateChip = `${cfg.gateLabel.toLowerCase()}${att.liveGrants > 0 ? ` (${att.liveGrants})` : ''}${gateDrawerOpen ? ' ▾' : ''}`
    const archChip = `${cfg.architectLabel.toLowerCase()}${consultsDrawerOpen ? ' ▾' : ''}`
    const logChip = `log${logShown ? ' ▾' : ''}`
    return (
      <Box justifyContent="space-between" width={w} paddingX={borderless ? 0 : 2}>
        <Box columnGap={w < 48 ? 1 : 2}>
          {gateAllowed ? <Button key="drawer-gate" plain hotkey="g" label={gateChip} onPress={toggleGateDrawer} /> : null}
          {cfg.panels.includes('architect') && a.consults.length > 0 ? (
            <Button key="drawer-consults" plain hotkey="c" label={archChip} onPress={toggleConsultsDrawer} />
          ) : null}
          <Button key="drawer-log" plain hotkey="l" label={logChip} onPress={toggleLogDrawer} />
        </Box>
        {rightText ? (
          <Box flexShrink={0} marginLeft={1}>
            <Text dimColor wrap="truncate">{rightText}</Text>
          </Box>
        ) : null}
      </Box>
    )
  }

  const svgLanes =
    ctx.surface !== 'terminal' && cards.length > 0 && Boolean(v.completedOpen)
      ? (() => {
          if (!('Svg' in els)) return null
          const { Svg } = els
          const rowH = 18
          const pxW = 520
          const geo = lanes(cards.slice(-10), now, 100)
          const rects = cards
            .slice(-10)
            .map((c, i) => {
              const gm = geo[i]
              const x = 150 + ((gm?.before ?? 0) / 100) * (pxW - 160)
              const wpx = Math.max(3, ((gm?.bar ?? 1) / 100) * (pxW - 160))
              const fill = c.status === 'running' ? SVG_COLORS.running : c.status === 'done' ? SVG_COLORS.done : c.status === 'failed' ? SVG_COLORS.failed : SVG_COLORS.other
              const label = shorten(cardTitle(c), 22).replace(/[<&>]/g, '')
              return `<text x="4" y="${i * rowH + 13}" font-size="11" fill="${SVG_COLORS.label}">${label}</text><rect x="${x}" y="${i * rowH + 4}" width="${wpx}" height="10" rx="3" fill="${fill}"/>`
            })
            .join('')
          const svgH = Math.min(10, cards.length) * rowH + 4
          return (
            <Svg
              source={`<svg xmlns="http://www.w3.org/2000/svg" width="${pxW}" height="${svgH}" viewBox="0 0 ${pxW} ${svgH}">${rects}</svg>`}
              alt={`${plural(cards.length, 'agent')} on a time axis`}
              width={pxW}
              height={svgH}
            />
          )
        })()
      : null

  return {
    modelName, cachePct, advising, part, s, att, gateAllowed, gateDrawerOpen, logShown, showMain, showAdvisor,
    consultsDrawerOpen, showWorkers, showLoops, showReceipt, clock, hairline, mainPanel, lastConsult, latestAdvice, advisorPanel,
    consultsPanel, attentionParts, permissionBanner, gatePanel, statusColor, glyph, staleTag, extLabel, workersPanel,
    expandedCard, expandedPanel, loopsPanel, receiptPanel, logPanel, footerBar, svgLanes,
  }
}

export const register: Register = (on, options) => {
  const cfg = parseConfig(options)
  const C = PALETTES[cfg.palette]
  const memory = grantMemory()
  let endedSessionId: string | null = null
  let externalSequence = 0
  let interventionEnabled = true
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
    await $.command.register({
      name: 'flightdeck',
      description: 'Flightdeck dashboard, session id, gate and log controls, reset, audit, and layout',
      argumentHint: '[open|close|id|reset|audit|layout|gate|log|intervention]',
    })
    await resetUnlessCurrentSchema($)
    await update($, external, state => {
      const x = normalize(EMPTY_EXTERNAL, state)
      return { ...x, cards: listOf<ExternalState['cards'][number]>(x.cards).map(c => c.status === 'running' ? { ...c, status: 'unknown' as const } : c), notices: [] }
    })
    await forgetSession($, memory)
    interventionEnabled = (await getControls($)).intervention
    // A host without usage (headless, an SDK host, a session not yet bound) just starts without it.
    const u = await $.session.usage().catch(() => null)
    if (u) {
      await update($, usage, x => ({
        ...normalize(DEFAULT_USAGE, x),
        pct: u.context.percent ?? null,
        tokens: u.context.tokens ?? null,
        window: u.context.window,
        costUsd: u.cost?.usd ?? null,
        limits: u.rateLimits.map(limitOf),
      }))
    }
    if (cfg.openOnStart) void openPane($).catch(() => undefined)
    await checkStale($)
    await refreshStatus($, cfg)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    endedSessionId = scrub(e.sessionId, CAP.sessionId).text
    stopManaged()
    $.ui.invalidate('ui.render')
    await forgetSession($, memory)
    if (e.reason === 'clear' || e.reason === 'resume') {
      await resetSession($)
      await refreshStatus($, cfg)
    }
    return next(e)
  })

  on('command.run', { command: 'flightdeck' }, async ($, e) => {
    const [verb = 'open', arg = ''] = e.args.trim().split(/\s+/)
    if (verb === 'close') {
      await $.ui.close({ id: PANE })
      return { text: 'Flightdeck closed.' }
    }
    if (verb === 'id') {
      const currentSessionId = scrub(await $.session.id().catch(() => ''), CAP.sessionId).text
      const sessionId = currentSessionId && currentSessionId !== endedSessionId ? currentSessionId : 'unavailable'
      return { text: `Flightdeck session id: ${sessionId}` }
    }
    if (verb === 'gate' && (arg === 'show' || arg === 'hide')) {
      const show = arg === 'show'
      await update($, controls, c => ({ ...normalize(DEFAULT_CONTROLS, c), gateVisible: show }))
      await update($, view, x => {
        const cur = normalize(DEFAULT_VIEW, x)
        return show ? { ...cur, gateExpanded: true } : { ...cur, gateExpanded: false, gateOpen: null, armed: null }
      })
      return { text: `Flightdeck gate panel ${show ? 'shown' : 'hidden'}; native permissions unchanged.${show ? ' In inline mini layout, run /flightdeck layout compact to open the full drawer.' : ''}` }
    }
    if (verb === 'log' && (arg === 'show' || arg === 'hide')) {
      const show = arg === 'show'
      await update($, controls, c => ({ ...normalize(DEFAULT_CONTROLS, c), logVisible: show }))
      return { text: `Flightdeck session log ${show ? 'shown' : 'hidden'}; bounded collection continues.${show ? ' In inline mini layout, run /flightdeck layout compact to view the log drawer.' : ''}` }
    }
    if (verb === 'intervention' && (arg === 'on' || arg === 'off')) {
      if (arg === 'off') {
        interventionEnabled = false
        memory.reset()
        await update($, gate, g => clearGrants(normalizeGate(g)))
      }
      await update($, controls, c => ({ ...normalize(DEFAULT_CONTROLS, c), intervention: arg === 'on' }))
      if (arg === 'on') interventionEnabled = true
      return { text: `Flightdeck approval and retry ${arg}; native permissions unchanged.` }
    }
    if (verb === 'reset') {
      stopManaged()
      $.ui.invalidate('ui.render')
      await forgetSession($, memory)
      await resetSession($)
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
      const layout: Layout | null = arg === 'compact' || arg === 'wide' || arg === 'auto' || arg === 'mini' ? arg : null
      if (!layout) return { text: 'Usage: /flightdeck layout auto|compact|wide|mini' }
      await update($, view, v => ({ ...normalize(DEFAULT_VIEW, v), layout }))
      const opened = await openPane($)
      return { text: opened.isPlaced ? `Flightdeck layout: ${layout}.` : `Layout set to ${layout}; the pane is not shown yet: ${opened.reason}` }
    }
    const opened = await openPane($)
    if (!opened.isPlaced) return { text: `Flightdeck is not shown yet: ${opened.reason}` }
    return { text: 'Flightdeck opened. Focus it with ctrl+x tab; 1-6 inspect a worker, m returns to main, g toggles gate, c advisor history, h completed workers, l session log.' }
  })

  const sources = promptSources()
  // Not classic.UserPromptSubmit: a seated cc-plugin-sec-default skips user plugins on every classic event.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') {
      const notice = externalNotice(e.text, await $.clock.now())
      if (notice) await update($, external, state => noticeExternal(normalize(EMPTY_EXTERNAL, state), notice))
    }
    sources.submit(e.text, e.origin?.kind)
    return next(e)
  })

  // Plan mode adds a row to every main-loop request while it is on, and one exit row when it ends.
  on('prompt.attachment', async ($, e, next) => {
    if (!e.agentId && PLAN_ROWS.has(e.type)) await noteMode($, 'plan')
    else if (!e.agentId && e.type === 'plan_mode_exit') await leavePlan($)
    return next(e)
  })

  on('agent.offer', async ($, e, next) => {
    const offered = await next(e)
    if (cfg.architect.test(e.agent) || (cfg.matchDescriptions && cfg.architect.test(e.description))) {
      // Offered every turn: the name is counted once, when it joins the roster.
      const name = scrub(e.agent, CAP.name)
      if (!(await getRoster($)).architectTypes.includes(name.text)) {
        await tally($, name)
        await update($, roster, r => {
          const x = normalize(DEFAULT_ROSTER, r)
          return x.architectTypes.includes(name.text) ? x : { architectTypes: [...listOf<SafeText>(x.architectTypes), name.text].slice(-20) }
        })
      }
    }
    return offered
  })

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) $.ui.invalidate('ui.render')
    const [now, cost] = await Promise.all([$.clock.now(), costNow($)])
    await update($, turn, () => ({ ...DEFAULT_TURN, startedAt: now, costAtStart: cost }))
    await update($, main, m => ({ ...normalize(DEFAULT_MAIN, m), isRunning: true }))
    if (!e.agentId && (await checkStale($))) await refreshStatus($, cfg)
    const source = sources.start(e.text)
    const back = e.text && isEngineTurn(source) ? handbackOf(e.text) : null
    const a = back ? await getArchitect($) : null
    if (back && a && a.ids.includes(back.from)) {
      await noteAdvice($, cfg, back.body, back.from)
    } else if (e.text) {
      const p = promptLine(e.text, source)
      await say($, p.who, p.text)
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    // The main loop's model is known when its request starts; a long first request shouldn't read "—".
    if (!e.agentId) {
      await update($, main, m => {
        const x = normalize(DEFAULT_MAIN, m)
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
      // A server-side review tool never reaches tool.call: the step's result lists it, with its own times.
      // Like the speed below, a consult is a pane reading and must not fail the request.
      await noteServerConsults($, cfg, result.serverToolUses ?? []).catch(() => undefined)
      const speed = result.usage && stopAt !== null ? stepSpeed(sentAt, firstAt, stopAt, result.usage.output_tokens) : null
      const cachePct = cacheReadPct(result.usage)
      // Speed and cache reuse are pane readings: failing to keep them must not fail the request.
      if (speed || result.usage !== undefined) {
        await update($, main, m => ({
          ...normalize(DEFAULT_MAIN, m),
          ...(speed ? { speed } : {}),
          cachePct,
        })).catch(() => undefined)
      }
      return result
    }
    const result = yield* next(e)
    const id = e.agentId
    const [cards, a] = await Promise.all([getCards($), getArchitect($)])
    if (cards.some(c => c.id === id)) {
      const step = { model: e.model, usage: result.usage, stopReason: result.stopReason }
      await update($, agents, list => listOf<unknown>(list).map(normalizeCard).map(c => (c.id === id ? applyStep(c, step) : c)))
      if (result.stopReason === 'max_tokens') await say($, await whoIs($, id), 'hit max_tokens', 'error', id)
    } else if (!a.ids.includes(id)) {
      const now = await $.clock.now()
      await update($, loops, l => stepLoop(listOf<Loop>(l), id, now))
    }
    return result
  })

  on('session.measure', async ($, e, next) => {
    await update($, usage, x => ({
      ...normalize(DEFAULT_USAGE, x),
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
    const done = await next(e)
    if (!e.agentId && e.trigger !== 'precompute') {
      const now = await $.clock.now()
      await update($, usage, x => {
        const u = normalize(DEFAULT_USAGE, x)
        return { ...u, compactions: u.compactions + 1, lastCompactAt: now }
      })
      await say($, 'main', `context compacted (${e.trigger})`)
    }
    return done
  })

  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const [currentControls, currentMain] = await Promise.all([getControls($), getMain($)])
    const epoch = memory.epoch
    const enabled = interventionEnabled && currentControls.intervention
    const subject = enabled ? askSubject(verdict, e.tool, e.input, currentMain.mode, e.approver) : null
    const grantFrom = subject === null ? null : memory.allows(subject)
    const detail = toolDetail(e.tool, e.input)
    const answer = grantFrom === null ? verdict : grantedVerdict(detail.text)
    if (e.tool_use_id) {
      const isHeld = subject !== null && grantFrom === null
      if (isHeld) {
        const line = subjectLine(e.tool, e.input, markOf(subject))
        await tally($, line)
        if (interventionEnabled && epoch === memory.epoch) memory.hold(e.tool_use_id, subject, line.text)
      }
      const cause = kept(denyCause(verdict), CAP.cause)
      await tally($, detail, cause)
      const base = { id: e.tool_use_id, bucket: bucketOf(e.tool), detail: detail.text, agentId: e.agentId ?? null, at: await $.clock.now() }
      let check = checkOf(base, verdict, { isGranted: false, approvable: false, cause: cause.text })
      await update($, gate, g => {
        const active = interventionEnabled && epoch === memory.epoch
        check = checkOf(base, verdict, { isGranted: active && grantFrom !== null, approvable: active && isHeld, cause: cause.text })
        const recorded = recordCheck(normalizeGate(g), check)
        return active && grantFrom !== null ? useGrant(recorded, grantFrom) : recorded
      })
      if (grantFrom !== null && interventionEnabled && epoch === memory.epoch) await say($, 'gate', `allowed by your approval · ${check.detail}`, 'info', check.agentId)
      // The status line updates when the call settles; only a refusal ends here.
      if (check.verdict === 'deny') {
        await say($, 'gate', `denied by ${check.by} · ${check.detail}`, 'error', check.agentId)
        await refreshStatus($, cfg)
      }
    }
    return interventionEnabled && epoch === memory.epoch ? answer : verdict
  })

  on('tool.call', async ($, e, next) => {
    const provider = e.tool === 'Bash' ? externalProvider(e.command) : null
    const callId = provider ? externalId(e.tool_use_id) : null
    const startedAt = callId ? await $.clock.now() : 0
    const sequence = callId ? ++externalSequence : 0
    if (provider && callId) {
      await update($, external, state => startExternal(normalize(EMPTY_EXTERNAL, state), {
        kind: 'external', id: callId, taskId: null, provider, status: 'running', sequence, startedAt, endedAt: null,
      }))
    }
    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } catch (error) {
      if (callId) await update($, external, state => abortExternal(normalize(EMPTY_EXTERNAL, state), callId, sequence, startedAt))
      throw error
    }
    if (callId) {
      const result = ran.result
      const backgroundId = typeof result === 'object' && result !== null && 'backgroundTaskId' in result ? externalId(result.backgroundTaskId) : null
      const at = await $.clock.now()
      await update($, external, state => finishExternal(normalize(EMPTY_EXTERNAL, state), callId, sequence, startedAt, backgroundId, ran.isError === true || ran.deny !== undefined, at))
    }
    const refuser = refuserOf(e.tool, ran)
    const didRun = refuser === null
    const isSettled = await settleCalls($, memory, [e.tool_use_id], didRun ? { didRun } : { didRun, refuser })
    // A seated cc-plugin-sec-default skips prompt.attachment for installed mods, so Claude's own plan-mode tools also count.
    if (!e.agentId && didRun && ran.isError !== true) {
      if (e.tool === 'EnterPlanMode') await noteMode($, 'plan')
      else if (e.tool === 'ExitPlanMode') await leavePlan($)
    }
    // A background agent hands its report back through this tool; an architect's report is its advice.
    if (String(e.tool) === 'SubagentHandback') {
      const message = (e as unknown as { message?: unknown }).message
      const a = e.agentId ? await getArchitect($) : null
      if (a && e.agentId && a.ids.includes(e.agentId) && typeof message === 'string') await noteAdvice($, cfg, message, e.agentId)
      return ran
    }
    if (e.tool === 'Agent') {
      if (isSettled) await refreshStatus($, cfg)
      return ran
    }
    const hasFailed = didRun && ran.isError === true
    const isEdit = !hasFailed && didRun && EDIT_TOOLS.has(e.tool)
    const t0 = await getTurn($)
    if (isEdit || hasFailed || (!e.agentId && t0.errorStreak > 0)) {
      await update($, turn, t => afterCall(normalize(DEFAULT_TURN, t), { inSubagent: Boolean(e.agentId), hasFailed, isEdit }))
    }
    const detail = toolDetail(e.tool, e)
    if (e.agentId || !didRun || hasFailed || isEdit) await tally($, detail)
    const text = detail.text
    if (e.agentId) {
      const id = e.agentId
      await update($, agents, list =>
        listOf<unknown>(list)
          .map(normalizeCard)
          .map(c => (c.id === id ? noteTool(c, { text, isError: hasFailed || !didRun }) : c)),
      )
    }
    // The log keeps what is worth a glance: refusals, errors and edits; the rest is on the cards.
    if (!didRun) await say($, await whoIs($, e.agentId), `${text}  denied`, 'error', e.agentId ?? null)
    else if (hasFailed) await say($, await whoIs($, e.agentId), `${text}  ✗`, 'error', e.agentId ?? null)
    else if (isEdit) await say($, await whoIs($, e.agentId), text, 'info', e.agentId ?? null)
    if (isSettled || !didRun) await refreshStatus($, cfg)
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (!e.parentAgentId) await noteMode($, e.permissionMode)
    if (started.deny !== undefined || !started.agentId) return started
    const id = started.agentId
    if (await isArchitectType($, cfg, e.subagentType)) {
      await update($, architect, a => {
        const x = normalize(DEFAULT_ARCHITECT, a)
        return { ...x, ids: [...listOf<string>(x.ids), id].slice(-40) }
      })
      await update($, loops, l => listOf<Loop>(l).filter(x => x.id !== id))
      await consultStarted($, cfg, id, consultVia(e.subagentType), undefined, kept(e.description, CAP.description))
      return started
    }
    // The engine wakes a finished agent under its own id, e.g. when its background task ends: revive the card, never draw a second
    if ((await getCards($)).some(c => c.id === id)) {
      await update($, agents, list =>
        listOf<unknown>(list)
          .map(normalizeCard)
          .map(c => (c.id === id ? { ...c, status: 'running', endedAt: null, durationMs: null } : c)),
      )
      await say($, await whoIs($, id), 'woken', 'info', id)
      await refreshStatus($, cfg)
      return started
    }
    const [type, description] = await Promise.all([scrubAndTally($, e.name ?? e.subagentType, CAP.name), scrubAndTally($, e.description, CAP.description)])
    const card: AgentCard = {
      ...normalizeCard({}),
      id,
      type,
      model: started.model,
      description,
      spawnedAt: await $.clock.now(),
    }
    await update($, agents, list => [...listOf<unknown>(list).map(normalizeCard), card].slice(-24))
    await update($, loops, l => listOf<Loop>(l).filter(x => x.id !== id))
    await say($, shorten(cardTitle(card), 12), `spawned · ${card.type}`, 'info', id)
    await refreshStatus($, cfg)
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const id = e.agentId
    const open = pendingAsks(await getGate($), id ?? null)
    if (await settleCalls($, memory, open.map(c => c.id), { didRun: false, refuser: null })) {
      for (const c of open) await say($, await whoIs($, id), `${c.detail}  denied`, 'error', id ?? null)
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
      await update($, main, m => ({ ...normalize(DEFAULT_MAIN, m), isRunning: false }))
      await checkStale($)
      await refreshStatus($, cfg)
      return done
    }
    if ((await getArchitect($)).ids.includes(id)) {
      await consultEnded($, cfg, e.answer, id)
      return done
    }
    const cards = await getCards($)
    if (cards.some(c => c.id === id)) {
      const status = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'failed'
      await update($, agents, list =>
        listOf<unknown>(list)
          .map(normalizeCard)
          .map(c => (c.id === id ? { ...c, status, endedAt: now, durationMs: e.durationMs } : c)),
      )
      const card = cards.find(c => c.id === id)
      const took = card ? fmtDuration(now - card.spawnedAt) : ''
      await say($, await whoIs($, id), status === 'done' ? `done · ${took}` : status, status === 'done' ? 'done' : 'error', id)
    } else {
      await update($, loops, l => listOf<Loop>(l).map(x => (x.id === id ? { ...x, isDone: true, lastAt: now } : x)))
    }
    await refreshStatus($, cfg)
    return done
  })

  // ---------------------------------------------------------------- drawing

  // ---------------------------------------------------------------- drawing

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const deck = await loadDeck($)
    const managedAll = managedView()
    const { main: m, usage: u, architect: a, gate: g, cards, external: x, controls: control, turn: t, receipt: r, view: v, hygiene: hy } = deck
    const layout = paneLayout({ layout: v.layout ?? cfg.layout, surface: e.surface, props: e.props, viewport: e.viewport })
    if (layout.kind === 'hidden') return <Box width={0} height={0} />
    const viewed = e.props.view?.agentId ?? null
    const {
      modelName, cachePct, advising, part, s, att, gateAllowed, gateDrawerOpen, logShown, showMain, showAdvisor,
      consultsDrawerOpen, showWorkers, showLoops, showReceipt, clock, hairline, mainPanel, lastConsult, latestAdvice,
      advisorPanel, consultsPanel, attentionParts, permissionBanner, gatePanel, statusColor, glyph, staleTag, extLabel,
      workersPanel, expandedCard, expandedPanel, loopsPanel, receiptPanel, logPanel, footerBar, svgLanes,
    } = sections($, els, deck, {
      cfg,
      C,
      memory,
      enabled: () => interventionEnabled,
      managed: managedAll,
      viewed,
      isFocused: e.props.isFocused,
      surface: e.surface,
    })
    const W = layout.columns
    const isWide = layout.kind === 'wide'
    const colW = layout.kind === 'wide' ? layout.columnWidth : W

    const borderExtra = layout.kind === 'narrow' ? 0 : 2
    const mainUsed = showMain ? 4 + borderExtra : 0
    const advisorUsed = showAdvisor ? 2 + borderExtra : 0
    const workersUsed = showWorkers
      ? 2 + borderExtra + Math.min(6, part.visibleNative.length) + Math.min(6, part.visibleExternal.length) + part.visibleManaged.length
      : 0
    const loopsUsed = showLoops ? 1 : 0
    const topUsed = isWide ? Math.max(mainUsed + advisorUsed, workersUsed + loopsUsed) : mainUsed + advisorUsed + workersUsed + loopsUsed
    const used =
      topUsed +
      (gateDrawerOpen ? 8 + (v.gateOpen === 'denied' ? 8 : v.gateOpen ? 5 : 0) : att.hasActionable ? 1 : 0) +
      (expandedCard ? 7 : 0)
    const bodyRows = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? 40
    const nLog = logRows(bodyRows, used)

    const renderMini = (maxRows: number) => {
      const wantGate = gateAllowed && (att.hasActionable || s.deny > 0 || (control.gateVisible === true && g.recent.length > 0))
      const showMiniGate = wantGate && (att.hasActionable ? maxRows >= 2 : maxRows >= 3)
      const wantFooter = (!m.isRunning && Boolean(r)) || hy.masked > 0
      const showMiniFooter = wantFooter && maxRows >= 1 + Number(showMiniGate) + 1
      const fixedRows = 1 + Number(showMiniGate) + Number(showMiniFooter)
      const availableRows = Math.max(0, maxRows - fixedRows)
      const totalWorkers = cards.length + x.cards.length + managedAll.length
      const agentSlots = Math.min(3, Math.max(0, availableRows - Number(totalWorkers > Math.min(3, availableRows))))
      const orderedNative = [
        ...cards.filter(c => c.id === viewed),
        ...cards.filter(c => c.id !== viewed && c.status === 'running'),
        ...cards.filter(c => c.id !== viewed && c.status !== 'running' && (c.status === 'stale' || c.status === 'failed' || c.lastStop === 'max_tokens')),
        ...cards.filter(c => c.id !== viewed && c.status !== 'running' && c.status !== 'stale' && c.status !== 'failed' && c.lastStop !== 'max_tokens').reverse(),
      ]
      const orderedExternal = [
        ...x.cards.filter(c => c.status === 'running' || c.status === 'handed-off'),
        ...x.cards.filter(c => c.status === 'failed' || c.status === 'cancelled' || c.status === 'unknown'),
        ...x.cards.filter(c => c.status === 'completed').reverse(),
      ]
      const live = orderedNative.slice(0, agentSlots)
      const externalSlots = Math.max(0, agentSlots - live.length)
      const liveExternal = externalSlots > 0 ? orderedExternal.slice(0, externalSlots) : []
      const managedSlots = Math.max(0, externalSlots - liveExternal.length)
      const liveManaged = managedSlots > 0 ? managedAll.slice(0, managedSlots) : []
      const hidden = totalWorkers - (live.length + liveExternal.length + liveManaged.length)
      const mg = u.pct !== null ? gauge(u.pct, 6) : null
      const lastDenial = [...g.recent].reverse().find(c => c.verdict === 'deny')

      return (
        <Box flexDirection="column" width={W}>
          <Box justifyContent="space-between" width={W}>
            <Box flexShrink={1}>
              <Text wrap="truncate">
                <Text color={C.main} bold>{modelName}</Text>
                <Text color={m.isRunning ? C.main : C.dim}>{m.isRunning ? ' ● working' : ' ○ idle'}</Text>
                {mg ? <Text dimColor> · ctx </Text> : null}
                {mg ? <Text color={(u.pct ?? 0) >= 80 ? C.warn : C.main}>{mg.on}</Text> : null}
                {mg ? <Text color={C.faint}>{mg.off}</Text> : null}
                {mg ? <Text>{` ${Math.round(u.pct ?? 0)}%`}</Text> : null}
                {u.compactions > 0 ? <Text color={C.amber}>{` ⟲${u.compactions}`}</Text> : null}
                {u.costUsd !== null ? <Text dimColor>{` · ${fmtUsd(u.costUsd)}`}</Text> : null}
                {showAdvisor ? <Text color={C.arch}>{` · ${cfg.architectLabel.toLowerCase()} ${advising ? 'advising' : a.consults.length}`}</Text> : null}
              </Text>
            </Box>
            {viewed ? (
              <Box flexShrink={0} marginLeft={1}>
                <Button key="view-main" plain hotkey="m" label="main view" onPress={() => $.ui.view({})} />
              </Box>
            ) : null}
          </Box>
          {showMiniGate ? (
            att.hasActionable ? (
              <Text color={att.pending > 0 ? C.amber : C.warn} bold wrap="truncate">
                {`! ${attentionParts.join(' · ')}`}
              </Text>
            ) : s.deny > 0 ? (
              <Text color={C.warn} wrap="truncate">
                {`${cfg.gateLabel.toLowerCase()} ✗ ${s.deny} denied${lastDenial ? ` · recent ${lastDenial.detail}` : ''}`}
              </Text>
            ) : (
              <Text dimColor wrap="truncate">
                {`${cfg.gateLabel.toLowerCase()} ${plural(s.total, 'check')} · /flightdeck layout compact for drawer`}
              </Text>
            )
          ) : null}
          {live.map(c => (
            <Box key={`mini-agent-${c.id}`}>
              <Text color={statusColor(c)}>{`${viewed === c.id ? '▶' : glyph(c)} `}</Text>
              <Box width={Math.max(10, W - 30)}>
                <Text wrap="truncate">{cardTitle(c)}</Text>
              </Box>
              {c.status === 'stale' ? staleTag(c) : (
                <>
                  <Text dimColor>{c.steps > 0 ? ` ctx ${kTokens(c.ctx)} ` : ' '}</Text>
                  {clock(`mini-clock-${c.id}`, c.spawnedAt, c.endedAt, C.dim)}
                </>
              )}
            </Box>
          ))}
          {liveExternal.map(c => (
            <Text key={`mini-ext-${c.id}`} color={c.status === 'failed' ? C.warn : C.agent} wrap="truncate">
              {`external ${c.provider} · ${extLabel(c.status)}`}
            </Text>
          ))}
          {liveManaged.map(c => (
            <Text key={`mini-mgd-${c.spawnKey}`} color={c.status === 'failed' || c.status === 'unavailable' ? C.warn : C.agent} wrap="truncate">
              {`managed ${c.provider} · ${managedLabel(c)}${c.phase ? ` · ${c.phase}` : ''}`}
            </Text>
          ))}
          {hidden > 0 && availableRows > 0 ? (
            <Text color={C.faint} wrap="truncate">{`+${plural(hidden, 'more agent')} · /flightdeck layout compact for all`}</Text>
          ) : null}
          {showMiniFooter ? (
            <Box>
              {!m.isRunning && r ? (
                <Text dimColor wrap="truncate">
                  {`last ${fmtDuration(r.durationMs)} · ${plural(r.edits, 'edit')} · ${plural(r.errors, 'error')}${r.costDelta !== null ? ` · +${fmtUsd(r.costDelta)}` : ''}`}
                </Text>
              ) : null}
              {hy.masked > 0 ? (
                <Box flexShrink={0}>
                  {!m.isRunning && r ? <Text dimColor> · </Text> : null}
                  <Text dimColor>{`${hy.masked} masked`}</Text>
                </Box>
              ) : null}
            </Box>
          ) : null}
        </Box>
      )
    }

    if (layout.kind === 'mini') return renderMini(layout.rows)

    const showBanner = gateAllowed && !gateDrawerOpen && att.hasActionable

    if (layout.kind === 'narrow') {
      const mainRows = showMain
        ? 1 +
          Number(u.pct !== null || cachePct !== null) +
          Number(u.costUsd !== null || u.limits.length > 0) +
          Number(m.isRunning || Boolean(r)) +
          Number(cfg.moments && m.isRunning && t.isReviewing)
        : 0
      const advisorRows = showAdvisor ? 1 + Number(Boolean(latestAdvice)) + Number(cfg.moments && Boolean(lastConsult)) : 0
      const workerCoreRows = showWorkers ? Math.min(6, part.visibleNative.length) + Math.min(6, part.visibleExternal.length) + part.visibleManaged.length : 0
      const hasCapOverflow = showWorkers && (part.visibleNative.length > 6 || part.visibleExternal.length > 6)
      const completedToggleRows = showWorkers && part.completedCount > 0 ? 1 : 0
      const budget = narrowBudget(layout.rows, {
        mainRows,
        bannerRows: Number(showBanner),
        advisorRows,
        workerHeaderRows: showWorkers ? 1 : 0,
        workerCoreRows,
        hasCapOverflow,
        completedToggleRows,
        footerRows: 1,
      })
      if (!budget.fits) return renderMini(Math.min(8, layout.rows))
      return (
        <Box flexDirection="column" width={W}>
          {showMain ? mainPanel(W, true) : null}
          {showBanner ? permissionBanner(W, true) : null}
          {showWorkers && showMain ? hairline(W) : null}
          {showWorkers ? workersPanel(W, budget.maxWorkers, true) : null}
          {expandedCard ? expandedPanel(W) : null}
          {showAdvisor && (showMain || showWorkers) ? hairline(W) : null}
          {showAdvisor ? advisorPanel(W, true) : null}
          {showLoops ? loopsPanel(W) : null}
          {showReceipt ? receiptPanel(W) : null}
          {gateDrawerOpen ? gatePanel(W) : null}
          {consultsDrawerOpen ? consultsPanel(W) : null}
          {logShown ? logPanel(W, nLog) : null}
          {hairline(W)}
          {footerBar(W, true)}
        </Box>
      )
    }

    const hasRight = showWorkers || showLoops || showReceipt
    const leftW = isWide && hasRight ? colW : W
    const renderCompactPanel = (p: Panel, w: number) => {
      if (p === 'main' && showMain) {
        return (
          <Box key="panel-main" flexDirection="column" width={w}>
            {mainPanel(w, false)}
            {showBanner ? permissionBanner(w) : null}
          </Box>
        )
      }
      if (p === 'gate' && !showMain && showBanner) return <Box key="panel-gate-banner" width={w}>{permissionBanner(w)}</Box>
      if (p === 'agents' && showWorkers) return <Box key="panel-agents" width={w}>{workersPanel(w)}</Box>
      if (p === 'architect' && showAdvisor) return <Box key="panel-architect" width={w}>{advisorPanel(w)}</Box>
      if (p === 'loops' && showLoops) return <Box key="panel-loops" width={w}>{loopsPanel(w)}</Box>
      if (p === 'receipt' && showReceipt) return <Box key="panel-receipt" width={w}>{receiptPanel(w)}</Box>
      return null
    }

    return (
      <Box flexDirection="column" width={W}>
        {isWide && hasRight ? (
          <Box columnGap={2} width={W}>
            <Box flexDirection="column" width={colW}>
              {showMain ? mainPanel(colW, false) : null}
              {showAdvisor ? advisorPanel(colW) : null}
            </Box>
            <Box flexDirection="column" width={colW}>
              {showWorkers ? workersPanel(colW) : null}
              {showLoops ? loopsPanel(colW) : null}
              {showReceipt ? receiptPanel(colW) : null}
            </Box>
          </Box>
        ) : (
          <Box flexDirection="column" width={leftW}>
            {cfg.panels.map(p => renderCompactPanel(p, leftW))}
          </Box>
        )}
        {isWide && hasRight && showBanner ? permissionBanner(W) : null}
        {expandedCard ? expandedPanel(W) : null}
        {gateDrawerOpen ? gatePanel(W) : null}
        {consultsDrawerOpen ? consultsPanel(W) : null}
        {svgLanes}
        {logShown ? logPanel(W, nLog) : null}
        {footerBar(W)}
      </Box>
    )
  })
}
