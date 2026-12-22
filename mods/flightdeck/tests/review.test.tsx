import { expect, test } from 'claude-code/testing'

import type { Receipt, Todo } from '../types'
import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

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
const start = ($: Engine) => $.session.start({ cwd: '/w', surface: null, isInteractive: false })
let calls = 0
const spawn = (description: string, parentAgentId?: string) =>
  ({ prompt: 'go', description, subagentType: 'Explore', tool_use_id: `sp${++calls}`, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false, ...(parentAgentId === undefined ? {} : { parentAgentId }) }) as never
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

test('6a (V23): a subagent starting inside a turn leaves the main turn its edits and start time', async ($, on) => {
  const clock = { now: 1_000 }
  const values = engine(on, clock)
  on('agent.list', () => ({ value: [{ id: 'kid', status: 'running' }] }) as never)
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'kid' }) as never)
  await $.turn.start({ text: '', turnId: 'M1' })
  await $.tool.call({ tool: 'Edit', file_path: '/a.ts', old_string: 'a', new_string: 'b', tool_use_id: 'ed1' } as never)
  const turn = () => flightdeck(values).turn as { edits: number; startedAt: number }
  expect([turn().edits, turn().startedAt], 'control: one edit counted').toEqual([1, 1_000])
  clock.now = 5_000
  await $.agent.spawn(spawn('kid'))
  await $.turn.start({ text: '', turnId: 'K1', agentId: 'kid' })
  expect([turn().edits, turn().startedAt]).toEqual([1, 1_000])
  await $.turn.complete({ answer: '', durationMs: 9, isAborted: false, turnId: 'M1', reason: 'answer' })
  expect((flightdeck(values).receipt as Receipt).edits).toBe(1)
})

test('6b (V23): a subagent turn after the main turn ended does not leave the main loop shown as working', async ($, on) => {
  const values = engine(on)
  on('agent.list', () => ({ value: [{ id: 'kid', status: 'running' }] }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'kid' }) as never)
  const isRunning = () => (flightdeck(values).main as { isRunning: boolean }).isRunning
  await $.turn.start({ text: '', turnId: 'M1' })
  await $.agent.spawn(spawn('kid'))
  expect(isRunning(), 'control: working during the turn').toBe(true)
  await $.turn.complete({ answer: '', durationMs: 9, isAborted: false, turnId: 'M1', reason: 'answer' })
  expect(isRunning(), 'control: idle after it').toBe(false)
  await $.turn.start({ text: '', turnId: 'K1', agentId: 'kid' })
  await $.turn.complete({ answer: '', durationMs: 9, isAborted: false, turnId: 'K1', agentId: 'kid', reason: 'answer' })
  expect(isRunning()).toBe(false)
})

test('7 (V6): after /clear the pane offers the new session id to copy', async ($, on) => {
  engine(on)
  on('agent.list', () => ({ value: [] }) as never)
  let id = 'sess-old'
  on('session.id', () => ({ value: id }))
  await start($)
  let ui = await $.ui.mount(pane(66))
  expect((await ui.find({ key: 'copy-id' }))?.props.label, 'control: the first id').toBe('sess-old ⧉')
  await ui.unmount()
  // After a /clear the engine raises no session.start. The kit cannot answer the session.load that swaps the
  // conversation ({ id } is core's alone), so this raises what follows it: the new id, then the next turn.
  await $.session.end({ reason: 'clear', sessionId: 'sess-old' } as never)
  id = 'sess-new'
  await $.turn.start({ text: 'hi', turnId: 'N1' })
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text, 'control: the command knows it').toContain('sess-new')
  ui = await $.ui.mount(pane(66))
  expect((await ui.find({ key: 'copy-id' }))?.props.label).toBe('sess-new ⧉')
  await ui.unmount()
})

test('7b (V6): an id that still reads as the ended one stays unknown, and only a main turn without an id reads it again', async ($, on) => {
  engine(on)
  on('agent.list', () => ({ value: [] }) as never)
  let id = 'sess-old'
  let reads = 0
  on('session.id', () => {
    reads += 1
    return { value: id }
  })
  await start($)
  const atStart = reads
  await $.turn.start({ text: 'hi', turnId: 'N1' })
  expect(reads, 'a known id is not read again').toBe(atStart)
  await $.session.end({ reason: 'clear', sessionId: 'sess-old' } as never)
  await $.turn.start({ text: '', turnId: 'K1', agentId: 'kid' })
  expect(reads, 'a subagent does not read it').toBe(atStart)
  await $.turn.start({ text: 'hi', turnId: 'N2' })
  let ui = await $.ui.mount(pane(66))
  expect(await ui.find({ key: 'copy-id' }), 'the ended id is not offered').toBeUndefined()
  await ui.unmount()
  id = 'sess-new'
  await $.turn.start({ text: 'hi', turnId: 'N3' })
  const before = reads
  ui = await $.ui.mount(pane(66))
  expect((await ui.find({ key: 'copy-id' }))?.props.label).toBe('sess-new ⧉')
  expect(reads, 'drawing does not read it').toBe(before)
  await ui.unmount()
})

test('10a (V15): a late tick for a removed todo does not close the todo added after it', { options: { todoEdits: true } }, async ($, on) => {
  const values = engine(on)
  on('agent.list', () => ({ value: [] }) as never)
  const todo = (input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__flightdeck__todo', tool_use_id: `td${++calls}`, ...input } as never)
  const list = () => (flightdeck(values).todos as Todo[]).map(t => [String(t.text), t.isDone])
  await todo({ add: ['old'] })
  const ui = await $.ui.mount(pane(66))
  expect(await ui.find({ key: 'todo-t1' }), 'control: the old todo is drawn').toBeDefined()
  await todo({ remove: ['t1'] })
  await todo({ add: ['new'] })
  expect(list(), 'control: replaced').toEqual([['new', false]])
  await ui.press({ key: 'todo-t1' }).catch(() => undefined)
  expect(list(), 'after the late tick').toEqual([['new', false]])
  await ui.unmount()
})

test('10b (V15): a late done for a removed todo does not close the todo added after it', async ($, on) => {
  const values = engine(on)
  on('agent.list', () => ({ value: [] }) as never)
  const todo = (input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__flightdeck__todo', tool_use_id: `td${++calls}`, ...input } as never)
  await todo({ add: ['old'] })
  await todo({ remove: ['t1'] })
  await todo({ add: ['new'] })
  await todo({ done: ['t1'] })
  expect((flightdeck(values).todos as Todo[]).map(t => [String(t.text), t.isDone])).toEqual([['new', false]])
})