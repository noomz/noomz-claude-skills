import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_GATE, textFields } from '../hooks/core'
import { MAX_PER_CALL, MAX_TODOS, TODO_TEXT_CAP, applyTodo, describeTodos, lastTodoId, normalizeTodos, parseTodo, tickTodo } from '../hooks/todos'
import type { SafeText } from '../hooks/hygiene'
import type { Todo } from '../types'
import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

const s = (t: string) => t as SafeText
const ESC = String.fromCodePoint(0x1b)
const todo = (id: string, text: string, isDone = false, isActive?: boolean): Todo => ({ id, text: s(text), isDone, ...(isActive ? { isActive } : {}) })

// ---------------------------------------------------------------- the boundary

test('the tool input takes add, start, done and remove, each of its own type', () => {
  expect(parseTodo({})).toEqual({ ok: true, change: {}, masked: 0 })
  expect(parseTodo({ add: ['write tests'], start: 't1', done: ['t2'], remove: ['t3'] })).toEqual({ ok: true, change: { add: ['write tests'], start: 't1', done: ['t2'], remove: ['t3'] }, masked: 0 })
})

test('an unknown key is refused, named masked and in ASCII; prototype keys too', () => {
  expect(parseTodo({ add: ['x'], decide: [] })).toEqual({ ok: false, error: 'The input has an unknown key "decide".' })
  const secret = parseTodo({ 'password=hunter2': 1 })
  expect(secret.ok).toBe(false)
  expect(JSON.stringify(secret)).not.toContain('hunter2')
  const esc = parseTodo({ [ESC + '[31m']: 1 })
  expect(esc.ok === false && /^[ -~]*$/.test(esc.error)).toBe(true)
  expect(parseTodo(JSON.parse('{"__proto__": {"add": ["x"]}}')).ok).toBe(false)
  expect(parseTodo({ constructor: 1 }).ok).toBe(false)
})

test('wrong types, bad ids, empty text and oversize lists are refused whole', () => {
  for (const raw of [null, 'add', [1], { add: 'one' }, { add: [1] }, { add: ['   '] }, { start: 1 }, { start: 'x1' }, { start: 't12345' }, { done: ['t1', 'nope'] }, { remove: 't1' }, { add: Array.from({ length: MAX_PER_CALL + 1 }, () => 'x') }]) {
    expect(parseTodo(raw).ok, JSON.stringify(raw)).toBe(false)
  }
})

test('todo text is masked and capped, and the masks are counted', () => {
  const p = parseTodo({ add: ['rotate password=hunter2 now', 'y'.repeat(500)] })
  expect(p.ok).toBe(true)
  if (!p.ok) return
  expect(p.change.add?.[0]).toBe('rotate password=[masked] now')
  expect([p.change.add?.[1]?.length, p.masked]).toEqual([TODO_TEXT_CAP, 1])
})

// ---------------------------------------------------------------- changes

test('adds take the next id, done ends the active todo, and remove drops it', () => {
  let r = applyTodo([], { add: [s('a'), s('b'), s('c')], start: 't2' })
  expect(r).toEqual({ ok: true, todos: [{ ...todo('t1', 'a'), isActive: false }, todo('t2', 'b', false, true), { ...todo('t3', 'c'), isActive: false }] })
  if (!r.ok) return
  r = applyTodo(r.todos, { done: ['t2'], remove: ['t3'], add: [s('d')] })
  expect(r.ok && r.todos.map(t => [t.id, t.isDone, t.isActive ?? false])).toEqual([['t1', false, false], ['t2', true, false], ['t4', false, false]])
})

test('at most one todo is active, and starting a done one leaves none active', () => {
  const r = applyTodo([todo('t1', 'a', false, true), todo('t2', 'b')], { start: 't2' })
  expect(r.ok && r.todos.filter(t => t.isActive).map(t => t.id)).toEqual(['t2'])
  const d = applyTodo([todo('t1', 'a', true)], { start: 't1' })
  expect(d.ok && d.todos.some(t => t.isActive)).toBe(false)
})

test('an id not on the list, or started while removed, refuses the whole change', () => {
  const list = [todo('t1', 'a')]
  expect(applyTodo(list, { add: [s('b')], done: ['t9'] })).toEqual({ ok: false, error: 't9 is not on the list. Call todo with no keys to read it.' })
  expect(applyTodo(list, { remove: ['t1'], start: 't1' }).ok).toBe(false)
})

