import { expect, mock, test } from 'claude-code/testing'
import type { Check, Gate, LogLine, Todo, Use } from '../types'
import type { On } from './store'
import { flightdeck, stateStoreWithoutRedraw } from './store'
import { DEFAULT_GATE, parseConfig } from '../hooks/core'
import type { DenialRow } from '../hooks/grants'
import { LOG_ROWS, TAB_HOTKEY, TODO_SHOWN, gateRows, gateTrigger, logRowsOf, pickTab, tabRow, todoRows, useRows, workersTrigger, wrapRows } from '../hooks/sections'
import type { GateInput } from '../hooks/sections'
import { DASH, rowsHeight } from '../hooks/stats'
import type { Row, Seg } from '../hooks/stats'
import type { SafeText } from '../hooks/hygiene'

const s = (x: string) => x as SafeText
const text = (segs: Seg[]) => segs.map(x => x.text).join('')
const lineOf = (rows: Row[], key: string) => rows.find(r => r.key === key) as Extract<Row, { kind: 'line' }>
const presses = (rows: Row[]) => rows.flatMap(r => (r.kind === 'line' ? [...r.left, ...r.right] : r.kind === 'pair' ? r.cells.flatMap(c => [...c.left, ...c.right]) : [])).filter(x => x.press !== undefined)

// ---------------------------------------------------------------- TODO (V15)

const todo = (id: string, t: string, isDone = false, isActive = false): Todo => ({ id, text: s(t), isDone, ...(isActive ? { isActive } : {}) })

test('V15: TODO counts done todos, marks each, puts now on the active one, and gives every row a tick Button and the header an add Button', () => {
  const rows = todoRows([todo('t1', 'map the seam', true), todo('t2', 'redesign workers', false, true), todo('t3', 'write the spec')], 52, true)
  expect(text(lineOf(rows, 'todo-head').left)).toBe('TODO  1 of 3 done')
  expect(presses(rows).map(p => p.press)).toEqual(['todo-add', 'todo-t1', 'todo-t2', 'todo-t3'])
  expect(text(lineOf(rows, 'todo-t1').left)).toBe('  ✓ map the seam')
  expect(text(lineOf(rows, 'todo-t2').left)).toBe('  ▶ redesign workers')
  expect(text(lineOf(rows, 'todo-t2').right)).toBe('now')
  expect(text(lineOf(rows, 'todo-t3').left)).toBe('  ○ write the spec')
  expect(text(lineOf(todoRows([], 52, false), 'todo-head').left)).toBe('none yet')
})

test('V15: past the shown cap finished todos fold first into one +N more row, and the shown ones keep list order', () => {
  const list = [...Array.from({ length: 6 }, (_, i) => todo(`t${i + 1}`, `done ${i + 1}`, true)), ...Array.from({ length: 6 }, (_, i) => todo(`t${i + 7}`, `open ${i + 7}`))]
  const rows = todoRows(list, 52, true)
  const shown = rows.filter(r => /^todo-t/.test(r.key)).map(r => r.key)
  expect(shown.length).toBe(TODO_SHOWN)
  expect(shown).toEqual(['todo-t5', 'todo-t6', 'todo-t7', 'todo-t8', 'todo-t9', 'todo-t10', 'todo-t11', 'todo-t12'])
  expect(text(lineOf(rows, 'todo-more').left)).toBe('  +4 more')
})

// ---------------------------------------------------------------- GATE (V10)

let at = 1000
const refused = (id: string, detail: string, approvable = true): Extract<Check, { verdict: 'deny'; by: 'refused' }> => ({
  id, bucket: 'shell', detail: s(detail), agentId: null, at: at++, verdict: 'deny', by: 'refused', refuser: 'person', approvable, epoch: 'e1', retriedAt: null,
})
const row = (check: DenialRow['check'], status: DenialRow['status'], uses = 0): DenialRow => ({
  check, status, grant: status === 'approved' || status === 'retried' ? { denialId: check.id, bucket: check.bucket, detail: check.detail, at: 1, uses, epoch: 'e1' } : null,
})
const gateInput = (rows: DenialRow[], over: Partial<GateInput> = {}): GateInput => ({
  gate: DEFAULT_GATE, rows, open: null, armed: null, intervention: true, liveGrants: 0, decider: 'you', gateLabel: 'GATE',
  lineOf: id => `Bash xx → ${id === 'long' ? 'git push origin main --force-with-lease '.repeat(4).trim() : 'git push'}`,
  agentOf: () => null,
  ...over,
})

