import { expect, mock, test } from 'claude-code/testing'

import { normalizeCard } from '../hooks/core'
import type { ManagedActivity } from '../hooks/managed'
import { WORKER_ROWS, workerColumns, workerRows } from '../hooks/sections'
import type { WorkerInput } from '../hooks/sections'
import { lineWidth, rowsHeight, segWidth } from '../hooks/stats'
import type { Row, Seg } from '../hooks/stats'
import type { AgentCard, ExternalCard, Loop } from '../types'
import type { SafeText } from '../hooks/hygiene'
import { stateStoreWithoutRedraw } from './store'

const s = (x: string) => x as SafeText
const text = (segs: Seg[]) => segs.map(x => x.text).join('')
const line = (rows: Row[], key: string) => rows.find(r => r.key === key) as Extract<Row, { kind: 'line' }> | undefined
const workerLines = (rows: Row[]) => rows.filter((r): r is Extract<Row, { kind: 'line' }> => r.kind === 'line' && r.key.startsWith('worker-'))
const presses = (rows: Row[]) => rows.flatMap(r => (r.kind === 'line' ? [...r.left, ...r.right] : [])).filter(x => x.press !== undefined)
/** Cells drawn before the first lane cell, a hotkey's `k: ` prefix included (V31). */
const laneStart = (r: Extract<Row, { kind: 'line' }>) => {
  const i = r.left.findIndex(x => /^[·█]+$/.test(x.text))
  return r.left.slice(0, i).reduce((n, x) => n + segWidth(x), 0)
}
const laneOf = (r: Extract<Row, { kind: 'line' }>) => r.left.filter(x => /^[·█]*$/.test(x.text) && x.text !== '').map(x => x.text).join('')

const card = (id: string, o: Partial<AgentCard> = {}): AgentCard => ({ ...normalizeCard({ id }), description: s(`task ${id}`), type: s('Explore'), spawnedAt: 1_000, ...o })
const ext = (id: string, o: Partial<ExternalCard> = {}): ExternalCard => ({ kind: 'external', id: s(id), taskId: null, provider: 'codex', status: 'running', sequence: 1, startedAt: 1_000, endedAt: null, ...o })
const mgd = (key: string, o: Partial<ManagedActivity> = {}): ManagedActivity => ({ spawnKey: key, provider: 'pi-bolt', status: 'live', sessionId: null, phase: null, exitCode: null, signal: null, startedAt: 1_000, lastAt: 1_000, endedAt: null, ...o })
const input = (o: Partial<WorkerInput> = {}): WorkerInput => ({
  native: [], external: [], managed: [], live: 0, review: 0, completed: 0, completedOpen: false,
  viewed: null, expanded: null, viewDeny: null, cards: o.native ?? [], loops: [], now: 2_000, ...o,
})

test('V11: a child sits under its parent with a branch mark, at any depth, and the header names the depth', () => {
  const native = [card('a'), card('a1', { parentId: 'a' }), card('a1x', { parentId: 'a1' }), card('a2', { parentId: 'a' }), card('b')]
  const rows = workerRows(input({ native, live: 5 }), 60, true)
  expect(workerLines(rows).map(r => r.key)).toEqual(['worker-a', 'worker-a1', 'worker-a1x', 'worker-a2', 'worker-b'])
  const branch = (id: string) => line(rows, `worker-${id}`)!.left[0]!.text
  expect(['a', 'a1', 'a1x', 'a2', 'b'].map(branch)).toEqual(['', '├ ', '│ └ ', '└ ', ''])
  expect(text(line(rows, 'workers-head')!.left)).toBe('WORKERS  5 live · depth 3')
})

