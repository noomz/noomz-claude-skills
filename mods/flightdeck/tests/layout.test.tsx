import { expect, mock, test } from 'claude-code/testing'
import { narrowBudget, narrowFits, paneLayout } from '../hooks/layout'
import type { Layout } from '../types'
import { flightdeck, leaves, stateStoreWithoutRedraw } from './store'

const pane = (bodyColumns: number, bodyRows: number, placement: 'dock' | 'inline' = 'dock', view: { agentId?: string } = {}) => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement, scroll: { offset: 0, bodyRows }, view },
})

const choose = (columns: number, rows: number, layout: Layout = 'auto', placement: 'dock' | 'inline' = 'dock', screenRows = 40) =>
  paneLayout({ layout, ...pane(columns, rows, placement), viewport: { columns: 160, rows: screenRows } })

test('terminal layout respects the measured body, not the wider viewport', () => {
  for (const width of [0, 1, 39]) expect(choose(width, 70)).toEqual({ kind: 'hidden' })
  for (const width of [40, 48, 54, 66, 109]) expect(choose(width, 24)).toEqual({ kind: 'compact', columns: width, columnWidth: width })
  expect(choose(110, 24)).toEqual({ kind: 'wide', columns: 110, columnWidth: 54 })
  expect(choose(110, 24, 'compact').kind).toBe('compact')
  expect(choose(109, 24, 'wide').kind).toBe('compact')
})

test('short terminals hide, summarize, or use borderless narrow dock without changing the selected layout', () => {
  for (const layout of ['auto', 'compact', 'wide', 'mini'] as const) {
    expect(choose(80, 70, layout, 'dock', 15).kind).toBe('hidden')
    expect(choose(80, 1, layout).kind).toBe('hidden')
  }
  expect(choose(80, 2)).toEqual({ kind: 'mini', columns: 80, rows: 2 })
  expect(choose(80, 15)).toEqual({ kind: 'mini', columns: 80, rows: 8 })
  expect(choose(80, 16)).toEqual({ kind: 'narrow', columns: 80, rows: 16 })
  expect(choose(80, 23)).toEqual({ kind: 'narrow', columns: 80, rows: 23 })
  expect(choose(120, 20)).toEqual({ kind: 'narrow', columns: 120, rows: 20 })
  expect(choose(80, 24).kind).toBe('compact')
  expect(choose(120, 23, 'wide').kind).toBe('wide')
})

test('narrowBudget measures core row demand and signals fallback to mini when core rows exceed height', () => {
  expect(narrowFits(16, 16)).toBe(true)
  expect(narrowFits(16, 17)).toBe(false)
  const ok = narrowBudget(16, { mainRows: 7, bannerRows: 1, workerHeaderRows: 1, workerCoreRows: 5, completedToggleRows: 1, footerRows: 1 })
  expect(ok.fits).toBe(true)
  expect(ok.maxWorkers).toBe(2)
  const capped = narrowBudget(16, { mainRows: 6, bannerRows: 0, workerHeaderRows: 1, workerCoreRows: 6, hasCapOverflow: true, completedToggleRows: 0, footerRows: 1 })
  expect(capped.fits).toBe(true)
  expect(capped.maxWorkers).toBe(5)
  const tight = narrowBudget(10, { mainRows: 7, bannerRows: 1, workerHeaderRows: 1, workerCoreRows: 3, completedToggleRows: 1, footerRows: 1 })
  expect(tight.fits).toBe(false)
})

test('inline summaries take at most a quarter of the screen and never exceed their body', () => {
  expect(choose(80, 20, 'auto', 'inline', 16)).toEqual({ kind: 'mini', columns: 80, rows: 4 })
  expect(choose(80, 20, 'auto', 'inline', 28)).toEqual({ kind: 'mini', columns: 80, rows: 7 })
  expect(choose(80, 20, 'auto', 'inline', 32)).toEqual({ kind: 'mini', columns: 80, rows: 8 })
  expect(choose(80, 3, 'mini', 'inline')).toEqual({ kind: 'mini', columns: 80, rows: 3 })
  expect(paneLayout({ layout: 'auto', ...pane(80, 8, 'inline') })).toEqual({ kind: 'mini', columns: 80, rows: 8 })
})