test('V10: every refusal a press may approve draws its whole subject under it, wrapped and counted, with approve on its row', () => {
  const rows = gateRows(gateInput([row(refused('long', 'Bash → git'), 'approvable'), row(refused('short', 'Bash → git'), 'approvable')]), 52, true)
  const wraps = rows.filter((r): r is Extract<Row, { kind: 'wrap' }> => r.kind === 'wrap')
  expect(wraps.map(w => w.text.trim().startsWith('Bash xx →'))).toEqual([true, true])
  expect(wraps[0]!.text).toBe(`  Bash xx → ${'git push origin main --force-with-lease '.repeat(4).trim()}`)
  expect(wraps[0]!.rows).toBeGreaterThan(1)
  expect(rowsHeight(rows)).toBe(rows.length - wraps.length + wraps.reduce((n, w) => n + w.rows, 0))
  expect(presses(rows).filter(p => p.press?.startsWith('ok-')).map(p => [p.press, p.text, p.hotkey])).toEqual([['ok-long', 'approve', 'a'], ['ok-short', 'approve', undefined]])
})

test('V10: no subject line, no approve; intervention off draws neither approve nor retry and says so', () => {
  const forgotten = gateRows(gateInput([row(refused('gone', 'Bash → git'), 'approvable')], { lineOf: () => null }), 52, true)
  expect(presses(forgotten).some(p => p.press === 'ok-gone')).toBe(false)
  const off = gateRows(gateInput([row(refused('a', 'Bash → git'), 'approvable'), row(refused('b', 'Bash → git'), 'approved')], { intervention: false }), 52, true)
  expect(presses(off).some(p => /^(ok|re)-/.test(p.press ?? ''))).toBe(false)
  expect(text(lineOf(off, 'gate-foot').left)).toBe('intervention off')
})

test('V10: arming turns approve into confirm on the same row; an approved row offers retry; two rows of one call draw one Button each', () => {
  const a = refused('a', 'Bash → git')
  const rows = gateRows(gateInput([row(a, 'approvable'), row(refused('b', 'Bash → ls'), 'approved', 2)], { armed: 'a', liveGrants: 1 }), 64, true)
  expect(presses(rows).map(p => [p.press, p.text, p.hotkey])).toEqual([
    ['gate-file', 'file 0', 'f'], ['gate-shell', 'shell 0', 's'], ['gate-other', 'other 0', 'o'], ['gate-denied', '0 denied ▾', 'd'],
    ['ok-a', 'confirm', 'a'], ['re-b', 'retry', 'r'], ['gate-forget', 'forget all', 'x'],
  ])
  expect(text(lineOf(rows, 'gate-row-1-b').right)).toContain('approved · used 2×')
  const twice = gateRows(gateInput([row({ ...a, verdict: 'deny', by: 'rule', cause: s('Bash(git:*)') } as never, 'blocked'), row(a, 'approvable')]), 64, true)
  expect(presses(twice).filter(p => p.press === 'ok-a').length).toBe(1)
})

test('GATE opens one bucket on demand, its last five checks with their verdicts', () => {
  const recent: Check[] = Array.from({ length: 7 }, (_, i) => ({ id: `f${i}`, bucket: 'file', detail: s(`Read → /a${i}`), agentId: null, at: i, verdict: 'rule' }))
  const g: Gate = { ...DEFAULT_GATE, recent, totals: { ...DEFAULT_GATE.totals, file: { rule: 7, granted: 0, ask: 0, cleared: 0, deny: 0 } } }
  const rows = gateRows(gateInput([], { gate: g, open: 'file' }), 64, true)
  expect(rows.filter(r => r.key.startsWith('gate-check-')).map(r => r.key)).toEqual(['gate-check-f2', 'gate-check-f3', 'gate-check-f4', 'gate-check-f5', 'gate-check-f6'])
  expect(presses(rows).find(p => p.press === 'gate-file')?.text).toBe('file 7 ▾')
})

