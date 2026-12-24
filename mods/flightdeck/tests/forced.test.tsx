import { expect, test } from 'claude-code/testing'

import { stateStoreWithoutRedraw } from './store'
import type { Engine } from './store'

// V3, B55: a forced size draws whole rows at every width it accepts. The deck is busy, the pane is mounted, and each
// drawn row is measured by cells counted here, apart from the code under test.

const NOW = 1_800_000_000_000
const START = NOW - 600_000
const TABS = ['todo', 'gate', 'agents', 'use', 'log'] as const
const LONG = { todo: 'TODO', gate: 'GATE', agents: 'WORKERS', use: 'USE', log: 'LOG' }
const SHORT = { ...LONG, agents: 'WORK' }

type Node = { type?: string; props?: { key?: string; hotkey?: string; label?: string; marginLeft?: number; columnGap?: number; flexDirection?: string; wrap?: string }; children?: unknown[] }
const isNode = (n: unknown): n is Node => typeof n === 'object' && n !== null
const nodes = (n: unknown): Node[] => (isNode(n) ? [n, ...(n.children ?? []).flatMap(nodes)] : [])
const pane = (bodyColumns: number, bodyRows: number) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
/** The cells a drawn row takes: its text, "k: " before a Button with a hotkey, margins and gaps. */
const cellsOf = (n: unknown): number => {
  if (typeof n === 'string') return [...n].length
  if (!isNode(n)) return 0
  const kids = (n.children ?? []).filter(c => typeof c === 'string' || isNode(c))
  return (n.props?.hotkey ? 3 : 0) + (n.props?.marginLeft ?? 0) + (n.props?.columnGap ?? 0) * Math.max(0, kids.length - 1) + kids.reduce((sum: number, c) => sum + cellsOf(c), 0)
}
/** Every row the pane draws: the parts of its columns that are no column themselves. A wrapped subject takes the rows it needs, so it is left out. */
const rowsOf = (n: unknown): Node[] =>
  !isNode(n) ? [] : n.props?.flexDirection === 'column' ? (n.children ?? []).flatMap(rowsOf) : nodes(n).some(x => x.props?.wrap === 'wrap') ? [] : [n]

const card = (i: number, o: Record<string, unknown> = {}) => ({
  id: `ag${i}`, type: 'general-purpose', model: 'claude-sonnet-5-5', description: `worker number ${i} reads the files`, status: 'running', spawnedAt: START + i, endedAt: null, parentId: null, durationMs: null,
  ctx: 41_000, out: 10, steps: 1, lastStop: null, tools: [{ text: 'Read → a.ts', isError: false }], toolCount: 12, ...o,
})
/** A deck with two digits in every count that can have them, and the tab `open` picked after all that would open another. */
const seed = (values: ReturnType<typeof stateStoreWithoutRedraw>, layout: 'open' | 'tabs' | null, open: string) => {
  const put = (key: string, value: unknown) => values.set(`flightdeck/${key}/`, { value, version: 1 })
  const tally = { rule: 12, granted: 11, ask: 10, cleared: 13, deny: 14 }
  const usual = { bucket: 'shell', detail: 'Bash → touch', agentId: null, verdict: 'deny', by: 'refused', refuser: 'person', approvable: true, epoch: 'e1', retriedAt: null }
  put('main', { model: 'claude-opus-5-5', effort: 'medium', mode: 'acceptEdits', steps: 123, isRunning: true, speed: { ttftMs: 900, tokPerS: 61.4 }, cachePct: 94, version: '2.1.357', speedHistory: [40, 97, 61.4], cache: { read: 1_200_000, fresh: 48_000 } })
  put('usage', { pct: 88, tokens: 880_000, window: 1_000_000, costUsd: 123.45, limits: [{ kind: 'five_hour', pct: 84, resetsAt: NOW + 7_800_000 }, { kind: 'seven_day', pct: 18, resetsAt: NOW + 345_600_000 }, { kind: 'seven_day_opus', pct: 5, resetsAt: null }], compactions: 12, lastCompactAt: START })
  const asks = Array.from({ length: 30 }, (_, i) => ({ id: `q${i}`, bucket: 'shell', detail: 'Bash → touch', agentId: null, at: START - i, verdict: 'ask', approvable: false }))
  put('gate', { recent: [...asks, ...Array.from({ length: 12 }, (_, i) => ({ ...usual, id: `k${i}`, at: START - i, refusedAt: START - i }))], totals: { file: tally, shell: tally, other: tally }, grants: [] })
  put('agents', [...Array.from({ length: 12 }, (_, i) => card(i)), card(90, { status: 'stale' }), card(91, { status: 'completed', endedAt: NOW - 1_000, durationMs: 9_000 })])
  put('todos', Array.from({ length: 12 }, (_, i) => ({ id: `t${i + 1}`, text: `a todo whose text goes on past the pane ${i}`, isDone: i > 10, isActive: i === 0 })))
  put('todoLast', 12)
  put('use', { skills: [{ name: 'a-skill-with-a-long-name', count: 12 }], mcp: [{ server: 'a-server-with-a-long-name', count: 12 }], servers: [{ name: 'a-server-with-a-long-name', scope: 'user', state: 'connected' }, { name: 'gh', scope: 'user', state: 'needs-auth' }] })
  put('log', Array.from({ length: 40 }, (_, i) => ({ at: START + i, who: 'general-purpose', text: `a log line that goes on past the pane ${i}`, agentId: null, kind: 'info' })))
  put('loops', Array.from({ length: 6 }, (_, i) => ({ id: `lp${i}`, steps: 2, firstAt: START, lastAt: NOW - 1_000, isDone: false })))
  put('turn', { edits: 12, errorStreak: 0, errors: 11, startedAt: START, costAtStart: 1 })
  put('receipt', { durationMs: 252_000, agents: 12, edits: 16, errors: 10, costDelta: 0.41, reason: 'answer' })
  put('hygiene', { masked: 12, rejected: 0 })
  put('controls', { gateVisible: true, logVisible: true, intervention: true })
  put('view', { expanded: null, viewDeny: null, gateOpen: null, gateOpenAt: null, layout, armed: null, gateExpanded: true, completedOpen: false, tab: open, tabAt: NOW - 1 })
}

