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

test('B61: a strip clock that passes to another worker shows that worker time, and a late tick is not counted twice', async ($, on) => {
  const clock = { now: 11_000 }
  const values = engine(on, clock, 'auto')
  const card = (id: string, spawnedAt: number, status = 'running') => ({ id, type: 'Explore', model: 'm', description: id, status, spawnedAt, endedAt: null, parentId: null })
  values.set('flightdeck/agents/', { value: [card('w1', 1_000), card('w2', 600)], version: 1 })
  const ui = await $.ui.mount(pane(100, 8))
  const shown = async () => {
    const out: (string | undefined)[] = []
    for (const c of clients(await ui.drawn())) out.push((await ui.find({ type: 'Text', text: /^\d+:\d\d$/, in: c.props?.key ?? c.key } as never))?.text)
    return out
  }
  expect(await shown(), 'control: two clocks').toEqual(['0:10', '0:10'])
  clock.now = 11_700
  values.set('flightdeck/agents/', { value: [{ ...card('w1', 1_000, 'completed'), endedAt: 11_650 }, card('w2', 600)], version: 2 })
  await ui.redraw()
  expect(await shown()).toEqual(['0:11'])
  await ui.unmount()
  // The tick due at 10.995 s comes after a redraw at 11.005 s: the clock goes 9, 10, never 9, 11, 12.
  clock.now = 10_600
  values.set('flightdeck/agents/', { value: [card('w1', 605)], version: 3 })
  const late = await $.ui.mount(pane(100, 8))
  const one = async () => (await late.find({ type: 'Text', text: /^\d+:\d\d$/, in: clients(await late.drawn())[0]?.props?.key ?? clients(await late.drawn())[0]?.key } as never))?.text
  const seen = [await one()]
  clock.now = 11_610
  await late.redraw()
  await late.advance(1_000)
  seen.push(await one())
  expect(seen).toEqual(['0:09', '0:10'])
  await late.unmount()
})

test('B61: redraws between two ticks never move a live worker clock back, and a clock far behind catches up', async ($, on) => {
  const clock = { now: 1_000 }
  engine(on, clock, 'auto')
  await $.agent.spawn(spawn as never)
  const at = (ms: number) => { clock.now = 1_000 + ms }
  at(9_500)
  const ui = await $.ui.mount(pane(53))
  const key = clients(await ui.drawn()).map(c => c.props?.key ?? c.key).find(k => k?.includes('w1'))
  expect(key, 'control: the worker row draws a clock').toBeDefined()
  const shown = async () => (await ui.find({ type: 'Text', text: /^\d+:\d\d$/, in: key } as never))?.text
  const seen = [await shown()]
  at(10_400)
  await ui.redraw()
  await ui.advance(1_000)
  seen.push(await shown())
  at(10_600)
  await ui.redraw()
  seen.push(await shown())
  expect(seen).toEqual(['0:09', '0:10', '0:10'])
  at(15_000)
  await ui.redraw()
  expect(await shown()).toBe('0:15')
  await ui.unmount()
})
