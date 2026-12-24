import { expect, test } from 'claude-code/testing'

import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// Approvals, `forget all` and resets whose writes overlap (V38, B58, B59): what acts and what GATE shows stay the same.

const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const pane = (bodyColumns: number, bodyRows = 70) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
/** An engine whose next write of one state key can be held until released: before it lands (`gate`), or landed with its writer not told yet (`landed:gate`). */
const engine = (on: On) => {
  const hold = { key: null as string | null, release: null as (() => void) | null }
  const at = async (key: string) => {
    if (key !== hold.key) return
    hold.key = null
    await new Promise<void>(resolve => (hold.release = resolve))
  }
  const values = stateStoreWithoutRedraw(on, async e => {
    if (e.plugin === 'flightdeck') await at(e.key)
  }, async e => {
    if (e.plugin === 'flightdeck') await at(`landed:${e.key}`)
  })
  let now = 1_000
  on('clock.now', () => ({ value: (now += 10) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'kid' }) as never)
  on('tool.check', (_$, e) => ({ decision: e.tool === 'Bash' ? 'ask' : 'allow' }) as never)
  on('tool.call', (_$, e) => (e.tool === 'Bash' ? { result: `Error: ${NO}`, text: NO, isError: true } : { result: 'ok', text: 'ok' }) as never)
  return { values, hold }
}
const start = ($: Engine) => $.session.start({ cwd: '/w', surface: null, isInteractive: false })
const check = ($: Engine, id: string, command = 'touch a') => $.tool.check({ tool: 'Bash', input: { command }, tool_use_id: id } as never) as Promise<{ decision: string }>
const refuse = async ($: Engine, id: string, command = 'touch a') => {
  await check($, id, command)
  await $.tool.call({ tool: 'Bash', command, tool_use_id: id } as never)
}
const approve = async ($: Engine, id: string) => {
  const ui = await $.ui.mount(pane(80))
  await ui.press({ key: `ok-${id}` })
  await ui.press({ key: `ok-${id}` })
  await ui.unmount()
}
const until = async (isTrue: () => boolean) => {
  for (let i = 0; i < 2_000 && !isTrue(); i++) await Promise.resolve()
}
/** Holds the next write of `key` that `run` reaches; answers what `run` started and the release. */
const holdAt = async <T,>(hold: ReturnType<typeof engine>['hold'], key: string, run: () => Promise<T>) => {
  hold.release = null
  hold.key = key
  const running = run()
  await until(() => hold.release !== null)
  expect(hold.release !== null, `control: held at ${key}`).toBe(true)
  return { running, release: hold.release! as () => void }
}

const grantsOf = (values: ReturnType<typeof engine>['values']) => (flightdeck(values).gate as { grants: { denialId: string }[] }).grants.map(g => g.denialId)
const logOf = (values: ReturnType<typeof engine>['values']) => (flightdeck(values).log as { text: string }[]).map(l => l.text)
const setup = async ($: Engine) => {
  await start($)
  await refuse($, 'a', 'touch a')
  await refuse($, 'b', 'touch b')
  await approve($, 'a')
  expect((await check($, 'c1', 'touch a')).decision, 'control: a is approved').toBe('allow')
}

for (const [name, key] of [['E1', 'gate'], ['E2', 'view']] as const)
  test(`${name} (V38, B58): an approval whose ${key} write is pending when forget all is pressed does not act`, async ($, on) => {
    const { values, hold } = engine(on)
    await setup($)
    const ui = await $.ui.mount(pane(80))
    await ui.press({ key: 'ok-b' })
    const { running, release } = await holdAt(hold, key, () => ui.press({ key: 'ok-b' }))
    await ui.press({ key: 'gate-forget' })
    release()
    await running
    expect((await check($, 'c2', 'touch b')).decision).toBe('ask')
    expect(grantsOf(values)).toEqual([])
    expect(logOf(values).filter(l => l.startsWith('approved for this session')).length, 'only the first approval is logged').toBe(1)
    await ui.unmount()
  })

for (const [name, how] of [['E3', 'forget all'], ['E4', 'reset']] as const)
  test(`${name} (V38, B59): a call approved while ${how} is still being written keeps its row and forget all`, async ($, on) => {
    const { values, hold } = engine(on)
    await setup($)
    let ui = await $.ui.mount(pane(80))
    const clear = async () => void (how === 'reset' ? await $.command.run({ command: 'flightdeck', args: 'reset' } as never) : await ui.press({ key: 'gate-forget' }))
    const { running, release } = await holdAt(hold, 'gate', clear)
    await ui.unmount()
    const id = how === 'reset' ? 'z' : 'b'
    if (how === 'reset') await refuse($, id, 'touch z')
    await approve($, id)
    expect(grantsOf(values), 'control: approved').toContain(id)
    release()
    await running
    expect((await check($, 'c2', 'touch ' + id)).decision, 'control: it acts').toBe('allow')
    expect((await check($, 'c3', 'touch a')).decision, 'control: the older one does not').toBe('ask')
    ui = await $.ui.mount(pane(80))
    expect([grantsOf(values), Boolean(await ui.find({ key: 'gate-forget' }))]).toEqual([[id], true])
    await ui.unmount()
  })

const approvals = (values: ReturnType<typeof engine>['values']) => logOf(values).filter(l => l.startsWith('approved for this session')).length

