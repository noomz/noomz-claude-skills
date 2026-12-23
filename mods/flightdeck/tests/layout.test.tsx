import { expect, mock, test } from 'claude-code/testing'
import { flightdeck, leaves, stateStoreWithoutRedraw } from './store'

const pane = (bodyColumns: number, bodyRows: number, placement: 'dock' | 'inline' = 'dock', view: { agentId?: string } = {}, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'terminal') => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  surface,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement, scroll: { offset: 0, bodyRows }, view },
})
const rowKeys = async (ui: { drawn: () => Promise<unknown> }) => {
  const root = (await ui.drawn()) as { props?: { key?: string }; children?: { props?: { key?: string } }[] }
  return (root.children ?? []).map(c => c?.props?.key)
}

test('V3: inline or under 16 rows the pane is the strip, at most 5 rows and never more than its body', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  for (const [cols, rows, placement, want] of [[80, 70, 'inline', 5], [80, 8, 'inline', 5], [80, 15, 'dock', 5], [80, 4, 'dock', 4], [80, 3, 'dock', 3], [80, 2, 'inline', 2]] as const) {
    const ui = await $.ui.mount(pane(cols, rows, placement))
    expect((await rowKeys(ui)).length, `${cols}x${rows} ${placement}`).toBe(want)
    expect((await rowKeys(ui))[0]).toBe('strip-status')
    await ui.unmount()
  }
  const hidden = await $.ui.mount(pane(80, 1, 'inline'))
  expect(await hidden.find({ key: 'strip-status' })).toBeUndefined()
  await hidden.unmount()
})

test('V3: a surface other than the terminal is never hidden by a narrow body; it draws at least 40 columns', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount(pane(30, 70, 'dock', {}, surface))
    expect(await ui.find({ key: 'top-status' }), surface).toBeDefined()
    await ui.unmount()
  }
})

test('the strip names live workers and the rest, shows a nonzero masked count, and draws no session text, loops or worker list', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('session.id', () => ({ value: 'uuid-should-not-appear' }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-sonnet-5-5', agentId: e.tool_use_id }))
  on('tool.check', () => ({ decision: 'deny', reason: 'rule' }) as never)
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  for (let i = 0; i < 5; i++) {
    await $.agent.spawn({ prompt: 'work', description: `responsive task ${i}`, subagentType: 'general-purpose', tool_use_id: `responsive-${i}`, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  }
  for await (const _ of $.turn.step({ turnId: 'L1', index: 0, messageCount: 1, agentId: 'unclaimed-loop', model: 'claude-sonnet-5-5' })) void _
  const zeroMaskUi = await $.ui.mount(pane(80, 8, 'inline'))
  expect(await zeroMaskUi.find({ text: /masked/ })).toBeUndefined()
  expect(await zeroMaskUi.find({ text: /uuid-should-not-appear/ })).toBeUndefined()
  expect(await zeroMaskUi.find({ text: /other loops/ })).toBeUndefined()
  // Five live workers in half of 80 columns: some by name, the rest as +N.
  // Names are cut to 14 characters: "responsive ta…".
  const names = leaves(await zeroMaskUi.drawn()).filter(([, t]) => /^responsive t/.test(t))
  expect(names.length).toBeGreaterThanOrEqual(1)
  expect(await zeroMaskUi.find({ text: new RegExp(`^ {2}\\+${5 - names.length}$`) })).toBeDefined()
  expect(await zeroMaskUi.find({ key: 'card-responsive-0' })).toBeUndefined()
  await zeroMaskUi.unmount()

  await $.tool.check({ tool: 'Bash', input: { command: 'AKIAABCDEFGHIJKLMNOP x' }, tool_use_id: 'responsive-check' })
  for (const placement of ['inline', 'dock'] as const) {
    for (let rows = 2; rows <= 8; rows++) {
      const ui = await $.ui.mount(pane(80, rows, placement))
      expect((await rowKeys(ui)).length <= Math.min(5, rows), `${placement} fits ${rows} rows`).toBe(true)
      expect(await ui.find({ text: /1 masked/ })).toBeDefined()
      expect(await ui.find({ text: /session log/ })).toBeUndefined()
      await ui.unmount()
    }
  }
})

test('two live workers named on one strip row each keep their own clock, and the strip draws', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  let k = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `two${++k}` }))
  for (const d of ['alpha', 'beta']) await $.agent.spawn({ prompt: 'work', description: d, subagentType: 'Explore', tool_use_id: `two-${d}`, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  const ui = await $.ui.mount(pane(120, 8, 'inline'))
  expect(await ui.find({ key: 'strip-work' })).toBeDefined()
  expect(await ui.find({ text: /^alpha $/ })).toBeDefined()
  expect(await ui.find({ text: /^beta $/ })).toBeDefined()
  await ui.unmount()
})

test('V3: a forced open on a seat too low for every section cuts the sections from the bottom, with a count', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  for (let i = 0; i < 6; i++) await $.command.run({ command: 'flightdeck', args: `todo item ${i}` } as never)
  await $.command.run({ command: 'flightdeck', args: 'layout open' } as never)
  const height = (n: unknown): number => {
    if (!n || typeof n !== 'object') return 0
    const el = n as { type?: string; props?: { flexDirection?: string }; children?: unknown[] }
    if (el.type === 'Text' || el.type === 'Button') return 1
    const kids = (el.children ?? []).map(height)
    return el.props?.flexDirection === 'column' ? kids.reduce((a, b) => a + b, 0) : Math.max(0, ...kids)
  }
  // The 21 rows of stats stay whole (V1): seats from 24 rows hold them and part of the sections.
  for (const rows of [24, 30, 36]) {
    const ui = await $.ui.mount(pane(66, rows))
    expect(height(await ui.drawn()), `${rows}`).toBeLessThanOrEqual(rows)
    expect(await ui.find({ key: 'tab-todo' })).toBeUndefined()
    expect(await ui.find({ text: /^\+\d+ more rows$/ }), `${rows}`).toBeDefined()
    await ui.unmount()
  }
  const roomy = await $.ui.mount(pane(66, 80))
  expect(await roomy.find({ text: /more rows$/ })).toBeUndefined()
  await roomy.unmount()
})

