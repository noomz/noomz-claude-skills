import { expect, test } from 'claude-code/testing'
import type { Gate } from '../types'
import { DEFAULT_GATE, recordCheck, settleCheck, takeBackCheck, normalizeGate } from '../hooks/core'
import { gateAttention, isJudged } from '../hooks/grants'
import type { SafeText } from '../hooks/hygiene'
import { gateRows, gateTrigger } from '../hooks/sections'
import type { On } from './store'
import { flightdeck, stateStoreWithoutRedraw } from './store'

// B60: in auto mode every checked call opened GATE for the moment the classifier took, then gave the tab back.

const pane = (columns: number, rows = 40) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  viewport: { columns: columns + 60, rows: rows + 4 },
  props: { title: 'Flightdeck', placement: 'dock' as const, columns, isFocused: true, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows, contentRows: 0 }, view: {} },
})

const engine = (on: On, clock: { now: number }, mode: string) => {
  const values = stateStoreWithoutRedraw(on)
  values.set('engine/mode/', { value: mode, version: 1 })
  on('clock.now', () => ({ value: clock.now }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'w1' }) as never)
  return values
}
const spawn = { prompt: 'go', description: 'worker', subagentType: 'Explore', tool_use_id: 'sp1', provider: { plugin: 'engine', tier: 'core' as const }, parentModel: 'claude-opus-5-5', background: true, fork: false }
const drawnTab = async (ui: { drawn: () => Promise<unknown> }) => {
  const root = (await ui.drawn()) as { children?: { props?: { key?: string } }[] }
  return (root.children ?? []).map(c => c?.props?.key).find(k => k?.startsWith('section-'))
}

test('B60: in auto mode a call the classifier is checking leaves the tab, the counts and the attention row as they were', async ($, on) => {
  const clock = { now: 1_000 }
  const values = engine(on, clock, 'auto')
  on('tool.check', () => ({ decision: 'ask' }))
  await $.agent.spawn(spawn as never)
  const ui = await $.ui.mount(pane(53))
  expect(await drawnTab(ui), 'control: the live worker holds the tab').toBe('section-agents')
  const before = JSON.stringify(await ui.drawn())
  clock.now = 2_000
  await $.tool.check({ tool: 'Bash', input: { command: 'touch a' }, tool_use_id: 'k1' } as never)
  expect((flightdeck(values).gate as Gate).recent.at(-1)?.verdict, 'control: the ask is recorded').toBe('ask')
  clock.now = 1_000
  await ui.redraw()
  expect(await drawnTab(ui)).toBe('section-agents')
  expect(await ui.find({ text: /pending/ })).toBeUndefined()
  expect(JSON.stringify(await ui.drawn())).toBe(before)
  await ui.unmount()
})

for (const [name, mode, tool, verdict] of [
  ['outside auto mode', 'default', 'Bash', { decision: 'ask' }],
  ["a settings rule's ask in auto mode", 'auto', 'Bash', { decision: 'ask', rule: 'Bash(touch:*)' }],
  ['a question to the person in auto mode', 'auto', 'AskUserQuestion', { decision: 'ask' }],
  ['a plan to approve in auto mode', 'auto', 'ExitPlanMode', { decision: 'ask' }],
] as const)
  test(`B60: ${name} still waits on the person and opens GATE`, async ($, on) => {
    const clock = { now: 1_000 }
    engine(on, clock, mode)
    on('tool.check', () => verdict as never)
    await $.agent.spawn(spawn as never)
    clock.now = 2_000
    await $.tool.check({ tool, input: { command: 'touch a' }, tool_use_id: 'k1' } as never)
    const ui = await $.ui.mount(pane(53))
    expect(await drawnTab(ui)).toBe('section-gate')
    expect(await ui.find({ text: /^! 1 pending/ })).toBeDefined()
    await ui.unmount()
  })