test('a wrapped subject counts the rows a terminal takes: words kept whole, a word longer than a row split', () => {
  expect(wrapRows('abc def', 7)).toBe(1)
  expect(wrapRows('abc defg', 7)).toBe(2)
  expect(wrapRows('abcdefghij', 4)).toBe(3)
  expect(wrapRows('ab abcdefghij', 4)).toBe(4)
  expect(wrapRows('', 10)).toBe(1)
})

// ---------------------------------------------------------------- USE (V13)

test('V13: USE is four fixed rows: skills by count, MCP servers with state marks and call counts, sign-in and failures in warn', () => {
  const use: Use = {
    skills: [{ name: s('unslop'), count: 1 }, { name: s('spec'), count: 2 }],
    mcp: [{ server: s('slack'), count: 2 }, { server: s('loose'), count: 3 }],
    servers: [{ name: s('slack'), scope: s('user'), state: 'connected' }, { name: s('context7'), scope: s('user'), state: 'needs-auth' }, { name: s('figma'), scope: s('user'), state: 'pending' }],
  }
  const rows = useRows(use)
  expect(rows.map(r => r.key)).toEqual(['use-skills', 'use-skills-list', 'use-mcp', 'use-mcp-list'])
  expect(text(lineOf(rows, 'use-skills-list').left)).toBe('  spec ×2 · unslop ×1')
  expect(text(lineOf(rows, 'use-mcp').left)).toBe('MCP  1 connected')
  expect(lineOf(rows, 'use-mcp').right).toEqual([{ text: '1 needs sign-in', tone: 'warn' }])
  expect(text(lineOf(rows, 'use-mcp-list').left)).toBe('  ● slack 2  ! context7  ○ figma  · loose 3')
  expect(lineOf(rows, 'use-mcp-list').left.find(x => x.text === 'context7')?.tone).toBe('warn')
  const none = useRows({ skills: [], mcp: [], servers: null })
  expect(none.length).toBe(4)
  expect(text(lineOf(none, 'use-mcp').right)).toBe(DASH)
  expect(text(lineOf(none, 'use-skills-list').left)).toBe(`  ${DASH}`)
})

// ---------------------------------------------------------------- LOG

const logLine = (i: number, agentId: string | null = null): LogLine => ({ at: 0, who: s(agentId ? 'explore' : 'main'), text: s(`line ${i}`), agentId, kind: 'info' })

test('LOG draws a header and exactly n rows, newest last, and only the viewed agent while one is viewed', () => {
  const lines = Array.from({ length: 9 }, (_, i) => logLine(i, i % 3 === 0 ? 'a1' : null))
  const rows = logRowsOf(lines, LOG_ROWS, true, null)
  expect(rows.length).toBe(LOG_ROWS + 1)
  expect(text(lineOf(rows, 'log-head').left)).toBe(`LOG  newest last · ${LOG_ROWS} of 9`)
  expect(text(lineOf(rows, `log-${LOG_ROWS - 1}`).left)).toContain('line 8')
  const viewed = logRowsOf(lines, LOG_ROWS, true, 'a1')
  expect(viewed.length).toBe(LOG_ROWS + 1)
  expect(viewed.filter(r => r.key.startsWith('log-') && r.key !== 'log-head' && !r.key.startsWith('log-pad')).length).toBe(3)
  expect(text(lineOf(logRowsOf([], 4, false, null), 'log-pad-0').left)).toBe('  nothing yet')
})

// ---------------------------------------------------------------- tabs (V4)

const SHOWN = ['todo', 'gate', 'agents', 'use', 'log'] as const