test('V10, V3: a forced open cut never draws approve without the whole subject line under it', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.check', () => ({ decision: 'ask' }))
  const no = "The user doesn't want to proceed with this tool use. The tool use was rejected."
  on('tool.call', () => ({ result: `Error: ${no}`, text: no, isError: true }) as never)
  for (let i = 0; i < 4; i++) {
    await $.tool.call({ tool: 'Bash', command: `touch /tmp/a/fairly/long/path/number/${i}/so/the/subject/wraps/over/more/than/one/row.txt`, tool_use_id: `r${i}` } as never)
  }
  await $.command.run({ command: 'flightdeck', args: 'layout open' } as never)
  const keys = (n: unknown, out: string[] = []): string[] => {
    if (!n || typeof n !== 'object') return out
    const el = n as { props?: { key?: string }; children?: unknown[] }
    if (typeof el.props?.key === 'string') out.push(el.props.key)
    for (const c of el.children ?? []) keys(c, out)
    return out
  }
  let sawApprove = false
  for (let rows = 22; rows <= 60; rows++) {
    const ui = await $.ui.mount(pane(64, rows))
    const drawn = keys(await ui.drawn())
    for (const k of drawn.filter(k => k.startsWith('ok-'))) {
      sawApprove = true
      const id = k.slice(3)
      expect(drawn.some(d => d.startsWith('gate-line-') && d.endsWith(`-${id}`)), `${rows} rows: ${k} without its subject`).toBe(true)
    }
    await ui.unmount()
  }
  expect(sawApprove).toBe(true)
})

