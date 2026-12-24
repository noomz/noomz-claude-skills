import { expect, test } from 'claude-code/testing'

import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// Leads from the second Codex review, which was cut off before its report: each as what a person or the model would see.

const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const pane = (bodyColumns: number, bodyRows = 70) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
/** An engine whose next write of one state key, or next verdict on a shell call (`verdict`), can be held until released. */
const engine = (on: On) => {
  const hold = { key: null as string | null, release: null as (() => void) | null }
  const at = async (key: string) => {
    if (key !== hold.key) return
    hold.key = null
    await new Promise<void>(resolve => (hold.release = resolve))
  }
  const values = stateStoreWithoutRedraw(on, async e => {
    if (e.plugin === 'flightdeck') await at(e.key)
  })
  let now = 1_000
  on('clock.now', () => ({ value: (now += 10) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'kid' }) as never)
  on('tool.check', async (_$, e) => {
    if (e.tool === 'Bash') await at('verdict')
    return { decision: e.tool === 'Bash' ? 'ask' : 'allow' } as never
  })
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
const plan = ($: Engine) => $.tool.call({ tool: 'EnterPlanMode', tool_use_id: 'pm' } as never)

test('R1 (V28, V32): a check still running when the person presses forget all is asked, not allowed', async ($, on) => {
  const { hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  expect((await check($, 'b')).decision, 'control: the approval allows it').toBe('allow')
  const ui = await $.ui.mount(pane(80))
  hold.key = 'gate'
  const running = check($, 'c')
  await until(() => hold.release !== null)
  expect(hold.release !== null, 'control: the check is held').toBe(true)
  await ui.press({ key: 'gate-forget' })
  hold.release!()
  expect((await running).decision).toBe('ask')
  expect((await check($, 'd')).decision, 'control: forgotten').toBe('ask')
  await ui.unmount()
})

test('R2 (V32): a check still running when plan mode begins is asked, not allowed', async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  hold.key = 'gate'
  const running = check($, 'c')
  await until(() => hold.release !== null)
  expect(hold.release !== null, 'control: the check is held').toBe(true)
  const mode = () => (flightdeck(values).main as { mode: string }).mode
  const planned = plan($)
  await until(() => mode() === 'plan')
  expect(mode(), 'control: plan mode began').toBe('plan')
  hold.release!()
  await planned
  expect((await running).decision).toBe('ask')
  expect((await check($, 'd')).decision, 'control: plan mode asks').toBe('ask')
})

const gateOf = (values: ReturnType<typeof engine>['values']) =>
  flightdeck(values).gate as { recent: { id: string; verdict: string; approvable?: boolean }[]; totals: { shell: Record<string, number> }; grants: { uses: number }[] }
const approvalLines = (values: ReturnType<typeof engine>['values']) =>
  (flightdeck(values).log as { text: string }[]).filter(l => l.text.startsWith('allowed by your approval')).length

test('V35: a check overtaken by plan mode while its approval is being logged counts no use and logs no approval', async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  expect((await check($, 'b')).decision, 'control: the approval allows it').toBe('allow')
  expect([gateOf(values).grants.map(g => g.uses), approvalLines(values)], 'control: one use, one line').toEqual([[1], 1])
  const before = gateOf(values).totals.shell
  hold.key = 'log'
  const running = check($, 'c')
  await until(() => hold.release !== null)
  expect(gateOf(values).grants.map(g => g.uses), 'control: held after the use was counted').toEqual([2])
  await plan($)
  hold.release!()
  expect((await running).decision).toBe('ask')
  expect([gateOf(values).grants.map(g => g.uses), approvalLines(values)]).toEqual([[1], 1])
  expect(gateOf(values).recent.find(r => r.id === 'c')).toMatchObject({ verdict: 'ask', approvable: false })
  expect([gateOf(values).totals.shell.granted, gateOf(values).totals.shell.ask]).toEqual([before.granted, before.ask! + 1])
})

