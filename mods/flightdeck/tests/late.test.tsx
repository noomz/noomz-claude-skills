import { expect, test } from 'claude-code/testing'

import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// V36: what the person switched or cleared stays so, whatever was still running. Each race holds one step of the
// engine or one write of the pane's state, does what overtakes it, then lets it go.

const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const pane = (bodyColumns: number, bodyRows = 70) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
/** An engine whose steps (`verdict`, `call`, `load`, `submit`, `spawn`) and writes of the pane's state keys can each be held once. */
const engine = (on: On) => {
  const wanted = new Set<string>()
  const held = new Map<string, () => void>()
  const at = async (key: string) => {
    if (!wanted.delete(key)) return
    await new Promise<void>(resolve => held.set(key, resolve))
  }
  const values = stateStoreWithoutRedraw(on, async e => { if (e.plugin === 'flightdeck') await at(e.key) })
  let now = 1_000
  on('clock.now', () => ({ value: (now += 10) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }) as never)
  on('session.load', async () => { await at('load'); return { skip: 'stand-in' } })
  on('agent.list', () => ({ value: [] }) as never)
  on('agent.spawn', async () => { await at('spawn'); return { model: 'claude-sonnet-5-5', agentId: 'kid' } as never })
  on('prompt.submit', async (_$, e) => {
    if (wanted.has('submit')) { await at('submit'); throw new Error('not delivered') }
    return { text: e.text } as never
  })
  on('tool.check', async (_$, e) => { if (e.tool === 'Bash') await at('verdict'); return { decision: e.tool === 'Bash' ? 'ask' : 'allow' } as never })
  on('tool.call', async (_$, e) => {
    await at('call')
    const command = String((e as { command?: unknown }).command ?? '')
    if (e.tool === 'Bash' && command.startsWith('touch')) return { result: `Error: ${NO}`, text: NO, isError: true } as never
    if (e.tool === 'Read') return { result: 'Error: no such file', text: 'no such file', isError: true } as never
    return { result: 'ok', text: 'ok' } as never
  })
  /** Runs `run` until it is held at `key`; answers what it started and the release. */
  const holdAt = async <T,>(key: string, run: () => Promise<T>) => {
    held.delete(key)
    wanted.add(key)
    const running = run()
    for (let i = 0; i < 20_000 && !held.has(key); i++) await Promise.resolve()
    expect(held.has(key), `control: held at ${key}`).toBe(true)
    return { running, release: held.get(key)! }
  }
  return { values, holdAt }
}
const settle = async () => { for (let i = 0; i < 5_000; i++) await Promise.resolve() }
const start = ($: Engine) => $.session.start({ cwd: '/w', surface: null, isInteractive: false })
const check = ($: Engine, id: string, command = 'touch a') => $.tool.check({ tool: 'Bash', input: { command }, tool_use_id: id } as never) as Promise<{ decision: string }>
const call = ($: Engine, input: Record<string, unknown>) => $.tool.call(input as never)
const refuse = async ($: Engine, id: string, command = 'touch a') => {
  await check($, id, command)
  await call($, { tool: 'Bash', command, tool_use_id: id })
}
const command = async ($: Engine, args: string) => (await $.command.run({ command: 'flightdeck', args } as never)) as { text: string }
const add = ($: Engine, text: string) => call($, { tool: 'mcp__flightdeck__todo', tool_use_id: text, add: [text] })
const kept = (values: Parameters<typeof flightdeck>[0]) => flightdeck(values) as unknown as {
  controls: { gateVisible: boolean | null; logVisible: boolean | null; intervention: boolean }
  todos: { id: string; text: string; isDone: boolean }[]
  log: { text: string }[]
  gate: { recent: { id: string }[] }
}
/** The person approves refusal `id` in a pane of its own. */
const approve = async ($: Engine, id: string) => {
  const ui = await $.ui.mount(pane(80))
  for (let i = 0; i < 2; i++) { await ui.press({ key: `ok-${id}` }); await ui.redraw() }
  await ui.unmount()
}