test('V4: with no pick the first shown section; GATE or WORKERS open by themselves only when their trigger is newer than the last tab press', () => {
  const tab = (over: Partial<Parameters<typeof pickTab>[0]>) => pickTab({ shown: SHOWN, tab: null, tabAt: null, gateAt: null, workersAt: null, ...over })
  expect(tab({})).toBe('todo')
  expect(tab({ gateAt: 5 })).toBe('gate')
  expect(tab({ workersAt: 5 })).toBe('agents')
  expect(tab({ gateAt: 5, workersAt: 9 })).toBe('gate')
  expect(tab({ tab: 'log', tabAt: 10, gateAt: 5, workersAt: 9 })).toBe('log')
  expect(tab({ tab: 'log', tabAt: 10, gateAt: 11, workersAt: 9 })).toBe('gate')
  expect(tab({ tab: 'log', tabAt: 10, gateAt: 5, workersAt: 12 })).toBe('agents')
  expect(tab({ tab: 'use', tabAt: 10 })).toBe('use')
  // A pick of a hidden section, or a malformed one, is no pick; a bad press time loses to any trigger.
  expect(pickTab({ shown: ['todo', 'log'], tab: 'gate', tabAt: 10, gateAt: null, workersAt: null })).toBe('todo')
  expect(tab({ tab: 'nope', tabAt: 10 })).toBe('todo')
  expect(tab({ tab: 'log', tabAt: 'x', gateAt: 1 })).toBe('gate')
  expect(pickTab({ shown: ['todo'], tab: null, tabAt: null, gateAt: 5, workersAt: 5 })).toBe('todo')
  expect(pickTab({ shown: [], tab: null, tabAt: null, gateAt: null, workersAt: null })).toBe(null)
})

test('V4: the triggers are the newest pending ask or approvable refusal, and the newest live worker of any kind', () => {
  const ask: Check = { id: 'k', bucket: 'file', detail: s('Read'), agentId: null, at: 40, verdict: 'ask', approvable: false }
  const a = refused('r', 'Bash → git')
  expect(gateTrigger({ ...DEFAULT_GATE, recent: [ask] }, [row({ ...a, at: 70 }, 'approvable')], true)).toBe(70)
  expect(gateTrigger({ ...DEFAULT_GATE, recent: [ask] }, [row({ ...a, at: 70 }, 'approvable')], false)).toBe(40)
  expect(gateTrigger(DEFAULT_GATE, [row(a, 'approved')], true)).toBe(null)
  const card = (status: string, spawnedAt: number) => ({ status, spawnedAt }) as never
  expect(workersTrigger([card('running', 5), card('done', 50)], [{ status: 'running', startedAt: 7 }], [{ startedAt: 9, endedAt: null }, { startedAt: 99, endedAt: 100 }])).toBe(9)
  expect(workersTrigger([card('done', 5)], [], [])).toBe(null)
})

test('V4: one row of tabs with counts, the drawn one bold in the accent, short labels in narrow, hotkeys apart from every other Button', () => {
  const r = tabRow(SHOWN, 'gate', { todo: 3, gate: 2, agents: 0 }, false) as Extract<Row, { kind: 'line' }>
  expect(r.left.filter(x => x.press).map(x => [x.press, x.text, x.tone, Boolean(x.bold)])).toEqual([
    ['tab-todo', 'TODO 3', 'dim', false], ['tab-gate', 'GATE 2', 'accent', true], ['tab-agents', 'WORKERS', 'dim', false], ['tab-use', 'USE', 'dim', false], ['tab-log', 'LOG', 'dim', false],
  ])
  expect(text((tabRow(SHOWN, null, {}, true) as Extract<Row, { kind: 'line' }>).left)).toBe('TODO GATE WORK USE LOG')
  const keys = Object.values(TAB_HOTKEY)
  expect(new Set(keys).size).toBe(5)
  for (const used of ['a', 'r', 'x', 'f', 's', 'o', 'd', 'h', 'm']) expect(keys.includes(used), used).toBe(false)
})

test('I.sections: the panels option orders and hides sections and ignores retired names', () => {
  expect(parseConfig({}).panels).toEqual(['todo', 'gate', 'agents', 'use', 'log'])
  expect(parseConfig({ panels: 'log, main ,todo,loops,receipt,architect,use' }).panels).toEqual(['log', 'todo', 'use'])
  expect(parseConfig({ panels: 'main,loops' }).panels).toEqual(['todo', 'gate', 'agents', 'use', 'log'])
})

// ---------------------------------------------------------------- the pane