test('B60: an unapproved auto-mode check still being decided when plan mode begins waits on the person', async ($, on) => {
  const { values, hold } = engine(on)
  values.set('engine/mode/', { value: 'auto', version: 1 })
  await check($, 'a')
  expect(gateOf(values).recent.find(r => r.id === 'a'), "control: the classifier's").toMatchObject({ isJudged: true })
  const { running, release } = await holdAt(hold, 'verdict', () => check($, 'b'))
  await plan($)
  release()
  await running
  expect('isJudged' in gateOf(values).recent.find(r => r.id === 'b')!).toBe(false)
})

test('B60: an auto-mode check overtaken by plan mode waits on the person, not on the classifier', async ($, on) => {
  const { values, hold } = engine(on)
  // Read by each check; with no start nothing is heard yet, so the plan-mode call below is.
  values.set('engine/mode/', { value: 'auto', version: 1 })
  await refuse($, 'a')
  await approve($, 'a')
  hold.key = 'log'
  const running = check($, 'c')
  await until(() => hold.release !== null)
  await plan($)
  hold.release!()
  expect((await running).decision).toBe('ask')
  const taken = gateOf(values).recent.find(r => r.id === 'c')!
  expect(taken.verdict).toBe('ask')
  expect('isJudged' in taken).toBe(false)
})

test('V35, V28: a check overtaken by forget all while its approval is being logged can be refused and approved again', async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  const ui = await $.ui.mount(pane(80))
  hold.key = 'log'
  const running = check($, 'c')
  await until(() => hold.release !== null)
  expect(gateOf(values).grants.map(g => g.uses), 'control: held after the use was counted').toEqual([1])
  await ui.press({ key: 'gate-forget' })
  hold.release!()
  expect((await running).decision).toBe('ask')
  expect(approvalLines(values)).toBe(0)
  await $.tool.call({ tool: 'Bash', command: 'touch a', tool_use_id: 'c' } as never)
  await ui.unmount()
  await approve($, 'c')
  expect((await check($, 'd')).decision).toBe('allow')
})

/** Holds the next write of `key`, or the next verdict, that `run` reaches; answers what `run` started and the release. */
const holdAt = async <T,>(hold: ReturnType<typeof engine>['hold'], key: string, run: () => Promise<T>) => {
  hold.release = null
  hold.key = key
  const running = run()
  await until(() => hold.release !== null)
  expect(hold.release !== null, `control: held at ${key}`).toBe(true)
  return { running, release: hold.release! as () => void }
}

test('V35 (B39): a check is asked once plan mode is heard, though the write that shows it is still pending', async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  expect((await check($, 'b')).decision, 'control: the approval allows it').toBe('allow')
  const checked = await holdAt(hold, 'log', () => check($, 'c'))
  const planned = await holdAt(hold, 'main', () => plan($))
  expect((flightdeck(values).main as { mode: string }).mode, 'control: the pane does not say plan yet').not.toBe('plan')
  checked.release()
  const { decision } = await checked.running
  planned.release()
  await planned.running
  expect(decision).toBe('ask')
})

test('V35 (B40): a check overtaken by forget all does not take a new approval of the same refusal, nor its use', async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  const ui = await $.ui.mount(pane(80))
  const { running, release } = await holdAt(hold, 'log', () => check($, 'c'))
  await ui.press({ key: 'gate-forget' })
  await ui.unmount()
  await approve($, 'a')
  expect((await check($, 'd')).decision, 'control: approved again').toBe('allow')
  expect(gateOf(values).grants.map(g => g.uses), 'control: the new approval was used once').toEqual([1])
  release()
  expect((await running).decision).toBe('ask')
  expect(gateOf(values).grants.map(g => g.uses)).toEqual([1])
})

test('V35 (B41): a check waiting for its verdict across a reset does not take an approval made after it', async ($, on) => {
  const { hold } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  const { running, release } = await holdAt(hold, 'verdict', () => check($, 'c'))
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  await refuse($, 'z')
  await approve($, 'z')
  release()
  expect((await running).decision).toBe('ask')
  expect((await check($, 'd')).decision, 'control: a check begun after the approval is allowed').toBe('allow')
})

test('V35: a check waiting for its verdict does not take an approval given meanwhile', async ($, on) => {
  const { hold } = engine(on)
  await start($)
  await refuse($, 'a')
  const { running, release } = await holdAt(hold, 'verdict', () => check($, 'c'))
  await approve($, 'a')
  release()
  expect((await running).decision).toBe('ask')
  expect((await check($, 'd')).decision, 'control: a check begun after the approval is allowed').toBe('allow')
})