// ---------------------------------------------------------------- the person's switches

test('V36 (B50): what the person switches while a load runs holds, in the pane and in effect', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  const load = await holdAt('load', () => $.session.load({ messages: [] } as never))
  for (const args of ['intervention off', 'gate show', 'log hide']) await command($, args)
  load.release()
  await load.running
  expect(kept(values).controls).toEqual({ gateVisible: true, logVisible: false, intervention: false })
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(80))
  expect(await ui.find({ text: /intervention off/ })).toBeDefined()
  expect(await ui.find({ key: 'ok-a' })).toBeUndefined()
  await ui.unmount()
})

test('V34, V36: a switch given while /clear empties the state holds, and so do the ones given before it', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  await command($, 'log hide')
  const load = await holdAt('load', () => $.session.load({ messages: [] } as never))
  await $.session.end({ reason: 'clear', sessionId: 'old' } as never)
  values.clear()
  await command($, 'intervention off')
  load.release()
  await load.running
  expect(kept(values).controls).toEqual({ gateVisible: null, logVisible: false, intervention: false })
})

for (const [first, last] of [['on', 'off'], ['off', 'on']] as const) {
  test(`V36: intervention ${last} given while ${first} is still being kept wins, in the pane and in effect`, async ($, on) => {
    const { values, holdAt } = engine(on)
    await start($)
    if (first === 'on') await command($, 'intervention off')
    const earlier = await holdAt('controls', () => command($, `intervention ${first}`))
    await command($, `intervention ${last}`)
    earlier.release()
    await earlier.running
    const isOn = last === 'on'
    expect(kept(values).controls.intervention).toBe(isOn)
    await refuse($, 'a')
    // The pane reads what is kept; what is in effect shows in whether the refusal was held for approval.
    expect((kept(values).gate.recent.at(-1) as { approvable?: boolean }).approvable).toBe(isOn)
  })
}

test('V36: a session that starts while intervention off is still being kept does not switch it back on', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  const off = await holdAt('controls', () => command($, 'intervention off'))
  await start($)
  off.release()
  await off.running
  expect(kept(values).controls.intervention).toBe(false)
  await refuse($, 'a')
  expect((kept(values).gate.recent.at(-1) as { approvable?: boolean }).approvable).toBe(false)
})

// ---------------------------------------------------------------- a reset overtakes

const OVERTAKEN: [string, string, ($: Engine) => Promise<unknown>][] = [
  ['an edit', 'call', $ => call($, { tool: 'Edit', file_path: '/w/oldname.ts', old_string: 'a', new_string: 'b', tool_use_id: 'c1' })],
  ['a call that fails', 'call', $ => call($, { tool: 'Read', file_path: '/w/oldname.ts', tool_use_id: 'c1' })],
  ['a call the person refuses', 'call', async $ => { await check($, 'c1', 'touch oldname'); await call($, { tool: 'Bash', command: 'touch oldname', tool_use_id: 'c1' }) }],
  ['a call whose text holds a secret', 'call', $ => call($, { tool: 'Bash', command: 'touch password=hunter2', tool_use_id: 'c1' })],
  ['an MCP call', 'call', $ => call($, { tool: 'mcp__oldname__read', tool_use_id: 'c1' })],
  ['a skill', 'call', $ => call($, { tool: 'Skill', skill: 'oldname', tool_use_id: 'c1' })],
  ['an external run', 'call', $ => call($, { tool: 'Bash', command: 'codex exec oldname', tool_use_id: 'c1' })],
  ["a subagent's edit", 'call', $ => call($, { tool: 'Edit', file_path: '/w/oldname.ts', old_string: 'a', new_string: 'b', tool_use_id: 'c1', agentId: 'kid' })],
  ['a check waiting for its verdict', 'verdict', $ => check($, 'c1', 'touch oldname')],
  ['a check being kept', 'gate', $ => check($, 'c1', 'touch password=hunter2')],
  ['a spawn', 'spawn', $ => $.agent.spawn({ subagentType: 'Explore', name: 'oldname', description: 'oldname token=abc123', prompt: 'x' } as never)],
  ['a log line being kept', 'log', $ => call($, { tool: 'Edit', file_path: '/w/oldname.ts', old_string: 'a', new_string: 'b', tool_use_id: 'c1' })],
]
for (const [what, step, run] of OVERTAKEN) {
  test(`V36 (B51): ${what} overtaken by a reset writes no text and no count after it`, async ($, on) => {
    const { values, holdAt } = engine(on)
    await start($)
    const { running, release } = await holdAt(step, () => run($))
    await command($, 'reset')
    const after = JSON.stringify(flightdeck(values))
    release()
    await running
    await settle()
    expect(JSON.stringify(flightdeck(values))).toBe(after)
    // The same thing done after the reset is kept.
    await run($)
    expect(JSON.stringify(flightdeck(values)), 'control: kept when nothing overtakes it').not.toBe(after)
  })
}