const engine = (on: On, clock?: { now: number }) => {
  const values = stateStoreWithoutRedraw(on)
  if (clock) on('clock.now', () => ({ value: clock.now }))
  else mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('agent.list', () => ({ value: [] }) as never)
  return values
}
const pane = (bodyColumns: number, bodyRows = 70) => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})
const sectionKeys = async (ui: { drawn: () => Promise<unknown> }) => {
  const root = (await ui.drawn()) as { children?: { props?: { key?: string } }[] }
  return (root.children ?? []).map(c => c?.props?.key).filter((k): k is string => typeof k === 'string' && (k.startsWith('section-') || k === 'tabs'))
}

test('V4: tall draws every shown section open in the panels order exactly while they fit, and one row fewer turns to tabs', async ($, on) => {
  engine(on)
  // A fresh session: the top block (21) + TODO (2) + GATE (2) + USE (4) + LOG (LOG_ROWS + 1) + one blank row between sections (3).
  const fit = 21 + 2 + 2 + 4 + (LOG_ROWS + 1) + 3
  let ui = await $.ui.mount(pane(66, fit))
  expect(await sectionKeys(ui)).toEqual(['section-todo', 'section-gate', 'section-use', 'section-log'])
  expect(await ui.find({ key: 'tab-todo' })).toBeUndefined()
  await ui.unmount()
  ui = await $.ui.mount(pane(66, fit - 1))
  expect(await sectionKeys(ui)).toEqual(['tabs', 'section-todo'])
  await ui.unmount()
  ui = await $.ui.mount(pane(44, 70))
  expect(await sectionKeys(ui)).toEqual(['tabs', 'section-todo'])
  expect(await ui.find({ key: 'tab-agents', text: 'WORK' })).toBeDefined()
  await ui.unmount()
})

test('V4: under tabs the pane never draws past its body: the stats, the tab row and the section fit at every low bound, a busy deck included', async ($, on) => {
  engine(on)
  on('tool.check', () => ({ decision: 'ask' }))
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }) as never)
  on('tool.call', () => ({ result: 'Error', text: "The user doesn't want to proceed with this tool use.", isError: true }) as never)
  let k = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `fw${++k}` }) as never)
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  for (let i = 0; i < 12; i++) await $.command.run({ command: 'flightdeck', args: `todo item number ${i}` } as never)
  for (let i = 0; i < 4; i++) await $.tool.call({ tool: 'Bash', command: `git push origin feature-${i} --force-with-lease --verbose`, tool_use_id: `r${i}` } as never)
  await $.turn.start({ text: 'go', turnId: 'B1' })
  // Workers too: a nested chain past the cap and a loop that matches no worker (V11, V24).
  for (let i = 1; i <= 10; i++) {
    const spawn = { prompt: 'go', description: `worker ${i}`, subagentType: 'Explore', tool_use_id: `fs${i}`, provider: { plugin: 'engine', tier: 'core' as const }, parentModel: 'claude-opus-5-5', background: true, fork: false }
    await $.agent.spawn((i > 1 ? { ...spawn, parentAgentId: `fw${i - 1}` } : spawn) as never)
  }
  for await (const _ of $.turn.step({ turnId: 'B1', index: 0, messageCount: 1, agentId: 'loose-loop', model: 'claude-sonnet-5-5' })) void _
  const height = (n: unknown): number => {
    // Rows a drawn tree takes: a column Box sums its children, a row Box takes its tallest, text one row.
    if (!n || typeof n !== 'object') return 0
    const el = n as { type?: string; props?: { flexDirection?: string }; children?: unknown[] }
    if (el.type === 'Text' || el.type === 'Button') return 1
    const kids = (el.children ?? []).map(height)
    return el.props?.flexDirection === 'column' ? kids.reduce((a, b) => a + b, 0) : Math.max(0, ...kids)
  }
  for (const [cols, rows] of [[52, 16], [66, 18], [66, 25], [44, 16], [44, 20]] as const) {
    for (const tab of ['tab-todo', 'tab-gate', 'tab-log', 'tab-use', 'tab-agents']) {
      const ui = await $.ui.mount(pane(cols, rows))
      await ui.press({ key: tab })
      await ui.redraw()
      expect(height(await ui.drawn()), `${cols}x${rows} ${tab}`).toBeLessThanOrEqual(rows)
      await ui.unmount()
    }
  }
})