test("R3 (V32): plan mode set while a spawn's own mode is still being written wins", async ($, on) => {
  const { values, hold } = engine(on)
  await start($)
  hold.key = 'main'
  const spawned = $.agent.spawn({ prompt: 'go', description: 'kid', subagentType: 'Explore', tool_use_id: 'sp1', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false, permissionMode: 'default' } as never)
  await until(() => hold.release !== null)
  expect(hold.release !== null, 'control: the write is held').toBe(true)
  await plan($)
  expect((flightdeck(values).main as { mode: string }).mode, 'control: plan').toBe('plan')
  hold.release!()
  await spawned
  expect((flightdeck(values).main as { mode: string }).mode).toBe('plan')
})

const modeOf = (values: ReturnType<typeof engine>['values']) => (flightdeck(values).main as { mode: string }).mode
const spawnIn = ($: Engine, permissionMode: string) =>
  $.agent.spawn({ prompt: 'go', description: 'kid', subagentType: 'Explore', tool_use_id: 'sp2', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false, permissionMode } as never)

test("V32: a spawn that carries an older mode than the engine's own state does not replace it", async ($, on) => {
  const { values } = engine(on)
  values.set('engine/mode/', { value: 'plan', version: 1 })
  await start($)
  expect(modeOf(values), 'control: read at start').toBe('plan')
  await spawnIn($, 'default')
  expect(modeOf(values)).toBe('plan')
})

test("V32: a plan-mode exit does not clear the mode the engine itself named", async ($, on) => {
  const { values } = engine(on)
  values.set('engine/mode/', { value: 'plan', version: 1 })
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'p', tool_use_id: 'px' } as never)
  expect(modeOf(values)).toBe('plan')
})

test('V35 (B57): an approved call is asked once the engine is in plan mode, though no event has told of it yet', async ($, on) => {
  const { values } = engine(on)
  values.set('engine/mode/', { value: 'default', version: 1 })
  await start($)
  expect(modeOf(values), 'control: read at start').toBe('default')
  await refuse($, 'a')
  await approve($, 'a')
  expect((await check($, 'b')).decision, 'control: the approval allows it').toBe('allow')
  values.set('engine/mode/', { value: 'plan', version: 2 })
  expect((await check($, 'c')).decision).toBe('ask')
  expect(modeOf(values), 'control: the pane has not heard').toBe('default')
  await refuse($, 'd')
  expect(gateOf(values).recent.find(r => r.id === 'd'), 'nor can a call refused meanwhile be approved').toMatchObject({ approvable: false })
  values.set('engine/mode/', { value: 'default', version: 3 })
  expect((await check($, 'e')).decision, 'control: the approval still holds after plan mode').toBe('allow')
})

test('R4 (V4, V28): a new approvable refusal shows its approve though a bucket list was left open', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(40, 30))
  expect(await ui.find({ key: 'ok-a' }), 'control: approve is drawn').toBeDefined()
  await ui.press({ key: 'gate-shell' })
  await ui.press({ key: 'tab-todo' })
  await refuse($, 'b', 'touch b')
  await ui.redraw(pane(40, 30).props)
  expect(await ui.find({ key: 'section-gate' }), 'control: GATE is drawn').toBeDefined()
  expect(await ui.find({ key: 'ok-b' })).toBeDefined()
  // A press on the GATE tab does not bring the old list back; one press on the bucket opens it.
  await ui.press({ key: 'tab-gate' })
  await ui.redraw()
  expect(await ui.find({ key: 'ok-b' }), 'after a press on the GATE tab').toBeDefined()
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await ui.find({ key: 'gate-shell', text: /▾/ }), 'the first press opens the list').toBeDefined()
  await ui.unmount()
})