test('the list holds at most the cap', () => {
  const full = Array.from({ length: MAX_TODOS }, (_, i) => todo(`t${i + 1}`, 'x'))
  expect(applyTodo(full, { add: [s('one more')] }).ok).toBe(false)
  expect(applyTodo(full, { remove: ['t1'], add: [s('one more')] }).ok).toBe(true)
})

test('V15: adds go on from the last id given out, and past t9999 they are refused rather than wrapped', () => {
  const ids = (r: ReturnType<typeof applyTodo>) => (r.ok ? r.todos.map(t => t.id) : r.error)
  expect(ids(applyTodo([], { add: [s('a'), s('b')] }, 7))).toEqual(['t8', 't9'])
  expect(ids(applyTodo([], { add: [s('a')] }, 9_998))).toEqual(['t9999'])
  expect(ids(applyTodo([], { add: [s('a'), s('b')] }, 9_998))).toContain('/flightdeck reset')
  expect(ids(applyTodo([todo('t9999', 'x')], { add: [s('a')] }))).toContain('/flightdeck reset')
  expect(ids(applyTodo([todo('t9999', 'x')], { done: ['t9999'] }, 9_999)), 'the list still changes').toEqual(['t9999'])
})

test('V15, V17: a stored counter is a whole number from 0 to 9999, never below the list', () => {
  for (const odd of [undefined, null, 'password=hunter2', -1, 1.5, Number.NaN, {}]) expect(lastTodoId(odd, []), String(odd)).toBe(0)
  expect([lastTodoId(1e9, []), lastTodoId(3, [todo('t5', 'x')]), lastTodoId(8, [todo('t5', 'x')])]).toEqual([9_999, 5, 8])
})

test('a tick closes an open todo and its active mark, and opens a done one', () => {
  expect(tickTodo([todo('t1', 'a', false, true)], 't1')).toEqual([{ ...todo('t1', 'a', true), isActive: false }])
  expect(tickTodo([todo('t1', 'a', true)], 't1')).toEqual([todo('t1', 'a')])
  expect(tickTodo([todo('t1', 'a')], 't9')).toEqual([todo('t1', 'a')])
})

test('a stored list keeps only well-formed todos, unique ids, one active, and the cap', () => {
  const kept = [todo('t1', 'a', false, true), todo('t1', 'dup'), { id: 'x', text: 'bad', isDone: false }, { id: 't2', text: '', isDone: false }, todo('t3', 'b', false, true), { ...todo('t4', 'c', true), isActive: true }, 'junk', todo('t5', 'z'.repeat(400))]
  const n = normalizeTodos(kept)
  expect(n.map(t => [t.id, t.isDone, t.isActive ?? false])).toEqual([['t1', false, true], ['t3', false, false], ['t4', true, false], ['t5', false, false]])
  expect(n[3]?.text.length).toBe(TODO_TEXT_CAP)
  expect([normalizeTodos(undefined), normalizeTodos({})]).toEqual([[], []])
})

test('the tool answers the list with each text quoted as a label', () => {
  expect(describeTodos([])).toBe('The todo list is empty.')
  expect(describeTodos([todo('t1', 'say "hi"', false, true), todo('t2', 'b', true)]).split('\n').slice(1)).toEqual([`t1 [>] ${JSON.stringify('say "hi"')}`, 't2 [x] "b"'])
})

test('the audit lists each todo text by path and length', () => {
  const view = { expanded: null, viewDeny: null, gateOpen: null, layout: null, armed: null }
  expect(textFields({ todos: [todo('t1', 'abc')], log: [], agents: [], gate: DEFAULT_GATE, view })).toEqual([{ path: 'todos.0.text', length: 3 }])
})

// ---------------------------------------------------------------- the tool and the command in a session

const TOOL = 'mcp__flightdeck__todo'
const session = async ($: Engine, on: On) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  return values
}
const stored = (values: Map<string, { value: unknown }>) => (flightdeck(values).todos ?? []) as Todo[]
const call = ($: Engine, input: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  $.tool.call({ tool: TOOL, tool_use_id: 'u1', ...input, ...extra } as never) as Promise<{ result?: unknown; deny?: string }>

test('the model changes the list through the tool and reads it back with ids', async ($, on) => {
  const values = await session($, on)
  const added = await call($, { add: ['write the parser', 'test it'], start: 't1' })
  expect(String(added.result)).toContain('t1 [>] "write the parser"')
  expect(stored(values).map(t => t.id)).toEqual(['t1', 't2'])
  const read = await call($, {})
  expect(String(read.result)).toContain('t2 [ ] "test it"')
  await call($, { done: ['t1'], start: 't2' })
  expect(stored(values).map(t => [t.id, t.isDone, t.isActive ?? false])).toEqual([['t1', true, false], ['t2', false, true]])
})

test('a refused tool input changes nothing and keeps no text', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['keep'] })
  for (const input of [{ add: ['x'], secret: 'password=hunter2' }, { done: ['t9'] }, { add: 'one' }]) {
    const r = await call($, input)
    expect(typeof r.deny, JSON.stringify(input)).toBe('string')
  }
  expect(stored(values).map(t => t.text)).toEqual(['keep'])
  expect(JSON.stringify(flightdeck(values))).not.toContain('hunter2')
})