test('V36 (B51): a retry that fails after a reset brings back no old text', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  await refuse($, 'a')
  await approve($, 'a')
  const ui = await $.ui.mount(pane(80))
  const { release } = await holdAt('submit', async () => { await ui.press({ key: 're-a' }) })
  await settle()
  expect(JSON.stringify(kept(values).log), 'control: the retry is logged').toContain('retry queued')
  await command($, 'reset')
  release()
  await settle()
  expect(kept(values).log).toEqual([])
  await ui.unmount()
})

test('V36 (B51): an external run still to be kept when a reset comes is not kept; its check, begun after the reset, is', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  const { running, release } = await holdAt('external', () => call($, { tool: 'Bash', command: 'codex exec oldname', tool_use_id: 'c1' }))
  await command($, 'reset')
  release()
  await running
  expect((flightdeck(values).external as { cards: unknown[] }).cards).toEqual([])
  expect(kept(values).log).toEqual([])
  expect(kept(values).gate.recent.map(c => c.id)).toEqual(['c1'])
})

test('V36 (B51): an approval overtaken by a reset writes no text', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(80))
  await ui.press({ key: 'ok-a' })
  await ui.redraw()
  const { running, release } = await holdAt('gate', async () => { await ui.press({ key: 'ok-a' }) })
  await command($, 'reset')
  release()
  await running
  expect(kept(values).log).toEqual([])
  await ui.unmount()
})

test('V36: a press forgotten by intervention off, with no reset, still says so', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  await refuse($, 'a')
  const ui = await $.ui.mount(pane(80))
  await ui.press({ key: 'ok-a' })
  await ui.redraw()
  const { running, release } = await holdAt('gate', async () => { await ui.press({ key: 'ok-a' }) })
  await command($, 'intervention off')
  release()
  await running
  expect(kept(values).log.at(-1)?.text).toContain('approvable now')
  await ui.unmount()
})

test('V36 (B52): a todo add overtaken by a reset adds nothing, says so, and shares no id', async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  for (const key of ['todos', 'todoLast']) {
    const { running, release } = await holdAt(key, () => add($, 'first'))
    await command($, 'reset')
    await add($, 'second')
    release()
    expect(JSON.stringify(await running), key).toContain('reset')
    expect(kept(values).todos.map(t => [t.id, t.text]), key).toEqual([['t1', 'second']])
    await add($, 'third')
    expect(kept(values).todos.map(t => t.id), key).toEqual(['t1', 't2'])
    await command($, 'reset')
  }
})

test("V36 (B52): the person's add and tick overtaken by a reset change nothing", { options: { todoEdits: true } }, async ($, on) => {
  const { values, holdAt } = engine(on)
  await start($)
  const typed = await holdAt('todos', () => command($, 'todo first'))
  await command($, 'reset')
  typed.release()
  expect((await typed.running).text).toMatch(/^Todo not added/)
  expect(kept(values).todos).toEqual([])
  await add($, 'old')
  const ui = await $.ui.mount(pane(80))
  const tick = await holdAt('todos', async () => { await ui.press({ key: 'todo-t1' }) })
  await command($, 'reset')
  await add($, 'new')
  tick.release()
  await tick.running
  expect(kept(values).todos).toEqual([{ id: 't1', text: 'new', isDone: false }])
  await ui.unmount()
})