test('V11: live workers lead across native, external and managed, the viewed one first, then review, then done', () => {
  const native = [card('done1', { status: 'done', endedAt: 1_500 }), card('live1'), card('viewed1', { status: 'done', endedAt: 1_200 })]
  const rows = workerRows(input({ native, external: [ext('x1', { status: 'failed', endedAt: 1_400 }), ext('x2')], managed: [mgd('m1')], viewed: 'viewed1' }), 66, true)
  expect(workerLines(rows).map(r => r.key)).toEqual(['worker-viewed1', 'worker-live1', 'worker-external:x2:1', 'worker-managed:m1', 'worker-external:x1:1', 'worker-done1'])
})

test('V11: number hotkeys go to native rows only; external and managed rows press nothing', () => {
  const rows = workerRows(input({ native: [card('n1'), card('n2')], external: [ext('x1')], managed: [mgd('m1')] }), 66, true)
  expect(presses(rows).filter(p => p.press?.startsWith('card-')).map(p => [p.press, p.hotkey])).toEqual([['card-n1', '1'], ['card-n2', '2']])
  expect(presses(rows).some(p => /x1|m1/.test(p.press ?? ''))).toBe(false)
  expect(text(line(rows, 'worker-external:x1:1')!.left)).toMatch(/^● {4}external codex · running/)
})

test('V11: every lane starts in the same column on root, child and grandchild rows, at every width', () => {
  for (const W of [40, 52, 66, 120]) {
    const native = [card('a'), card('b', { parentId: 'a' }), card('c', { parentId: 'b' }), card('d', { parentId: 'c' }), card('e', { parentId: 'd' })]
    const rows = workerLines(workerRows(input({ native }), W, true))
    const col = workerColumns(W)
    expect(rows.map(laneStart), `${W}`).toEqual(rows.map(() => col.num + col.name + 1))
    for (const r of rows) expect([...laneOf(r)].length, `${W} ${r.key}`).toBe(col.lane)
  }
})

test('V31: each worker draws its number once, and numbered, external, managed and stale rows share one lane column and fit, at every width', () => {
  const native = [card('n1'), card('n2', { parentId: 'n1' }), card('st', { status: 'stale' })]
  for (let W = 40; W <= 120; W++) {
    const rows = workerLines(workerRows(input({ native, external: [ext('x1')], managed: [mgd('m1')] }), W, true))
    const col = workerColumns(W)
    expect(rows.map(r => r.key), `${W}`).toEqual(['worker-n1', 'worker-n2', 'worker-external:x1:1', 'worker-managed:m1', 'worker-st'])
    for (const r of rows) {
      expect(laneStart(r), `${W} ${r.key}`).toBe(col.num + col.name + 1)
      expect(lineWidth(r.left, r.right), `${W} ${r.key}`).toBeLessThanOrEqual(W)
    }
    // The number is the name Button's hotkey only: no other run draws it.
    const n1 = rows[0]!
    expect(n1.left.find(x => x.press === 'card-n1')?.hotkey).toBe('1')
    expect(n1.left.filter(x => x.press === undefined).some(x => /\d/.test(x.text)), `${W}`).toBe(false)
  }
})

test('V12: lanes share one axis from the earliest shown start to now; a running lane reaches the right edge, an ended one stops', () => {
  const native = [card('a', { spawnedAt: 1_000, status: 'done', endedAt: 1_500 }), card('b', { spawnedAt: 1_500 })]
  const rows = workerRows(input({ native, now: 2_000, completedOpen: true }), 52, true)
  const W = workerColumns(52).lane
  const [a = '', b = ''] = ['worker-b', 'worker-a'].map(k => laneOf(line(rows, k)!))
  expect(a.endsWith('█')).toBe(true)
  expect(a.indexOf('█')).toBe(Math.floor(W / 2))
  expect(b.startsWith('█')).toBe(true)
  expect(b.endsWith('·')).toBe(true)
  expect(text(line(rows, 'workers-axis')!.left).trimStart()).toMatch(/^\d\d:\d\d +now$/)
})