test('a subagent cannot change the list', async ($, on) => {
  const values = await session($, on)
  const r = await call($, { add: ['x'] }, { agentId: 'ag1' })
  expect(r.deny).toBe('Only the main conversation changes the todo list.')
  expect(stored(values)).toEqual([])
})

test('a todo call is neither counted as MCP use nor logged as a gate call', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['x'] })
  const fd = flightdeck(values) as { use?: { mcp: unknown[] }; gate?: { recent: unknown[] } }
  expect(fd.use?.mcp ?? []).toEqual([])
  expect(fd.gate?.recent ?? []).toEqual([])
})

test('the person adds a todo with /flightdeck todo, masked, and reads the list with no text', { options: { todoEdits: true } }, async ($, on) => {
  const values = await session($, on)
  const a = (await $.command.run({ command: 'flightdeck', args: 'todo  rotate password=hunter2 keys' } as never)) as { text: string }
  expect(a.text).toBe('Todo added: t1.')
  expect(stored(values).map(t => t.text)).toEqual(['rotate password=[masked] keys'])
  const l = (await $.command.run({ command: 'flightdeck', args: 'todo' } as never)) as { text: string }
  expect(l.text).toContain('t1 [ ] "rotate password=[masked] keys"')
})

test('V15: with todoEdits off by default, /flightdeck todo <text> changes nothing and says how to turn edits on; the bare command still lists', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['ship it'] })
  const a = (await $.command.run({ command: 'flightdeck', args: 'todo rotate keys' } as never)) as { text: string }
  expect(a.text).toBe('Todo edits are off: the model keeps the list. Turn on todoEdits in /plugin to add your own.')
  expect(stored(values).map(t => t.text)).toEqual(['ship it'])
  const l = (await $.command.run({ command: 'flightdeck', args: 'todo' } as never)) as { text: string }
  expect(l.text).toContain('t1 [ ] "ship it"')
})

test('V15, V32: the todo tool describes itself with the list quoted as data, in front and breaking the cache; every change and reset asks again; prompt.compose gets nothing', async ($, on) => {
  const asked: unknown[] = []
  on('ui.invalidate', (_$, e) => {
    asked.push(e)
    return { value: undefined } as never
  })
  on('tool.describe', (_$, e) => ({ description: e.description, ...(e.isDeferred ? { isDeferred: true as const } : {}) }) as never)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }) as never)
  await session($, on)
  const describe = (tool: string) =>
    $.tool.describe({ tool, description: 'engine text', isDeferred: true, provider: { plugin: 'flightdeck', tier: 'user' } } as never) as Promise<{ description: string; isDeferred?: boolean; breakPromptCache?: boolean }>
  const asks = () => asked.filter(e => JSON.stringify(e).includes('tool.describe')).length
  expect((await describe(TOOL)).description).toContain('The todo list is empty.')
  let n = asks()
  await call($, { add: ['rotate keys password=hunter2'] })
  expect(asks()).toBe(n + 1)
  const d = await describe(TOOL)
  expect(d.description).toContain("Keep the session's todo list on Flightdeck")
  expect(d.description).toContain('t1 [ ] "rotate keys password=[masked]"')
  expect(d.description.includes('hunter2')).toBe(false)
  expect(d.description.includes('The person can add and tick todos too.')).toBe(false)
  expect([d.isDeferred, d.breakPromptCache]).toEqual([false, true])
  n = asks()
  await call($, { add: ['x'], remove: ['nope'] })
  expect(asks()).toBe(n)
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  expect(asks()).toBe(n + 1)
  expect((await describe('Bash')).description).toBe('engine text')
  const { sections } = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
  expect(sections.map(x => x.id)).toEqual(['intro'])
})