test('V3, B6: a forced size the seat cannot hold steps down and never draws past the body', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  const height = (n: unknown): number => {
    if (!n || typeof n !== 'object') return 0
    const el = n as { type?: string; props?: { flexDirection?: string }; children?: unknown[] }
    if (el.type === 'Text' || el.type === 'Button') return 1
    const kids = (el.children ?? []).map(height)
    return el.props?.flexDirection === 'column' ? kids.reduce((a, b) => a + b, 0) : Math.max(0, ...kids)
  }
  for (const [layout, rows, drawn] of [['open', 18, 'tab-todo'], ['open', 12, 'strip-status'], ['tabs', 16, 'strip-status'], ['tabs', 17, 'tab-todo']] as const) {
    await $.command.run({ command: 'flightdeck', args: `layout ${layout}` } as never)
    const ui = await $.ui.mount(pane(66, rows))
    expect(await ui.find({ key: drawn }), `${layout} ${rows}`).toBeDefined()
    expect(height(await ui.drawn()), `${layout} ${rows}`).toBeLessThanOrEqual(rows)
    await ui.unmount()
  }
})

test('the strip keeps a pending ask and main view at 2 rows', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'v1' }))
  on('tool.check', () => ({ decision: 'ask' }))
  await $.turn.start({ text: 'go', turnId: 'P1' })
  await $.agent.spawn({ prompt: 'work', description: 'viewed worker', subagentType: 'general-purpose', tool_use_id: 'sp-v1', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.turn.complete({ answer: 'done', durationMs: 500, isAborted: false, turnId: 'P1', reason: 'answer' } as never)
  await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'ask-1' })

  const ui = await $.ui.mount(pane(80, 2, 'inline', { agentId: 'v1' }))
  expect(await rowKeys(ui)).toEqual(['strip-status', 'strip-attention'])
  expect(await ui.find({ key: 'view-main' })).toBeDefined()
  expect(await ui.find({ text: /! 1 pending/ })).toBeDefined()
  await ui.unmount()
})

test('a short dock draws the stats, one row of tabs and one section, WORKERS opening by itself while one is live, with no border around a section', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-sonnet-5-5', agentId: e.subagentType === 'architect' ? 'adv1' : 'n1' }))
  await $.turn.start({ text: 'go', turnId: 'N1' })
  await $.agent.spawn({ prompt: 'work', description: 'narrow worker', subagentType: 'general-purpose', tool_use_id: 'sp-n1', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.agent.spawn({ prompt: 'review', description: 'check design', subagentType: 'architect', tool_use_id: 'sp-adv1', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)

  const roundBorders = (node: unknown): string[] => {
    if (!node || typeof node !== 'object') return []
    const el = node as { props?: { borderStyle?: string; borderColor?: string }; children?: unknown[] }
    const own = el.props?.borderStyle === 'round' ? [el.props.borderColor ?? ''] : []
    return [...own, ...(el.children ?? []).flatMap(roundBorders)]
  }

  for (const [cols, rows] of [[66, 18], [66, 30], [110, 30], [44, 30]] as const) {
    const docked = await $.ui.mount(pane(cols, rows, 'dock'))
    const at = `${cols}x${rows}`
    expect(await docked.find({ key: 'top-status' }), at).toBeDefined()
    expect(await docked.find({ text: /^─+$/ }), at).toBeDefined()
    for (const tab of ['tab-todo', 'tab-gate', 'tab-agents', 'tab-use', 'tab-log']) expect(await docked.find({ key: tab }), `${at} ${tab}`).toBeDefined()
    expect(await docked.find({ text: /narrow worker/ }), at).toBeDefined()
    expect(await docked.find({ text: /the model keeps them here/ }), at).toBeUndefined()
    expect(roundBorders(await docked.drawn()), at).toEqual([])
    await docked.unmount()
  }
})

test('hide, shrink and grow renders preserve session state and restore the dashboard', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  await $.turn.start({ text: 'go', turnId: 'responsive-turn' })
  const before = JSON.stringify(flightdeck(values))
  for (const [columns, rows, hidden, hasSections] of [[120, 70, false, true], [39, 70, true, false], [80, 18, false, true], [80, 4, false, false], [0, 0, true, false], [120, 70, false, true]] as const) {
    const ui = await $.ui.mount(pane(columns, rows))
    expect(Boolean(await ui.find({ text: /working/ }))).toBe(!hidden)
    expect(Boolean(await ui.find({ text: /the model keeps them here/ }))).toBe(hasSections)
    await ui.unmount()
  }
  expect(JSON.stringify(flightdeck(values))).toBe(before)
})