test('V12: an unknown start draws no lane and a dash, and does not move the axis', () => {
  const rows = workerRows(input({ native: [card('k', { spawnedAt: 1_000 }), card('u', { spawnedAt: 0 })], now: 2_000 }), 52, true)
  expect(laneOf(line(rows, 'worker-u')!)).not.toMatch(/█/)
  expect(text(line(rows, 'worker-u')!.right)).toBe('—')
  expect(laneOf(line(rows, 'worker-k')!)).toMatch(/^█+$/)
  // With no known start among the shown rows there is no axis row at all.
  expect(line(workerRows(input({ native: [card('u', { spawnedAt: 0 })] }), 52, true), 'workers-axis')).toBeUndefined()
})

test('V12: overlapping workers each keep their own span on the shared axis', () => {
  const native = [card('a', { spawnedAt: 1_000 }), card('b', { spawnedAt: 1_250, status: 'done', endedAt: 1_750 }), card('c', { spawnedAt: 1_500 })]
  const rows = workerRows(input({ native, now: 2_000, completedOpen: true }), 66, true)
  const lane = (k: string) => laneOf(line(rows, `worker-${k}`)!)
  const span = (l: string): [number, number] => [l.indexOf('█'), l.lastIndexOf('█')]
  const [a0, a1] = span(lane('a'))
  const [b0, b1] = span(lane('b'))
  const [c0, c1] = span(lane('c'))
  expect(a0).toBe(0)
  expect(a1).toBe(lane('a').length - 1)
  expect(c1).toBe(lane('c').length - 1)
  expect(b0 > a0 && b0 < c0 && b1 > c0 && b1 < c1).toBe(true)
})

test('V11: past the cap the rows fold into one "+N more" row and the axis spans only the shown rows', () => {
  const native = Array.from({ length: 12 }, (_, i) => card(`w${i}`, { spawnedAt: i === 11 ? 10 : 1_000 + i }))
  const rows = workerRows(input({ native }), 66, true)
  expect(workerLines(rows).length).toBe(WORKER_ROWS - 1)
  expect(text(line(rows, 'workers-more')!.left)).toBe(`  +${12 - (WORKER_ROWS - 1)} more`)
  // w11's start (10) is folded away, so the shown lanes start at the axis's left edge.
  expect(laneOf(line(rows, 'worker-w0')!).startsWith('█')).toBe(true)
  // The header names the hotkeys drawn, not the workers held: 1-7 here, 1 under a four-row tab.
  expect(text(line(rows, 'workers-head')!.right)).toBe(`1-${WORKER_ROWS - 1} transcript`)
  expect(text(line(workerRows(input({ native }), 66, false, 4), 'workers-head')!.right)).toBe('1 transcript')
})

test('V11: a running worker keeps a ticking clock while its transcript is viewed; a finished one does not', () => {
  const rows = workerRows(input({ native: [card('r'), card('f', { status: 'done', endedAt: 1_500 })], viewed: 'r', completedOpen: true }), 66, true)
  expect(line(rows, 'worker-r')!.left[1]?.text).toBe('▶ ')
  expect(line(rows, 'worker-r')!.right[0]?.since).toBe(1_000)
  expect(line(rows, 'worker-f')!.right[0]).toBeDefined()
  expect(line(rows, 'worker-f')!.right[0]?.since).toBeUndefined()
  // A stale row's dismiss Button fits the time column with its margin, so its lane keeps the full width.
  const stale = workerRows(input({ native: [card('st', { status: 'stale' })] }), 52, true)
  const col = workerColumns(52)
  expect(col.time).toBeGreaterThanOrEqual(1 + [...'stale ×'].length)
  expect(lineWidth(line(stale, 'worker-st')!.left, [])).toBe(col.num + col.name + 1 + col.lane)
})

