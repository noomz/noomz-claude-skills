import { expect, test } from 'claude-code/testing'

import { normalizeLog } from '../hooks/core'
import { flightdeck, leaves, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// V37: no stored value stops the pane drawing or a migration finishing. Each key is seeded whole and field by field
// with values no build writes, straight into the store, then the pane is mounted.

const NOW = 1_800_000_000_000
const START = NOW - 600_000
const pane = (bodyColumns: number, bodyRows: number) => ({
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})

const tally = { rule: 1, granted: 1, ask: 1, cleared: 1, deny: 2 }
const check = (id: string, o: Record<string, unknown>) => ({ id, bucket: 'shell', detail: 'Bash → touch', agentId: null, at: START, ...o })
const card = (id: string, o: Record<string, unknown>) => ({
  id, type: 'Explore', model: 'claude-sonnet-5-5', description: `task ${id}`, status: 'running', spawnedAt: START, endedAt: null, parentId: null, durationMs: null,
  ctx: 1_000, out: 10, steps: 1, lastStop: null, tools: [{ text: 'Read → a.ts', isError: false }], toolCount: 1, ...o,
})

/** A busy session as this build stores it, every field present. */
const GOOD: Record<string, unknown> = {
  main: { model: 'claude-opus-5-5', effort: 'medium', mode: 'default', steps: 4, isRunning: true, speed: { ttftMs: 900, tokPerS: 60 }, cachePct: 90, version: '2.1.357', speedHistory: [40, 60], cache: { read: 900, fresh: 100 } },
  usage: { pct: 40, tokens: 400_000, window: 1_000_000, costUsd: 1.5, limits: [{ kind: 'five_hour', pct: 62, resetsAt: NOW + 3_600_000 }, { kind: 'seven_day', pct: 84, resetsAt: NOW + 86_400_000 }], compactions: 1, lastCompactAt: START },
  gate: {
    recent: [
      check('k1', { verdict: 'rule' }),
      check('k2', { verdict: 'ask', approvable: true }),
      check('k3', { verdict: 'deny', by: 'rule', cause: 'Bash(rm:*)' }),
      check('k4', { verdict: 'deny', by: 'refused', refuser: 'person', approvable: true, epoch: 'e1', retriedAt: null, refusedAt: START }),
    ],
    totals: { file: tally, shell: tally, other: tally },
    grants: [{ denialId: 'k4', bucket: 'shell', detail: 'Bash → touch', at: START, uses: 1, epoch: 'e1' }],
  },
  agents: [card('ag1', {}), card('ag2', { parentId: 'ag1', status: 'completed', endedAt: NOW - 1_000, durationMs: 9_000, lastStop: 'end_turn' })],
  external: {
    cards: [{ kind: 'external', id: 'call1', taskId: 'task1', provider: 'codex', status: 'running', sequence: 1, startedAt: START, endedAt: null }],
    notices: [{ id: 'call1', taskId: 'task1', status: 'completed', at: START }],
  },
  controls: { gateVisible: true, logVisible: true, intervention: true },
  loops: [{ id: 'lp1', steps: 2, firstAt: START, lastAt: NOW - 1_000, isDone: false }],
  log: [{ at: START, who: 'you', text: 'kept line', agentId: null, kind: 'info' }],
  turn: { edits: 1, errorStreak: 0, errors: 1, startedAt: START, costAtStart: 1 },
  receipt: { durationMs: 5_000, agents: 1, edits: 2, errors: 0, costDelta: 0.5, reason: 'answer' },
  view: { expanded: 'ag1', viewDeny: 'gone', gateOpen: 'denied', gateOpenAt: 1, layout: 'open', armed: null, gateExpanded: true, completedOpen: true, tab: 'gate', tabAt: 1 },
  use: { skills: [{ name: 'tdd', count: 1 }], mcp: [{ server: 'gh', count: 1 }], servers: [{ name: 'gh', scope: 'user', state: 'connected' }] },
  todos: [{ id: 't1', text: 'ship it', isDone: false, isActive: true }],
  todoLast: 1,
  hygiene: { masked: 2, rejected: 0 },
  architect: null,
  roster: null,
}
const LISTS = ['agents', 'loops', 'log', 'todos']
/** One value of each type, so at least one is wrong for any field, and lists of rows that are no rows. */
const JUNK: readonly unknown[] = [null, true, 7, -1, 'junk', [], [null], [7, 'junk', [], {}], {}, { junk: 1 }]

/** `value` with the part at each path, the whole included, replaced by each junk value, and with junk rows put before each list's own. */
function* damaged(value: unknown, path = ''): Generator<[path: string, damaged: unknown]> {
  for (const junk of JUNK) yield [`${path || 'whole'} = ${JSON.stringify(junk)}`, junk]
  if (Array.isArray(value)) {
    yield [`${path || 'whole'} with junk rows`, [...JUNK, ...value]]
    for (const [i, x] of value.entries()) for (const [p, d] of damaged(x, `${path}.${i}`)) yield [p, value.map((y, j) => (j === i ? d : y))]
  } else if (typeof value === 'object' && value !== null) {
    for (const [k, x] of Object.entries(value)) for (const [p, d] of damaged(x, `${path}.${k}`)) yield [p, { ...value, [k]: d }]
  }
}

const engine = (on: On) => {
  const values = stateStoreWithoutRedraw(on)
  on('clock.now', () => ({ value: NOW }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [{ id: 'ag1', status: 'running' }] }) as never)
  on('tool.check', () => ({ decision: 'allow' }) as never)
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  const put = (key: string, value: unknown) => values.set(`flightdeck/${key}/`, { value, version: 99 })
  const seed = () => { for (const [key, value] of Object.entries(GOOD)) put(key, value) }
  return { values, put, seed }
}
const start = ($: Engine) => $.session.start({ cwd: '/w', surface: null, isInteractive: false })

