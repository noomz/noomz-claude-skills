import { expect, test } from 'claude-code/testing'

import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// /clear and a resume swap the conversation: Claude Code empties the plugin's state and raises no session.start
// after /clear (B31, seen live on 2.1.354). The kit refuses a test's own `{ id }` for session.load, so the stand-in
// does what the engine does, ends the old session, empties the state and changes the id, then answers `skip`.

const usage = (cost: number) => ({
  value: { context: { percent: null, tokens: null, window: 200_000 }, cost: { usd: cost }, rateLimits: [{ kind: 'five_hour', percentUsed: 42 }, { kind: 'seven_day', percentUsed: 18 }] },
})
const session = async ($: Engine, on: On) => {
  const values = stateStoreWithoutRedraw(on)
  const host = { id: 'sess-old', mode: 'plan', cost: 1.5 }
  on('clock.now', () => ({ value: 1_000 }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: host.id }))
  on('session.version', () => ({ value: { version: '2.1.354' } }) as never)
  on('session.usage', () => usage(host.cost) as never)
  const engineState = () => {
    values.set('engine/mode/', { value: host.mode, version: 1 })
    values.set('engine/servers/', { value: [{ name: 'gmail', scope: 'user', state: 'connected' }], version: 1 })
  }
  engineState()
  on('session.load', async () => {
    await $.session.end({ reason: 'clear', sessionId: host.id } as never)
    values.clear()
    host.id = 'sess-new'
    host.cost = 0
    engineState()
    return { skip: 'stand-in' }
  })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  return { values, host }
}
const clear = ($: Engine) => $.session.load({ messages: [] } as never)
const command = async ($: Engine, args: string) => (await $.command.run({ command: 'flightdeck', args } as never)) as { text: string }
type Kept = { meta: unknown; main: { version: string | null; mode: string }; usage: { costUsd: number | null; limits: { kind: string; pct: number }[] }; use: { servers: { name: string }[] | null }; controls: { gateVisible: boolean | null; logVisible: boolean | null; intervention: boolean } }

test('V34: after /clear the version, mode, server list, cost and limits are read again, and the schema is stamped', async ($, on) => {
  const { values, host } = await session($, on)
  const kept = () => {
    const s = flightdeck(values) as unknown as Kept
    return [s.meta, s.main.version, s.main.mode, s.use.servers?.map(x => x.name), s.usage.costUsd, s.usage.limits.map(l => l.pct)]
  }
  expect(kept(), 'control: at the start').toEqual([{ schemaVersion: 8 }, '2.1.354', 'plan', ['gmail'], 1.5, [42, 18]])
  host.mode = 'acceptEdits'
  await clear($)
  expect(kept()).toEqual([{ schemaVersion: 8 }, '2.1.354', 'acceptEdits', ['gmail'], 0, [42, 18]])
  expect((await command($, 'id')).text).toContain('sess-new')
})

test("V34: the person's controls hold through /clear: approval and retry switched off stays off, and GATE and LOG stay hidden", async ($, on) => {
  const { values } = await session($, on)
  for (const args of ['intervention off', 'gate hide', 'log hide']) await command($, args)
  await clear($)
  expect((flightdeck(values) as unknown as Kept).controls).toEqual({ gateVisible: false, logVisible: false, intervention: false })
})

test('V34: with approval and retry off, a call refused after /clear offers neither; left on, it offers approve', async ($, on) => {
  const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
  on('tool.check', () => ({ decision: 'ask' }) as never)
  on('tool.call', () => ({ result: `Error: ${NO}`, text: NO, isError: true }) as never)
  const { host } = await session($, on)
  const refused = async (id: string) => {
    await $.tool.check({ tool: 'Bash', input: { command: 'touch a' }, tool_use_id: id } as never)
    await $.tool.call({ tool: 'Bash', command: 'touch a', tool_use_id: id } as never)
    const ui = await $.ui.mount({
      plugin: 'flightdeck', component: 'Pane', requestId: 'flightdeck', surface: 'terminal',
      props: { title: 'Flightdeck', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 70 }, view: {} },
    } as never)
    const has = (await ui.find({ key: `ok-${id}` })) !== undefined
    await ui.unmount()
    return has
  }
  // Approve is never offered in plan mode, the mode this session starts in.
  host.mode = 'default'
  await clear($)
  expect(await refused('on1'), 'control: on').toBe(true)
  await command($, 'intervention off')
  await clear($)
  expect(await refused('off1')).toBe(false)
})

test("V34: nothing of the ended session's text comes back after /clear", async ($, on) => {
  const { values } = await session($, on)
  await $.tool.call({ tool: 'mcp__flightdeck__todo', tool_use_id: 't1', add: ['old secret plan'] } as never)
  expect(JSON.stringify(flightdeck(values)), 'control: kept').toContain('old secret plan')
  await clear($)
  expect(JSON.stringify(flightdeck(values))).not.toContain('old secret plan')
  expect((await command($, 'todo')).text).toBe('The todo list is empty.')
})