test('V4, V16: a tab press is a view-state write the next draw follows; drawing writes nothing; a newer pending ask opens GATE by itself', async ($, on) => {
  const clock = { now: 1_000 }
  const values = engine(on, clock)
  on('tool.check', () => ({ decision: 'ask' }))
  const ui = await $.ui.mount(pane(44))
  const before = JSON.stringify(flightdeck(values))
  await ui.redraw()
  await ui.redraw()
  expect(JSON.stringify(flightdeck(values))).toBe(before)
  await ui.press({ key: 'tab-log' })
  const v = flightdeck(values).view as { tab: string; tabAt: number }
  expect(v.tab).toBe('log')
  expect(typeof v.tabAt).toBe('number')
  await ui.redraw()
  expect(await sectionKeys(ui)).toEqual(['tabs', 'section-log'])
  clock.now = 2_000
  await $.tool.check({ tool: 'Read', input: { file_path: '/a' }, tool_use_id: 'k1' })
  await ui.redraw()
  expect((flightdeck(values).gate as Gate).recent.at(-1)?.at).toBe(2_000)
  expect(await sectionKeys(ui)).toEqual(['tabs', 'section-gate'])
  expect(await ui.find({ key: 'gate-review' })).toBeUndefined()
  clock.now = 3_000
  await ui.press({ key: 'tab-use' })
  await ui.redraw()
  expect(await sectionKeys(ui)).toEqual(['tabs', 'section-use'])
  expect(await ui.find({ key: 'gate-review' })).toBeDefined()
  await ui.unmount()
})

test('V15: the tick Button closes and reopens a todo; add starts /flightdeck todo in an empty prompt and never replaces a draft', async ($, on) => {
  const values = engine(on)
  let draft = ''
  const fills: string[] = []
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }) as never)
  on('prompt.fill', (_$, e) => {
    fills.push(e.text)
    return { isFilled: true } as never
  })
  await $.command.run({ command: 'flightdeck', args: 'todo ship the pane' } as never)
  const ui = await $.ui.mount(pane(66))
  await ui.press({ key: 'todo-t1' })
  expect((flightdeck(values).todos as Todo[])[0]?.isDone).toBe(true)
  await ui.redraw()
  expect(await ui.find({ key: 'todo-t1', text: /^✓ ship the pane$/ })).toBeDefined()
  await ui.press({ key: 'todo-t1' })
  expect((flightdeck(values).todos as Todo[])[0]?.isDone).toBe(false)
  await ui.press({ key: 'todo-add' })
  expect(fills).toEqual(['/flightdeck todo '])
  draft = 'half a thought'
  await ui.press({ key: 'todo-add' })
  expect(fills).toEqual(['/flightdeck todo '])
  await ui.redraw()
  expect(await ui.find({ text: /the prompt holds a draft/ })).toBeDefined()
  await ui.unmount()
})

test('V15: the todo list rides at the end of the system prompt as one session section, each text quoted as data', async ($, on) => {
  engine(on)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }) as never)
  await $.command.run({ command: 'flightdeck', args: 'todo rotate keys password=hunter2' } as never)
  const { sections } = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
  expect(sections.map(x => x.id)).toEqual(['intro', 'flightdeck:todos'])
  const mine = sections.find(x => x.id === 'flightdeck:todos')!
  expect(mine.scope).toBe('session')
  expect(mine.text).toContain('t1 [ ] "rotate keys password=[masked]"')
  expect(mine.text.includes('hunter2')).toBe(false)
})

test('I.sections: a section left out of panels is drawn neither open nor as a tab', { options: { panels: 'log,todo,receipt' } }, async ($, on) => {
  engine(on)
  let ui = await $.ui.mount(pane(66))
  expect(await sectionKeys(ui)).toEqual(['section-log', 'section-todo'])
  await ui.unmount()
  ui = await $.ui.mount(pane(44))
  expect(await ui.find({ key: 'tab-gate' })).toBeUndefined()
  expect(await ui.find({ key: 'tab-log' })).toBeDefined()
  await ui.unmount()
})