test('V4: a bucket list opened on the drawn GATE stays open, a second press closes it, and a newer refusal takes its place', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(40, 30))
  const isShellOpen = async () => (await ui.find({ key: 'gate-shell', text: /▾/ })) !== undefined
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  await ui.redraw()
  expect([await isShellOpen(), await ui.find({ key: 'ok-a' })]).toEqual([true, undefined])
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await isShellOpen()).toBe(false)
  expect(await ui.find({ key: 'ok-a' })).toBeDefined()
  await ui.press({ key: 'gate-shell' })
  await refuse($, 'b', 'touch b')
  await ui.redraw()
  expect(await isShellOpen()).toBe(false)
  expect(await ui.find({ key: 'ok-b' })).toBeDefined()
  await ui.unmount()
})

test('V4: review draws the refusals though a bucket list was opened after the refusal', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(40, 30))
  await ui.press({ key: 'gate-shell' })
  await ui.press({ key: 'tab-todo' })
  await ui.redraw()
  expect(await ui.find({ key: 'section-todo' }), 'control: another tab is drawn').toBeDefined()
  await ui.press({ key: 'gate-review' })
  await ui.redraw()
  expect(await ui.find({ key: 'ok-a' })).toBeDefined()
  await ui.unmount()
})

test('V4 (B37): a tab or a bucket list pressed while the dialog is open does not hide the refusal that follows', async ($, on) => {
  engine(on)
  // The dialog: it hands over its answer and waits for it. The engine's stand-in then answers No.
  let onOpen: (answer: () => void) => void = () => {}
  on('classic.PermissionRequest', async () => {
    await new Promise<void>(resolve => onOpen(resolve))
    return { decision: { behavior: 'allow' } } as never
  })
  await start($)
  const ui = await $.ui.mount(pane(40, 30))
  /** Starts a call and returns once its dialog is open; the answer is the person's No. */
  const ask = async (id: string) => {
    const opened = new Promise<() => void>(resolve => (onOpen = resolve))
    const call = $.tool.call({ tool: 'Bash', command: `touch ${id}`, tool_use_id: id } as never)
    const no = await opened
    return async () => {
      no()
      await call
    }
  }
  const noA = await ask('a')
  await ui.redraw()
  await ui.press({ key: 'tab-todo' })
  await ui.redraw()
  expect(await ui.find({ key: 'section-todo' }), 'control: the press holds while the ask waits').toBeDefined()
  await noA()
  await ui.redraw()
  expect(await ui.find({ key: 'ok-a' }), 'after a tab press').toBeDefined()
  const noB = await ask('b')
  await ui.redraw()
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await ui.find({ key: 'gate-shell', text: /▾/ }), 'control: the list is open').toBeDefined()
  await noB()
  await ui.redraw()
  expect(await ui.find({ key: 'ok-b' }), 'after a list press').toBeDefined()
  await ui.unmount()
})

test('V4, V10 (B38): in tall a bucket list left open gives way to a newer refusal, not to an ask alone, and one press opens it again', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(66))
  const isShellOpen = async () => (await ui.find({ key: 'gate-shell', text: /▾/ })) !== undefined
  expect(await ui.find({ key: 'tab-gate' }), 'control: tall').toBeUndefined()
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await isShellOpen()).toBe(true)
  await check($, 'b', 'touch b')
  await ui.redraw()
  expect(await isShellOpen(), 'an ask alone keeps the list').toBe(true)
  await $.tool.call({ tool: 'Bash', command: 'touch b', tool_use_id: 'b' } as never)
  await ui.redraw()
  expect(await isShellOpen()).toBe(false)
  expect(await ui.find({ key: 'ok-b' })).toBeDefined()
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await isShellOpen(), 'one press opens it').toBe(true)
  await ui.unmount()
})