test('V11: one detail row names the selected worker: type, model, context and tool count, and whether it is shown', () => {
  const sel = card('d1', { model: 'claude-sonnet-5-5', steps: 3, ctx: 41_000, toolCount: 14 })
  const viewed = workerRows(input({ native: [sel], viewed: 'd1' }), 66, true)
  expect(text(line(viewed, 'workers-detail')!.left)).toBe('  ▸ Explore · Sonnet 5.5 · ctx 41k · 14 tools')
  expect(text(line(viewed, 'workers-detail')!.right)).toBe('in main view')
  expect(presses(viewed).find(p => p.press === 'view-main')?.hotkey).toBe('m')
  const denied = workerRows(input({ native: [sel], expanded: 'd1', viewDeny: 'no agent holds the id' }), 66, true)
  expect(text(line(denied, 'workers-detail')!.right)).toBe('not shown: no agent holds the id')
  const none = workerRows(input({ native: [sel] }), 66, true)
  expect(text(line(none, 'workers-detail')!.left)).toMatch(/a number opens its transcript/)
  expect(text(line(none, 'workers-head')!.right)).toBe('1 transcript')
  // A row per state: no worker yet, a stale one with its dismiss Button.
  expect(text(line(workerRows(input(), 66, false), 'workers-none')!.left)).toBe('  no workers yet')
  // With none live and some done, the row names what is empty (V30).
  const done = [card('d1', { status: 'done', endedAt: 1_500 })]
  expect(text(line(workerRows(input({ native: [], cards: done, completed: 1 }), 49, false), 'workers-none')!.left)).toBe('  none live')
  const stale = workerRows(input({ native: [card('st', { status: 'stale' })], review: 1 }), 66, true)
  expect(presses(stale).find(p => p.press === 'stale-st')?.text).toBe('stale ×')
  expect(text(line(stale, 'workers-head')!.left)).toBe('WORKERS  0 live · 1 review')
})

test('V11: the done count is the completed toggle, h, and says whether the list is open', () => {
  const rows = workerRows(input({ native: [card('a')], live: 1, completed: 3 }), 66, true)
  expect(presses(rows).find(p => p.press === 'toggle-completed')).toMatchObject({ text: '3 done ▸', hotkey: 'h' })
  expect(presses(workerRows(input({ native: [card('a')], completed: 3, completedOpen: true }), 66, true)).find(p => p.press === 'toggle-completed')?.text).toBe('3 done ▾')
})

test('V11: a finished parent the closed completed list hides is still drawn, dimmed, so its running child keeps its place', () => {
  const parent = card('p', { status: 'done', endedAt: 1_500 })
  const grand = card('g', { status: 'done', endedAt: 1_400, parentId: null })
  const mid = card('m', { status: 'done', endedAt: 1_450, parentId: 'g' })
  const child = card('c', { parentId: 'p' })
  const deep = card('d', { parentId: 'm' })
  // The partition hides the done cards: only the running ones arrive, every card is held.
  const rows = workerRows(input({ native: [child, deep], cards: [parent, grand, mid, child, deep], live: 2, completed: 3 }), 66, true)
  expect(workerLines(rows).map(r => r.key)).toEqual(['worker-p', 'worker-c', 'worker-g', 'worker-m', 'worker-d'])
  expect(line(rows, 'worker-c')!.left[0]?.text).toBe('└ ')
  expect(line(rows, 'worker-d')!.left[0]?.text).toBe('  └ ')
  const parentName = line(rows, 'worker-p')!.left.find(s => s.press === 'card-p')
  expect(parentName?.tone).toBe('faint')
  expect(text(line(rows, 'workers-head')!.left)).toMatch(/depth 3/)
  // Opened, the done ones arrive as rows of their own, not twice.
  const open = workerRows(input({ native: [child, deep, parent, mid, grand], cards: [parent, grand, mid, child, deep], completedOpen: true }), 66, true)
  expect(workerLines(open).length).toBe(5)
})

const loop = (id: string, o: Partial<Loop> = {}): Loop => ({ id, steps: 1, firstAt: 1_000, lastAt: 1_990, isDone: false, ...o })