/** What a pane of this seat draws, as one text; empty when it could not draw. */
const drawnText = async ($: Engine, columns: number, rows: number) => {
  const ui = await $.ui.mount(pane(columns, rows))
  const text = leaves(await ui.drawn()).map(([, s]) => s).join('\n')
  await ui.unmount()
  return text
}
const BROKEN = /undefined|NaN|Infinity|Invalid|\[object/

test('V37: a null log row does not break reading the log', () => {
  expect(normalizeLog([null, { at: 1, who: 'you', text: 'kept', kind: 'info', agentId: null }]).length).toBe(1)
})

test('V37: usage.limits null still draws the pane', async ($, on) => {
  const { put } = engine(on)
  await start($)
  put('usage', { limits: null })
  const ui = await $.ui.mount(pane(80, 70))
  expect(await ui.find({ key: 'top' })).toBeDefined()
  await ui.unmount()
})

// In parts, so no test nears the kit's time limit.
const PART = 120
for (const key of Object.keys(GOOD)) {
  const all = [...damaged(GOOD[key])]
  for (let from = 0; from < all.length; from += PART) {
    test(`V37: the pane draws whatever is stored under ${key}, whole or field by field, from ${from}`, async ($, on) => {
      const { put, seed } = engine(on)
      await start($)
      seed()
      const good = await drawnText($, 160, 90)
      for (const part of ['CONTEXT', 'QUOTA', 'TODO', 'GATE', 'WORKERS', 'SKILLS', 'LOG', 'ship it', 'kept line', 'task ag1']) expect(good.includes(part), `control: ${part}`).toBe(true)
      const failed: string[] = []
      for (const [what, value] of all.slice(from, from + PART)) {
        put(key, value)
        const text = await drawnText($, 160, 90)
        if (!text.includes('CONTEXT') || BROKEN.test(text)) failed.push(`${key} ${what}: ${BROKEN.exec(text)?.[0] ?? 'not drawn'}`)
      }
      expect(failed).toEqual([])
    })
  }
}

for (const [layout, columns, rows] of [['tabs', 100, 30], ['strip', 100, 30], ['auto', 45, 40], ['auto', 100, 40]] as const) {
  test(`V37: ${layout} at ${columns}x${rows} draws with each key null, of a wrong type, or a list holding null`, async ($, on) => {
    const { put, seed } = engine(on)
    await start($)
    const failed: string[] = []
    for (const key of Object.keys(GOOD)) {
      for (const junk of JUNK) {
        seed()
        put('view', { ...(GOOD.view as object), layout })
        put(key, junk)
        const text = await drawnText($, columns, rows)
        if (text.length === 0 || BROKEN.test(text)) failed.push(`${key} = ${JSON.stringify(junk)}: ${BROKEN.exec(text)?.[0] ?? 'not drawn'}`)
      }
    }
    expect(failed).toEqual([])
  })
}

test('V37: junk rows beside a good one leave only the good one', async ($, on) => {
  const { put, seed } = engine(on)
  await start($)
  seed()
  const good = await drawnText($, 160, 90)
  for (const key of LISTS) {
    put(key, [...JUNK, ...(GOOD[key] as unknown[])])
    expect(await drawnText($, 160, 90), key).toBe(good)
    put(key, GOOD[key])
  }
})

test('V14, V37: a start on schema 7 finishes, whatever one key holds', async ($, on) => {
  const { values, put, seed } = engine(on)
  const consult = { at: START, who: 'main', text: 'asked the advisor', agentId: null, kind: 'consult' }
  for (const key of Object.keys(GOOD)) {
    for (const junk of [...JUNK, ...(LISTS.includes(key) ? [[null, consult, ...(GOOD[key] as unknown[])]] : [])]) {
      seed()
      put(key, junk)
      put('meta', { schemaVersion: 7 })
      const what = `${key} = ${JSON.stringify(junk)}`
      await start($).catch(error => expect(String(error), what).toBe('no error'))
      expect(flightdeck(values).meta, what).toEqual({ schemaVersion: 8 })
      if (key !== 'agents' && key !== 'todos' && key !== 'loops') expect(JSON.stringify(flightdeck(values).log), what).not.toContain('advisor')
      if (key !== 'log' || JSON.stringify(junk).includes('kept line')) expect(JSON.stringify(flightdeck(values).log), what).toContain('kept line')
    }
  }
})

test('V37: a turn and its calls are still kept, whatever one key held', async ($, on) => {
  const { values, put, seed } = engine(on)
  await start($)
  for (const key of Object.keys(GOOD)) {
    for (const junk of JUNK) {
      seed()
      put(key, junk)
      const what = `${key} = ${JSON.stringify(junk)}`
      await $.tool.check({ tool: 'Edit', input: { file_path: '/w/new.ts' }, tool_use_id: 'e1' } as never)
      await $.tool.call({ tool: 'Edit', file_path: '/w/new.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
      await $.tool.call({ tool: 'mcp__flightdeck__todo', tool_use_id: 'td', add: ['next'] } as never)
      await $.command.run({ command: 'flightdeck', args: 'audit' } as never)
      const kept = flightdeck(values) as unknown as { log: { text: string }[]; todos: { text: string }[]; turn: { edits: number }; gate: { recent: { id: string }[]; totals: { file: { rule: number } } } }
      expect(kept.log.some(l => l.text.includes('new.ts')), `${what}: log`).toBe(true)
      expect(kept.todos.some(t => t.text === 'next'), `${what}: todos`).toBe(true)
      expect(kept.turn.edits, `${what}: turn`).toBe(key === 'turn' ? 1 : 2)
      expect(kept.gate.recent.some(c => c.id === 'e1'), `${what}: gate`).toBe(true)
      expect(kept.gate.totals.file.rule, `${what}: totals`).toBeGreaterThan(key === 'gate' ? 0 : tally.rule)
    }
  }
})