test('V28: a retry pressed once forget all has begun, its write still pending, sends nothing', async ($, on) => {
  const { hold } = engine(on)
  const sent: string[] = []
  on('prompt.submit', (_$, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  const ui = await $.ui.mount(pane(80))
  hold.key = 'gate'
  const forgetting = ui.press({ key: 'gate-forget' })
  await until(() => hold.release !== null)
  expect(hold.release !== null, 'control: the write of forget all is held').toBe(true)
  await ui.press({ key: 're-a' })
  hold.release!()
  await forgetting
  expect(sent).toEqual([])
  await ui.redraw()
  await ui.press({ key: 'ok-a' })
  await ui.press({ key: 'ok-a' })
  await ui.redraw()
  await ui.press({ key: 're-a' })
  expect(sent.length, 'control: approved again, it is sent').toBe(1)
  await ui.unmount()
})

test('V28 (B45): a long refusal does not hide a short one that fits, in the lowest narrow pane', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a', 'touch a')
  await refuse($, 'b', `echo ${'a'.repeat(27)}`)
  const ui = await $.ui.mount(pane(40, 17))
  expect(await ui.find({ key: 'ok-b' }), 'control: the long one does not fit').toBeUndefined()
  expect((await ui.find({ key: 'ok-a' }))?.props.hotkey).toBe('a')
  await ui.unmount()
})

test('V28 (B45): GATE under a tab takes every row left: ten refusals all show approve in a 70-row narrow pane', async ($, on) => {
  engine(on)
  await start($)
  for (let i = 0; i < 10; i++) await refuse($, `r${i}`, `touch ${i}`)
  const ui = await $.ui.mount(pane(40, 70))
  const missing: number[] = []
  for (let i = 0; i < 10; i++) if (!(await ui.find({ key: `ok-r${i}` }))) missing.push(i)
  expect(missing).toEqual([])
  await ui.unmount()
})

test('V28 (B47): with two asks open, the one refused last is listed first and holds the key', async ($, on) => {
  engine(on)
  await start($)
  await check($, 'a', 'touch a')
  await check($, 'b', 'touch b')
  for (const id of ['b', 'a']) await $.tool.call({ tool: 'Bash', command: `touch ${id}`, tool_use_id: id } as never)
  const ui = await $.ui.mount(pane(40, 17))
  expect((await ui.find({ key: 'ok-a' }))?.props.hotkey).toBe('a')
  expect(await ui.find({ key: 'ok-b' }), 'folded: one fits').toBeUndefined()
  await ui.unmount()
})

test('V28 (B48): a refusal that arrives between the two approve presses leaves the armed row on screen, and the second press approves it', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a', 'touch a')
  const ui = await $.ui.mount(pane(40, 17))
  await ui.press({ key: 'ok-a' })
  await ui.redraw()
  expect(await ui.find({ key: 'ok-a', text: /confirm/ }), 'control: armed').toBeDefined()
  await refuse($, 'b', 'touch b')
  await ui.redraw()
  expect(await ui.find({ key: 'ok-a', text: /confirm/ })).toBeDefined()
  await ui.press({ key: 'ok-a' })
  await ui.redraw()
  expect(await ui.find({ key: 're-a' }), 'approved').toBeDefined()
  await ui.unmount()
})

test('V28, V3 (B49): forced open keeps retry and forget all at every height it takes, with a long todo list above GATE', async ($, on) => {
  engine(on)
  await start($)
  await $.command.run({ command: 'flightdeck', args: 'layout open' } as never)
  await refuse($, 'a')
  await approve($, 'a')
  const height = (n: unknown): number => {
    if (!n || typeof n !== 'object') return 0
    const el = n as { type?: string; props?: { flexDirection?: string }; children?: unknown[] }
    if (el.type === 'Text' || el.type === 'Button') return 1
    const kids = (el.children ?? []).map(height)
    return el.props?.flexDirection === 'column' ? kids.reduce((x, y) => x + y, 0) : Math.max(0, ...kids)
  }
  for (const todos of [0, 9]) {
    if (todos > 0) await $.tool.call({ tool: 'mcp__flightdeck__todo', tool_use_id: 'td', add: Array.from({ length: todos }, (_, i) => `item ${i}`) } as never)
    for (const columns of [52, 66])
      for (let rows = 22; rows <= 44; rows++) {
        const ui = await $.ui.mount(pane(columns, rows))
        const at = `${todos} todos, ${columns}x${rows}`
        expect(await ui.find({ key: 'tab-gate' }), `control: open, ${at}`).toBeUndefined()
        expect([Boolean(await ui.find({ key: 're-a' })), Boolean(await ui.find({ key: 'gate-forget' }))], at).toEqual([true, true])
        expect(height(await ui.drawn()), at).toBeLessThanOrEqual(rows)
        await ui.unmount()
      }
  }
})