test('B60: a judged ask is no pending ask and no trigger; refused, it is an approvable refusal like any other', () => {
  const ask = { id: 'j', bucket: 'shell', detail: 'Bash' as SafeText, agentId: null, at: 40, verdict: 'ask', approvable: true, isJudged: true } as const
  const g = recordCheck(DEFAULT_GATE, ask)
  expect(gateAttention(g, 'e')).toMatchObject({ pending: 0, hasActionable: false })
  expect(gateTrigger(g, [], true)).toBeNull()
  expect(normalizeGate(JSON.parse(JSON.stringify(g))).recent, 'kept through a load').toEqual([ask])
  const no = settleCheck(g, 'j', { didRun: false, isHeld: true, epoch: 'e', refuser: 'person', at: 50 })
  expect(gateAttention(no, 'e')).toMatchObject({ pending: 0, approvable: 1, denied: 1 })
  expect('isJudged' in no.recent[0]!).toBe(false)
  expect(settleCheck(g, 'j', { didRun: true }).recent[0]).toEqual({ id: 'j', bucket: 'shell', detail: 'Bash', agentId: null, at: 40, verdict: 'cleared' })
  const back = (judged: boolean) => takeBackCheck(recordCheck(DEFAULT_GATE, { id: 'g', bucket: 'shell', detail: 'Bash' as SafeText, agentId: null, at: 1, verdict: 'granted' }), 'g', null, true, judged)
  expect([gateAttention(back(true), 'e').pending, gateAttention(back(false), 'e').pending]).toEqual([0, 1])
  expect(isJudged({ decision: 'allow' }, 'Bash', 'auto')).toBe(false)
})

test('B60: more judged asks than the list keeps leave no pending ask behind once they settle', () => {
  let g = DEFAULT_GATE
  const ids = Array.from({ length: 170 }, (_, i) => `j${i}`)
  for (const id of ids) g = recordCheck(g, { id, bucket: 'shell', detail: 'Bash' as SafeText, agentId: null, at: 1, verdict: 'ask', approvable: false, isJudged: true })
  expect(gateAttention(g, 'e').pending).toBe(0)
  for (const id of ids) g = settleCheck(g, id, { didRun: true })
  expect(gateAttention(g, 'e')).toMatchObject({ pending: 0, hasActionable: false })
})

test('B60: a bucket list reads checking for a judged ask and pending for one that waits on the person', () => {
  const ask = { bucket: 'shell', detail: 'Bash' as SafeText, agentId: null, at: 1, verdict: 'ask', approvable: false } as const
  const gate = recordCheck(recordCheck(DEFAULT_GATE, { ...ask, id: 'a', isJudged: true }), { ...ask, id: 'b' })
  const rows = gateRows({ gate, rows: [], open: 'shell', armed: null, intervention: true, liveGrants: 0, decider: 'classifier', gateLabel: 'GATE', lineOf: () => null, agentOf: () => null }, 52, true)
  const words = rows.slice(1).map(r => (r.kind === 'line' ? r.left[1]?.text.trim() : ''))
  expect(words).toEqual(['checking', 'pending'])
})

type Node = { type?: string; props?: { key?: string }; key?: string; children?: unknown[] }
const clients = (n: unknown): Node[] => (n && typeof n === 'object' ? [...((n as Node).type === 'Client' ? [n as Node] : []), ...((n as Node).children ?? []).flatMap(clients)] : [])

const card = (id: string, spawnedAt: number, over = {}) => ({ id, type: 'Explore', model: 'm', description: id, status: 'running', spawnedAt, endedAt: null, parentId: null, ...over })
type Ui = { drawn: () => Promise<unknown>; find: (q: never) => Promise<{ text?: string } | undefined> }
/** Every ticking clock drawn, in seconds. */
const seconds = async (ui: Ui) => {
  const out: number[] = []
  for (const c of clients(await ui.drawn())) {
    const text = (await ui.find({ type: 'Text', text: /^\d+:\d\d$/, in: c.props?.key ?? c.key } as never))?.text ?? ''
    const [m, s] = text.split(':').map(Number)
    out.push(m! * 60 + s!)
  }
  return out
}