test('V15: with todoEdits on, the description tells the model the person edits the list too', { options: { todoEdits: true } }, async ($, on) => {
  on('tool.describe', (_$, e) => ({ description: e.description, ...(e.isDeferred ? { isDeferred: true as const } : {}) }) as never)
  await session($, on)
  const d = (await $.tool.describe({ tool: TOOL, description: 'engine text', provider: { plugin: 'flightdeck', tier: 'user' } } as never)) as { description: string }
  expect(d.description).toContain('The person can add and tick todos too.')
})

test('session start registers the tool todo with its schema, and a host that refuses it still starts', async ($, on) => {
  const registered: { name: string; inputSchema: unknown }[] = []
  on('tool.register', (_$, e) => {
    registered.push(e as never)
    return { value: undefined } as never
  })
  const values = await session($, on)
  expect(registered.map(r => r.name)).toEqual(['todo'])
  expect((registered[0]?.inputSchema as { additionalProperties: boolean }).additionalProperties).toBe(false)
  expect((flightdeck(values).meta as { schemaVersion: number }).schemaVersion).toBe(8)
})

test('reset clears the todos', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['x'] })
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  expect(stored(values)).toEqual([])
})

test('V15, V17: a stored todo is masked again before the pane or the model reads it', async ($, on) => {
  on('tool.describe', (_$, e) => ({ description: e.description }) as never)
  const values = await session($, on)
  values.set('flightdeck/todos/', { value: [{ id: 't1', text: 'rotate password=hunter2', isDone: false }], version: 99 })
  const d = (await $.tool.describe({ tool: TOOL, description: 'engine text', provider: { plugin: 'flightdeck', tier: 'user' } } as never)) as { description: string }
  expect(d.description).toContain('t1 [ ] "rotate password=[masked]"')
  expect(d.description.includes('hunter2')).toBe(false)
  expect(String((await call($, {})).result).includes('hunter2')).toBe(false)
})

test('V15: a refused change uses up no ids', async ($, on) => {
  const values = await session($, on)
  expect(typeof (await call($, { add: ['a'], start: 't1', done: ['t9'] })).deny).toBe('string')
  await call($, { add: ['a'], start: 't1' })
  expect(stored(values).map(t => [t.id, t.isActive])).toEqual([['t1', true]])
})

test('V15: two adds at once get ids of their own, and a removal beside them frees none', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['a'] })
  await Promise.all([call($, { add: ['b', 'c'] }), call($, { remove: ['t1'] }), call($, { add: ['d'] })])
  expect(stored(values).map(t => t.id).sort()).toEqual(['t2', 't3', 't4'])
  await call($, { remove: ['t4'] })
  await call($, { add: ['e'] })
  expect(stored(values).map(t => t.id).sort()).toEqual(['t2', 't3', 't5'])
})

test('V15, V17: a list kept before the counter still never gives a removed id again', async ($, on) => {
  const values = await session($, on)
  values.set('flightdeck/todos/', { value: [todo('t1', 'a'), todo('t5', 'b')], version: 99 })
  values.delete('flightdeck/todoLast/')
  await call($, { remove: ['t5'] })
  await call($, { add: ['c'] })
  expect(stored(values).map(t => t.id)).toEqual(['t1', 't6'])
})

test('V15, V17: a start on schema 7 takes the counter from the list it keeps', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  values.set('flightdeck/meta/', { value: { schemaVersion: 7 }, version: 1 })
  values.set('flightdeck/todos/', { value: [todo('t5', 'b')], version: 1 })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  expect([stored(values).map(t => t.id), flightdeck(values).todoLast]).toEqual([['t5'], 5])
})

test('V15: only a reset starts the ids over', async ($, on) => {
  const values = await session($, on)
  await call($, { add: ['a', 'b'] })
  await call($, { remove: ['t1', 't2'] })
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  expect(flightdeck(values).todoLast).toBe(0)
  await call($, { add: ['c'] })
  expect(stored(values).map(t => t.id)).toEqual(['t1'])
})

test('V15, V17: text stored in the counter reaches neither the tool answer nor its description', async ($, on) => {
  on('tool.describe', (_$, e) => ({ description: e.description }) as never)
  const values = await session($, on)
  values.set('flightdeck/todoLast/', { value: 'password=hunter2', version: 99 })
  const answer = String((await call($, { add: ['a'] })).result)
  const d = (await $.tool.describe({ tool: TOOL, description: 'engine text', provider: { plugin: 'flightdeck', tier: 'user' } } as never)) as { description: string }
  expect(answer).toContain('t1 [ ] "a"')
  expect((answer + d.description).includes('hunter2')).toBe(false)
  expect(flightdeck(values).todoLast).toBe(1)
})
