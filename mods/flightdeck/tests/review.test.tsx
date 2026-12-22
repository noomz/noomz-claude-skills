import { expect, test } from 'claude-code/testing'

import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { On } from './store'

// The Codex branch review's medium and low findings, by its numbers, each as what a person or the model would see.

const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."

const engine = (on: On, clock = { now: 1_000 }) => {
  const values = stateStoreWithoutRedraw(on)
  on('clock.now', () => ({ value: clock.now }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  return values
}
const pane = (bodyColumns: number, bodyRows = 70) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
/** The person refuses each Bash call; anything else is refused by policy. */
const refuses = (on: On) => {
  on('agent.list', () => ({ value: [] }) as never)
  on('tool.check', (_$, e) => (e.tool === 'Bash' ? { decision: 'ask' } : { decision: 'deny', reason: 'policy' }) as never)
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }) as never)
  on('tool.call', () => ({ result: `Error: ${NO}`, text: NO, isError: true }) as never)
}
type Ui = { press: (target: { key: string }) => Promise<unknown>; redraw: () => Promise<unknown> }
const approve = async (ui: Ui, id: string) => {
  for (let i = 0; i < 2; i++) {
    await ui.press({ key: `ok-${id}` })
    await ui.redraw()
  }
}

test('4 (V28): confirming an approval in a low narrow pane leaves its retry and forget all on screen', async ($, on) => {
  engine(on)
  refuses(on)
  await $.tool.call({ tool: 'Bash', command: `echo ${'a'.repeat(27)}`, tool_use_id: 'low' } as never)
  const ui = await $.ui.mount(pane(40, 17))
  expect(await ui.find({ key: 'ok-low' }), 'control: approve fits before the confirm').toBeDefined()
  await approve(ui, 'low')
  expect([Boolean(await ui.find({ key: 're-low' })), Boolean(await ui.find({ key: 'gate-forget' }))], 'retry and forget all are drawn').toEqual([true, true])
  await ui.unmount()
})

test('5 (V28): four policy denials after an approval do not take GATE or its retry away', async ($, on) => {
  const clock = { now: 1_000 }
  const values = engine(on, clock)
  refuses(on)
  await $.tool.call({ tool: 'Bash', command: 'touch done.txt', tool_use_id: 'mine' } as never)
  const ui = await $.ui.mount(pane(44))
  clock.now = 2_000
  await approve(ui, 'mine')
  expect(await ui.find({ key: 're-mine' }), 'control: retry is drawn after the confirm').toBeDefined()
  for (let i = 0; i < 4; i++) {
    clock.now = 3_000 + i
    await $.tool.check({ tool: 'Read', input: { file_path: `/a${i}` }, tool_use_id: `pol${i}` } as never)
  }
  await ui.redraw()
  expect((flightdeck(values).gate as { recent: { verdict: string }[] }).recent.filter(c => c.verdict === 'deny').length, 'control: five denials').toBe(5)
  const isOpen = Boolean(await ui.find({ key: 'section-gate' }))
  // Even where the person opens GATE themselves, the retry has to be there.
  await ui.press({ key: 'tab-gate' })
  await ui.redraw()
  expect([isOpen, Boolean(await ui.find({ key: 're-mine' }))], 'GATE is the drawn tab, and it draws the retry').toEqual([true, true])
  await ui.unmount()
})

test('5b (V4, V28): four policy denials after a refusal the person can approve do not take GATE or its approve away', async ($, on) => {
  const clock = { now: 1_000 }
  engine(on, clock)
  refuses(on)
  await $.tool.call({ tool: 'Bash', command: 'touch done.txt', tool_use_id: 'mine' } as never)
  for (let i = 0; i < 4; i++) {
    clock.now = 2_000 + i
    await $.tool.check({ tool: 'Read', input: { file_path: `/a${i}` }, tool_use_id: `pol${i}` } as never)
  }
  const ui = await $.ui.mount(pane(44))
  expect(await ui.find({ key: 'section-gate' }), 'GATE opens by itself').toBeDefined()
  // Approved through the pane, so the Button still acts on its refusal.
  await approve(ui, 'mine')
  expect(await ui.find({ key: 're-mine' })).toBeDefined()
  await ui.unmount()
})

test('5c (V28): four newer refusals the person can approve do not take an approved call its retry', async ($, on) => {
  engine(on)
  refuses(on)
  await $.tool.call({ tool: 'Bash', command: 'touch done.txt', tool_use_id: 'mine' } as never)
  const ui = await $.ui.mount(pane(44))
  await approve(ui, 'mine')
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'Bash', command: `touch ${i}`, tool_use_id: `new${i}` } as never)
  await ui.redraw()
  for (const key of ['re-mine', 'ok-new0', 'ok-new3']) expect(await ui.find({ key }), key).toBeDefined()
  await ui.unmount()
})