// ---------------------------------------------------------------- what is hidden or shown

test('V36 (B53): log hide hides the log in every size, the line of the strip included, and log show brings it back', async ($, on) => {
  engine(on)
  await start($)
  await refuse($, 'a')
  for (const [columns, rows] of [[100, 5], [40, 5], [40, 30], [80, 70]] as const) {
    const ui = await $.ui.mount(pane(columns, rows))
    const drawn = async () => { await ui.redraw(); return JSON.stringify(await ui.drawn()) }
    const hasLog = async () => /LOG/.test(await drawn())
    expect(await hasLog(), `control: ${columns}x${rows}`).toBe(true)
    await command($, 'log hide')
    expect(await hasLog(), `${columns}x${rows}`).toBe(false)
    if (rows === 5) expect(await drawn()).not.toContain('denied by')
    await command($, 'log show')
    expect(await hasLog(), `shown again: ${columns}x${rows}`).toBe(true)
    await ui.unmount()
  }
})

for (const [panels, order] of [['todo,gate', ['todo', 'gate', 'log']], ['todo', ['todo', 'gate', 'log']], ['log,todo', ['log', 'todo', 'gate']]] as const) {
  test(`V36 (B56): with panels ${panels}, gate show and log show make each a tab and a section, those left out last`, { options: { panels } }, async ($, on) => {
    engine(on)
    await start($)
    await refuse($, 'a')
    const keysOf = async (kind: 'tab' | 'section', columns: number, rows: number) => {
      const ui = await $.ui.mount(pane(columns, rows))
      const text = JSON.stringify(await ui.drawn())
      await ui.unmount()
      return [...new Set([...text.matchAll(new RegExp(`"${kind}-(todo|gate|log)"`, 'g'))].map(m => m[1]))]
    }
    expect(await keysOf('tab', 40, 30), 'control: as panels says').toEqual(panels.split(','))
    await command($, 'log show')
    await command($, 'gate show')
    expect(await keysOf('tab', 40, 30)).toEqual([...order])
    expect(await keysOf('section', 80, 70)).toEqual([...order])
    await command($, 'log hide')
    expect(await keysOf('tab', 40, 30)).toEqual(order.filter(p => p !== 'log'))
    expect(await keysOf('section', 80, 70)).toEqual(order.filter(p => p !== 'log'))
  })
}

test('V36 (B46): gate show makes GATE a tab and a section though panels leaves it out, and review opens it', { options: { panels: 'todo,log' } }, async ($, on) => {
  const { values } = engine(on)
  await start($)
  await refuse($, 'a')
  let ui = await $.ui.mount(pane(40, 30))
  expect(await ui.find({ key: 'tab-gate' }), 'control: left out').toBeUndefined()
  await command($, 'gate show')
  await ui.redraw()
  expect(await ui.find({ key: 'tab-gate' })).toBeDefined()
  await ui.press({ key: 'tab-todo' })
  await ui.redraw()
  expect(await ui.find({ key: 'section-gate' }), 'control: TODO picked').toBeUndefined()
  await ui.press({ key: 'gate-review' })
  await ui.redraw()
  expect(await ui.find({ key: 'ok-a' })).toBeDefined()
  await ui.unmount()
  ui = await $.ui.mount(pane(80))
  expect(await ui.find({ key: 'section-gate' })).toBeDefined()
  await command($, 'gate hide')
  await ui.redraw()
  expect(await ui.find({ key: 'section-gate' })).toBeUndefined()
  expect(kept(values).controls.gateVisible).toBe(false)
  await ui.unmount()
})