const mountRows = async ($: Engine, W: number, rows: number) => {
  const ui = await $.ui.mount(pane(W, rows))
  const drawn = rowsOf(await ui.drawn())
  await ui.unmount()
  const tabs = drawn.find(r => r.props?.key === 'tabs')
  const labels = nodes(tabs).filter(n => n.props?.key?.startsWith('tab-')).map(n => [n.props?.key, n.props?.label?.replace(/ \d+$/, '')])
  return { drawn, tabs, labels, wide: drawn.filter(r => cellsOf(r) > W).map(r => `${W}x${rows} ${r.props?.key} ${cellsOf(r)}`) }
}
const named = (labels: Record<string, string>) => TABS.map(t => [`tab-${t}`, labels[t]])

// Forced open at 18 rows cannot hold its stats and steps down to tabs (B6).
for (const [layout, rows] of [['tabs', 18], ['tabs', 45], ['open', 18]] as const)
  test(`V3, B55: forced ${layout} at ${rows} rows draws every row whole from 40 to 51 columns, all five tabs by their short labels`, async ($, on) => {
    const values = stateStoreWithoutRedraw(on)
    on('clock.now', () => ({ value: NOW }))
    for (const open of TABS) {
      seed(values, layout, open)
      for (const W of [40, 41, 45, 51]) {
        const r = await mountRows($, W, rows)
        expect(r.drawn.length, 'control: rows measured').toBeGreaterThan(12)
        expect(r.labels, `${open} ${W}`).toEqual(named(SHORT))
        expect(r.wide, open).toEqual([])
      }
    }
  })

for (const layout of ['tabs', null] as const)
  test(`V3, V4: ${layout ? 'forced tabs' : 'short picked by auto'} from 52 columns keeps the long labels where they fit, and every tab inside the pane where they do not`, async ($, on) => {
    const values = stateStoreWithoutRedraw(on)
    on('clock.now', () => ({ value: NOW }))
    seed(values, layout, 'todo')
    // Two digits in the counts: the long row takes 53 cells.
    for (const [W, labels] of [[52, SHORT], [53, LONG], [66, LONG]] as const) {
      const r = await mountRows($, W, 18)
      expect(r.labels, `${W}`).toEqual(named(labels))
      expect(r.wide).toEqual([])
    }
    // One digit fewer and it fits at 52.
    values.set('flightdeck/todos/', { value: [], version: 2 })
    const quiet = await mountRows($, 52, 18)
    expect(quiet.labels).toEqual(named(LONG))
    expect(quiet.wide).toEqual([])
  })