test('B61: whenever redraws land, a live clock never steps back and never runs ahead, and a redraw puts it right', async ($, on) => {
  const clock = { now: 10_995 }
  const values = engine(on, clock, 'auto')
  values.set('flightdeck/agents/', { value: [card('w1', 1_000)], version: 1 })
  const ui = await $.ui.mount(pane(53))
  let last = 0
  const look = async (when: string) => {
    const [shown] = await seconds(ui as never)
    expect(shown, when).toBeGreaterThanOrEqual(last)
    expect(shown, when).toBeLessThanOrEqual((clock.now - 1_000) / 1_000)
    last = shown!
  }
  await look('mount')
  // Each step moves real time; the timers follow at once, or only after the redraw (a busy or sleeping machine).
  for (const [ms, isLate] of [[1_010, true], [400, false], [600, false], [150, false], [1_000, false], [990, false], [1_520, true], [30, false], [60_000, true], [400, false], [999, false]] as const) {
    clock.now += ms
    if (!isLate) await ui.advance(ms)
    await look(`${clock.now} timers`)
    await ui.redraw()
    await look(`${clock.now} redraw`)
    expect(last, `${clock.now} put right`).toBe(Math.floor((clock.now - 1_000) / 1_000))
    if (isLate) await ui.advance(999)
    if (isLate) clock.now += 999
    await look(`${clock.now} late timers`)
  }
  await ui.unmount()
})

test('B61: a strip clock that passes from worker to worker always shows its own worker', async ($, on) => {
  const clock = { now: 11_000 }
  const values = engine(on, clock, 'auto')
  const w2 = card('w2', 600)
  values.set('flightdeck/agents/', { value: [card('w1', 1_000), w2], version: 1 })
  const ui = await $.ui.mount(pane(100, 8))
  const at = async (now: number, list?: unknown[]) => {
    await ui.advance(now - clock.now)
    clock.now = now
    if (list) {
      values.set('flightdeck/agents/', { value: list, version: now })
      await ui.redraw()
    }
    return seconds(ui as never)
  }
  expect(await seconds(ui as never), 'control: two clocks').toEqual([10, 10])
  const done = card('w1', 1_000, { status: 'completed', endedAt: 11_650 })
  expect(await at(11_700, [done, w2])).toEqual([11])
  // The first slot's old timer was due now: it must not tick for w2, which is at 11.4 s.
  expect(await at(12_000)).toEqual([11])
  expect((await at(12_100, [done, card('w3', 12_100), w2])).sort((a, b) => a - b)).toEqual([0, 11])
  await ui.unmount()
})

test('B61: a clock ticks with no redraw, and a reading taken just before a tick does not step it back', async ($, on) => {
  const clock = { now: 11_000 }
  const values = engine(on, clock, 'auto')
  values.set('flightdeck/agents/', { value: [card('w1', 1_000)], version: 1 })
  const ui = await $.ui.mount(pane(53))
  expect(await seconds(ui as never)).toEqual([10])
  await ui.advance(3_000)
  expect(await seconds(ui as never), 'three ticks, no redraw').toEqual([13])
  // Read at 13.99 s, drawn after the clock already showed 14.
  await ui.advance(1_000)
  clock.now = 14_990
  await ui.redraw()
  expect(await seconds(ui as never)).toEqual([14])
  await ui.unmount()
})

test('B60: leaving auto mode while the classifier decides puts the ask to the person, whatever its row says', async ($, on) => {
  const clock = { now: 1_000 }
  const values = engine(on, clock, 'auto')
  on('tool.check', () => ({ decision: 'ask' }))
  await $.agent.spawn(spawn as never)
  clock.now = 2_000
  await $.tool.check({ tool: 'Bash', input: { command: 'touch a' }, tool_use_id: 'k1' } as never)
  const ui = await $.ui.mount(pane(53))
  expect(await drawnTab(ui), 'control: judged').toBe('section-agents')
  const main = values.get('flightdeck/main/')
  values.set('flightdeck/main/', { value: { ...((main?.value as object) ?? {}), mode: 'default' }, version: (main?.version ?? 0) + 1 })
  await ui.redraw()
  expect(await drawnTab(ui)).toBe('section-gate')
  expect(await ui.find({ text: /^! 1 pending/ })).toBeDefined()
  await ui.unmount()
})
