import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_GATE, TOOL_COUNT_CAP, laneSpans, normalizeCard, noteTool, textFields, workerTree } from '../hooks/core'
import type { AgentCard } from '../types'
import { flightdeck, stateStoreWithoutRedraw } from './store'

const n = (id: string, parentId: string | null = null) => ({ id, parentId })
const shape = (rows: ReturnType<typeof workerTree<{ id: string; parentId: string | null }>>) => rows.map(r => `${r.branch}${r.item.id}:${r.depth}`)

test('the worker tree puts each child under its parent, in the order given, with branch marks', () => {
  const rows = workerTree([n('a'), n('b'), n('a1', 'a'), n('a2', 'a'), n('a1x', 'a1'), n('b1', 'b'), n('c')])
  expect(shape(rows)).toEqual(['a:0', '├ a1:1', '│ └ a1x:2', '└ a2:1', 'b:0', '└ b1:1', 'c:0'])
})

test('a child listed before its parent still sits under it, and deep nesting keeps its rails', () => {
  expect(shape(workerTree([n('c', 'b'), n('b', 'a'), n('a'), n('d', 'a')]))).toEqual(['a:0', '├ b:1', '│ └ c:2', '└ d:1'])
  expect(shape(workerTree([n('a'), n('b', 'a'), n('c', 'b'), n('d', 'c')]))).toEqual(['a:0', '└ b:1', '  └ c:2', '    └ d:3'])
})

test('a worker whose parent is not shown, or is itself, is a root; a cycle loses no worker and never loops', () => {
  expect(shape(workerTree([n('x', 'gone'), n('y', 'y')]))).toEqual(['x:0', 'y:0'])
  const cyc = workerTree([n('p', 'q'), n('q', 'p'), n('r')])
  expect(cyc.map(r => r.item.id).sort()).toEqual(['p', 'q', 'r'])
  expect(cyc.length).toBe(3)
  expect(workerTree([])).toEqual([])
})

test('lanes share one axis from the earliest start to now; a running lane reaches the right edge', () => {
  const [a, b, c] = laneSpans([{ startedAt: 1000, endedAt: 1500 }, { startedAt: 1250, endedAt: null }, { startedAt: 1500, endedAt: 2000 }], 2000, 20)
  expect(a).toEqual({ before: 0, bar: 10, after: 10 })
  expect(b).toEqual({ before: 5, bar: 15, after: 0 })
  expect(c).toEqual({ before: 10, bar: 10, after: 0 })
})

test('overlapping lanes each keep their own span, and every lane is at least one cell inside the width', () => {
  const lanes = laneSpans([{ startedAt: 1000, endedAt: 1900 }, { startedAt: 1100, endedAt: 1200 }, { startedAt: 1999, endedAt: 1999 }, { startedAt: 2000, endedAt: null }], 2000, 10)
  for (const l of lanes) expect(l && l.bar >= 1 && l.before + l.bar + l.after === 10).toBe(true)
  expect(lanes[0]).toEqual({ before: 0, bar: 9, after: 1 })
  expect(lanes[1]).toEqual({ before: 1, bar: 1, after: 8 })
  expect(lanes[3]).toEqual({ before: 9, bar: 1, after: 0 })
})

test('an unknown start draws no lane and does not move the axis', () => {
  const lanes = laneSpans([{ startedAt: 0, endedAt: 1500 }, { startedAt: null, endedAt: null }, { startedAt: Number.NaN, endedAt: 1 }, { startedAt: 1000, endedAt: 1500 }], 2000, 20)
  expect(lanes.slice(0, 3)).toEqual([null, null, null])
  expect(lanes[3]).toEqual({ before: 0, bar: 10, after: 10 })
  expect(laneSpans([], 2000, 20)).toEqual([])
})

test('an ended lane with an end before its start still draws one cell, and a lane from now fits the width', () => {
  expect(laneSpans([{ startedAt: 1000, endedAt: 500 }, { startedAt: 2000, endedAt: 2000 }], 2000, 4)).toEqual([
    { before: 0, bar: 1, after: 3 },
    { before: 3, bar: 1, after: 0 },
  ])
})

test('V17: a card counts its tool calls, 0 for state older than the field, and the count holds at its cap', () => {
  expect(normalizeCard({ id: 'a' }).toolCount).toBe(0)
  expect(normalizeCard({ id: 'a', toolCount: 'x' }).toolCount).toBe(0)
  const note = { text: '' as never, isError: false }
  expect(noteTool(noteTool(normalizeCard({ id: 'a' }), note), note).toolCount).toBe(2)
  expect(noteTool({ ...normalizeCard({ id: 'a' }), toolCount: TOOL_COUNT_CAP }, note).toolCount).toBe(TOOL_COUNT_CAP)
  expect(noteTool({ ...normalizeCard({ id: 'a' }), toolCount: Number.NaN }, note).toolCount).toBe(1)
})

test('a stored card reads a parent only when it is a non-empty id', () => {
  expect([normalizeCard({ id: 'a' }).parentId, normalizeCard({ id: 'a', parentId: 7 }).parentId, normalizeCard({ id: 'a', parentId: '' }).parentId, normalizeCard({ id: 'a', parentId: 'p' }).parentId]).toEqual([null, null, null, 'p'])
})

test('V11, V17: a parent id is kept only as a plain id of at most 64 characters, and the audit lists its length', () => {
  const kept = (parentId: unknown) => normalizeCard({ id: 'a', parentId }).parentId
  expect(kept('p'.repeat(64))).toBe('p'.repeat(64))
  for (const odd of ['p'.repeat(65), 'password=hunter2', 'a b', 'a\n', String.fromCodePoint(0x1b) + '[31m', 'é1']) expect(kept(odd), JSON.stringify(odd)).toBe(null)
  const view = { expanded: null, viewDeny: null, gateOpen: null, layout: null, armed: null }
  const fields = textFields({ log: [], agents: [normalizeCard({ id: 'a', parentId: 'ag1' })], gate: DEFAULT_GATE, view })
  expect(fields.find(f => f.path === 'agents.0.parentId')).toEqual({ path: 'agents.0.parentId', length: 3 })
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

test('a spawn keeps its parent when Flightdeck holds that card, and none for the main loop or an unknown parent', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }) as never)
  let k = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `ag${++k}` }) as never)
  await $.agent.spawn(spawnArgs(1) as never)
  await $.agent.spawn(spawnArgs(2, 'ag1') as never)
  await $.agent.spawn(spawnArgs(3, 'ag2') as never)
  await $.agent.spawn(spawnArgs(4, 'not-a-card') as never)
  const cards = flightdeck(values).agents as AgentCard[]
  expect(cards.map(c => [c.id, c.parentId])).toEqual([['ag1', null], ['ag2', 'ag1'], ['ag3', 'ag2'], ['ag4', null]])
  expect(shape(workerTree(cards))).toEqual(['ag1:0', '└ ag2:1', '  └ ag3:2', 'ag4:0'])
})