test('V24: the other-loops row is the last row of WORKERS, only once a loop is seen, and counts in the height', () => {
  const without = workerRows(input({ native: [card('a')] }), 66, true)
  expect(line(without, 'workers-loops')).toBeUndefined()
  // Active is a step within the last 15 s: l1 is, l2 is done, l3 went quiet long ago.
  const loops = [loop('l1', { lastAt: 99_990 }), loop('l2', { isDone: true }), loop('l3', { lastAt: 100 })]
  const rows = workerRows(input({ native: [card('a')], loops, now: 100_000 }), 66, true)
  expect(rows.at(-1)?.key).toBe('workers-loops')
  expect(text(line(rows, 'workers-loops')!.left)).toBe('other loops 3 seen · 1 active')
  expect(text(line(rows, 'workers-loops')!.right)).toBe('●✓○')
  expect(rowsHeight(rows)).toBe(rowsHeight(without) + 1)
  // Loops alone still draw the section: the header and the loops row.
  expect(workerRows(input({ loops }), 66, true).map(r => r.key)).toEqual(['workers-head', 'workers-loops'])
})

test('V4, V11: under a tab the rows fit every room; loops go first, then the axis, then the detail row, never the header', () => {
  const native = Array.from({ length: 10 }, (_, i) => card(`w${i}`, { parentId: i > 0 ? `w${i - 1}` : null }))
  const d = input({ native, external: [ext('x1')], managed: [mgd('m1')], loops: [loop('l1')], viewed: 'w0' })
  for (let room = 1; room <= 20; room++) {
    const rows = workerRows(d, 52, false, room)
    expect(rowsHeight(rows), `room ${room}`).toBeLessThanOrEqual(room)
    expect(rows[0]?.key).toBe('workers-head')
    if (room >= 3) expect(workerLines(rows).length, `room ${room}`).toBeGreaterThanOrEqual(1)
    const keys = rows.map(r => r.key)
    if (keys.includes('workers-loops')) expect(keys).toContain('workers-axis')
    if (keys.includes('workers-axis')) expect(keys).toContain('workers-detail')
  }
  expect(workerRows(d, 52, false, 4).map(r => r.key)).toEqual(['workers-head', 'worker-w0', 'workers-more', 'workers-detail'])
})

const spawnArgs = (k: number, parentAgentId?: string) => ({
  prompt: 'do the task',
  description: `task ${k}`,
  subagentType: 'general-purpose',
  tool_use_id: `spawn${k}`,
  provider: { plugin: 'engine', tier: 'core' as const },
  parentModel: 'claude-opus-5-5',
  background: true,
  fork: false,
  ...(parentAgentId === undefined ? {} : { parentAgentId }),
})

test('V11, V16: a nested spawn draws under its parent in the pane, and drawing calls no agent.list', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  let lists = 0
  on('agent.list', () => {
    lists++
    return { value: [] } as never
  })
  let k = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `ag${++k}` }) as never)
  await $.agent.spawn(spawnArgs(1) as never)
  await $.agent.spawn(spawnArgs(2, 'ag1') as never)
  await $.agent.spawn(spawnArgs(3, 'ag2') as never)
  const ui = await $.ui.mount({ plugin: 'flightdeck', component: 'Pane', requestId: 'flightdeck', surface: 'terminal', props: { title: 'Flightdeck', isFocused: true, bodyColumns: 66, placement: 'dock', scroll: { offset: 0, bodyRows: 70 }, view: {} } })
  const before = lists
  await ui.redraw()
  await ui.redraw()
  expect(lists).toBe(before)
  expect(await ui.find({ key: 'card-ag2', text: /^task 2$/ })).toBeDefined()
  expect(await ui.find({ text: /^└ $/ })).toBeDefined()
  expect(await ui.find({ text: /^ {2}└ $/ })).toBeDefined()
  expect(await ui.find({ text: /depth 3/ })).toBeDefined()
  await ui.unmount()
})