test('terminal size thresholds do not hide remote surfaces', () => {
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    expect(paneLayout({ layout: 'auto', ...pane(30, 10), surface, viewport: { columns: 30, rows: 10 } }).kind).toBe('compact')
  }
})

test('a busy mini summary fits every row budget, hides zero masks, shows nonzero masks, and drops UUID and loops', async ($, on) => {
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
  await zeroMaskUi.unmount()

  await $.tool.check({ tool: 'Bash', input: { command: 'AKIAABCDEFGHIJKLMNOP x' }, tool_use_id: 'responsive-check' })
  for (const placement of ['inline', 'dock'] as const) {
    for (let rows = 2; rows <= 8; rows++) {
      const ui = await $.ui.mount(pane(80, rows, placement))
      const root = await ui.drawn() as { children?: unknown[] }
      expect((root.children ?? []).filter(Boolean).length <= rows, `${placement} fits ${rows} rows`).toBe(true)
      const agentRows = leaves(root).filter(([, text]) => /^responsive task /.test(text))
      expect(agentRows.length).toBe(Math.min(3, Math.max(0, rows - 4)))
      expect(await ui.find({ text: /1 masked/ })).toBeDefined()
      expect(await ui.find({ text: /session log/ })).toBeUndefined()
      if (rows >= 4) expect(await ui.find({ text: new RegExp(`^\\+${5 - agentRows.length} more agents`) })).toBeDefined()
      await ui.unmount()
    }
  }
})

test('mini prioritizes pending permissions and [m] main view over history even at 2 rows', async ($, on) => {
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
  const root = await ui.drawn() as { children?: unknown[] }
  expect((root.children ?? []).filter(Boolean).length).toBe(2)
  expect(await ui.find({ key: 'view-main' })).toBeDefined()
  expect(await ui.find({ text: /! 1 pending/ })).toBeDefined()
  await ui.unmount()
})

test('narrow dock (16-23 rows) renders borderless hairline layout while standard and wide docks draw the borderless top block and wrap workers, an architect among them, in rounded borders', async ($, on) => {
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

  const narrow = await $.ui.mount(pane(66, 18, 'dock'))
  expect(await narrow.find({ text: /narrow worker/ })).toBeDefined()
  expect(await narrow.find({ key: 'drawer-gate' })).toBeDefined()
  expect(await narrow.find({ key: 'drawer-log' })).toBeDefined()
  expect(await narrow.find({ text: /^─+$/ })).toBeDefined()
  const narrowTree = await narrow.drawn() as { children?: { props?: { paddingX?: number } }[] }
  expect(roundBorders(narrowTree)).toEqual([])
  expect(narrowTree.children?.filter(Boolean).at(-1)?.props?.paddingX).toBe(0)
  await narrow.unmount()

  for (const cols of [66, 110]) {
    const docked = await $.ui.mount(pane(cols, 30, 'dock'))
    const dockedTree = await docked.drawn() as { children?: { props?: { paddingX?: number } }[] }
    const borders = roundBorders(dockedTree)
    expect(borders, `cols=${cols}`).not.toContain('claude')
    expect(borders, `cols=${cols}`).toContain('suggestion')
    expect(await docked.find({ key: 'top-status' }), `cols=${cols}`).toBeDefined()
    expect(borders, `cols=${cols}`).not.toContain('merged')
    expect(dockedTree.children?.filter(Boolean).at(-1)?.props?.paddingX, `footer paddingX cols=${cols}`).toBe(2)
    await docked.unmount()
  }
})

test('hide, shrink and grow renders preserve session state and restore the dashboard', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  await $.turn.start({ text: 'go', turnId: 'responsive-turn' })
  const before = JSON.stringify(flightdeck(values))
  for (const [columns, rows, hidden, hasFooter] of [[120, 70, false, true], [39, 70, true, false], [80, 18, false, true], [80, 4, false, false], [0, 0, true, false], [120, 70, false, true]] as const) {
    const ui = await $.ui.mount(pane(columns, rows))
    expect(Boolean(await ui.find({ text: /working/ }))).toBe(!hidden)
    expect(Boolean(await ui.find({ key: 'drawer-log' }))).toBe(hasFooter)
    await ui.unmount()
  }
  expect(JSON.stringify(flightdeck(values))).toBe(before)
})