test('E5 (V38, B59): the undo of an approval overtaken by forget all leaves a new approval of the same refusal', async ($, on) => {
  const { values, hold } = engine(on)
  await setup($)
  const ui = await $.ui.mount(pane(80))
  await ui.press({ key: 'ok-b' })
  const first = await holdAt(hold, 'landed:gate', () => ui.press({ key: 'ok-b' }))
  await ui.press({ key: 'gate-forget' })
  expect(grantsOf(values), 'control: forget all took the row still being approved').toEqual([])
  await ui.unmount()
  await approve($, 'b')
  expect(grantsOf(values), 'control: approved again').toEqual(['b'])
  first.release()
  await first.running
  const after = await $.ui.mount(pane(80))
  expect([grantsOf(values), Boolean(await after.find({ key: 'gate-forget' })), Boolean(await after.find({ key: 're-b' }))]).toEqual([['b'], true, true])
  await after.unmount()
  expect(approvals(values), 'the overtaken approval is not logged').toBe(2)
  expect((await check($, 'c2', 'touch b')).decision).toBe('allow')
})

for (const [name, how] of [['E6', 'forget all'], ['E7', 'reset']] as const)
  test(`${name} (V38, B59): an approval on GATE but not yet acting survives a ${how} begun before it`, async ($, on) => {
    const { values, hold } = engine(on)
    await setup($)
    const ui = await $.ui.mount(pane(80))
    const clear = async () => void (how === 'reset' ? await $.command.run({ command: 'flightdeck', args: 'reset' } as never) : await ui.press({ key: 'gate-forget' }))
    const clearing = await holdAt(hold, 'gate', clear)
    await ui.unmount()
    const id = how === 'reset' ? 'z' : 'b'
    if (how === 'reset') await refuse($, id, 'touch z')
    const later = await $.ui.mount(pane(80))
    await later.press({ key: `ok-${id}` })
    const approving = await holdAt(hold, 'landed:gate', () => later.press({ key: `ok-${id}` }))
    clearing.release()
    await clearing.running
    approving.release()
    await approving.running
    await later.unmount()
    expect(grantsOf(values)).toEqual([id])
    expect((await check($, 'c2', 'touch ' + id)).decision).toBe('allow')
    expect((await check($, 'c3', 'touch a')).decision, 'control: the older one does not').toBe('ask')
  })

test('E8 (V38, B58): an approval forgotten while its log line is being written is not logged as approved', async ($, on) => {
  const { values, hold } = engine(on)
  await setup($)
  const ui = await $.ui.mount(pane(80))
  await ui.press({ key: 'ok-b' })
  const { running, release } = await holdAt(hold, 'log', () => ui.press({ key: 'ok-b' }))
  await ui.press({ key: 'gate-forget' })
  release()
  await running
  await ui.unmount()
  expect([grantsOf(values), approvals(values)]).toEqual([[], 1])
  expect((await check($, 'c2', 'touch b')).decision).toBe('ask')
})

test('E9 (V38, B59): approved again while the overtaken approval and the clear are both still on their way, the new one holds', async ($, on) => {
  const { values, hold } = engine(on)
  await setup($)
  const ui = await $.ui.mount(pane(80))
  const press = (key: string) => () => ui.press({ key })
  await ui.press({ key: 'ok-b' })
  const overtaken = await holdAt(hold, 'gate', press('ok-b'))
  const clearing = await holdAt(hold, 'gate', press('gate-forget'))
  await ui.press({ key: 'ok-b' })
  const again = await holdAt(hold, 'gate', press('ok-b'))
  for (const write of [overtaken, clearing, again]) {
    write.release()
    await write.running
  }
  await ui.unmount()
  expect([grantsOf(values), approvals(values)]).toEqual([['b'], 2])
  expect((await check($, 'c2', 'touch b')).decision).toBe('allow')
})

test('E10 (V38, B59): a call approved after intervention off and on, the clear of off still being written, keeps its row', async ($, on) => {
  const { values, hold } = engine(on)
  await setup($)
  const intervention = (arg: string) => $.command.run({ command: 'flightdeck', args: `intervention ${arg}` } as never)
  const { running, release } = await holdAt(hold, 'gate', () => intervention('off'))
  await intervention('on')
  await refuse($, 'z', 'touch z')
  await approve($, 'z')
  release()
  await running
  expect(grantsOf(values)).toEqual(['z'])
  expect((await check($, 'c2', 'touch z')).decision).toBe('allow')
  expect((await check($, 'c3', 'touch a')).decision, 'control: the older one does not').toBe('ask')
})

test('E11 (V38, B59): an overtaken approval that writes again leaves a newer one on GATE that does not act yet', async ($, on) => {
  const { values, hold } = engine(on)
  await setup($)
  const ui = await $.ui.mount(pane(80))
  const press = (key: string) => () => ui.press({ key })
  await ui.press({ key: 'ok-b' })
  const overtaken = await holdAt(hold, 'gate', press('ok-b'))
  await ui.press({ key: 'gate-forget' })
  await ui.press({ key: 'ok-b' })
  const again = await holdAt(hold, 'landed:gate', press('ok-b'))
  for (const write of [overtaken, again]) {
    write.release()
    await write.running
  }
  await ui.unmount()
  expect([grantsOf(values), approvals(values)]).toEqual([['b'], 2])
  expect((await check($, 'c2', 'touch b')).decision).toBe('allow')
})
