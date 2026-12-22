import { expect, mock, test } from 'claude-code/testing'

import { CAP, countUse, listOf, normalizeCard, normalizeGate, normalizeLog, normalizeMain, normalizeUse, normalizeView } from '../hooks/core'
import { externalId, normalizeExternal } from '../hooks/external'
import { retryText } from '../hooks/grants'
import { scrub } from '../hooks/hygiene'
import { storedText } from '../hooks/stored'
import { normalizeTodos } from '../hooks/todos'
import { leaves, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

// V17, B19: state is not trusted. Another tool or an older build may have written it, so each value here is put
// straight into the store after session.start, past every write path that masks.

const ESC = String.fromCodePoint(0x1b)
const RLO = String.fromCodePoint(0x202e)
const TOKEN = `ghp_${'A'.repeat(36)}`
const SECRETS = ['hunter2', 'ghp_']
const HIDDEN: readonly [from: number, to: number][] = [[0x1b, 0x1b], [0x9b, 0x9b], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]]
const isHidden = (c: string) => HIDDEN.some(([from, to]) => (c.codePointAt(0) ?? 0) >= from && (c.codePointAt(0) ?? 0) <= to)
/** Text no write path would keep: a secret inside every cap, an ESC, a bidi character, and longer than any cap. */
const raw = (word: string) => `${word} token=hunter2 ${ESC}[31m${RLO}${TOKEN} ${'v'.repeat(400)}`

const card = (o: Record<string, unknown>) => ({ id: 'ag1', type: 'Explore', model: 'claude-sonnet-5-5', description: 'read files', status: 'running', spawnedAt: 1_000, endedAt: null, parentId: null, durationMs: null, ctx: 0, out: 0, steps: 1, lastStop: null, tools: [], toolCount: 0, ...o })
const externalCard = (id: string, taskId: string | null) => ({ kind: 'external', id, taskId, provider: 'codex', status: 'running', sequence: 1, startedAt: 1_000, endedAt: null })
const tally = { rule: 0, granted: 0, ask: 0, cleared: 0, deny: 1 }
const denied = (o: Record<string, unknown>) => ({ id: 'k1', bucket: 'shell', detail: raw('Bash'), agentId: null, at: 1_000, verdict: 'deny', ...o })

type Seeded = { key: string; read: (stored: unknown) => unknown; value: unknown; caps: Record<string, number>; dropped?: string[] }
/** Each state key that holds text: what is seeded, the audit path of every text field in it with its cap, and paths a bad id drops. */
const SEEDS: Record<string, Seeded> = {
  todos: { key: 'todos', read: normalizeTodos, value: [{ id: 't1', text: raw('ship'), isDone: false }], caps: { '0.text': 200 } },
  log: { key: 'log', read: normalizeLog, value: [{ at: 1_000, who: raw('me'), text: raw('ran'), agentId: null, kind: 'info' }], caps: { '0.who': 40, '0.text': 160 } },
  version: { key: 'main', read: normalizeMain, value: { model: 'claude-opus-5-5', version: raw('2.1') }, caps: { version: 40 } },
  use: {
    key: 'use',
    read: normalizeUse,
    value: { skills: [{ name: raw('tdd'), count: 1 }], mcp: [{ server: raw('gh'), count: 1 }], servers: [{ name: raw('docs'), scope: raw('u'), state: 'connected' }] },
    caps: { 'skills.0.name': 40, 'mcp.0.server': 40, 'servers.0.name': 40, 'servers.0.scope': 16 },
  },
  cards: { key: 'agents', read: x => listOf<unknown>(x).map(normalizeCard), value: [card({ type: raw('Plan'), description: raw('deploy'), tools: [{ text: raw('Read'), isError: false }] })], caps: { '0.type': 40, '0.description': 80, '0.tools.0.text': 64 } },
  gate: {
    key: 'gate',
    read: normalizeGate,
    value: {
      recent: [denied({ by: 'rule', cause: raw('Bash') }), denied({ id: 'k2', by: 'refused', refuser: 'person', approvable: true, epoch: 'e1', retriedAt: null })],
      totals: { file: tally, shell: tally, other: tally },
      grants: [{ denialId: 'k3', bucket: 'shell', detail: raw('Bash'), at: 1_000, uses: 0, epoch: 'e1' }],
    },
    caps: { 'recent.0.detail': 64, 'recent.0.cause': 40, 'recent.1.detail': 64, 'grants.0.detail': 64 },
  },
  view: { key: 'view', read: normalizeView, value: { expanded: 'ag1', viewDeny: raw('gone'), gateOpen: 'denied', layout: 'open', armed: null }, caps: { viewDeny: 64 } },
  external: {
    key: 'external',
    read: normalizeExternal,
    value: {
      cards: [externalCard(TOKEN, null), externalCard('call1', TOKEN), externalCard('call2', 'task2')],
      notices: [{ id: TOKEN, taskId: 'task1', status: 'completed', at: 1 }, { id: 'call2', taskId: 'task2', status: 'completed', at: 1 }],
    },
    caps: { 'cards.0.id': 5, 'cards.1.id': 5, 'cards.1.taskId': 5, 'notices.0.id': 5, 'notices.0.taskId': 5 },
    dropped: ['cards.0.taskId', 'cards.2.id', 'notices.1.id'],
  },
}

const TOOL = 'mcp__flightdeck__todo'
const pane = {
  plugin: 'flightdeck', component: 'Pane' as const, requestId: 'flightdeck', surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns: 160, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 90 }, view: {} },
}

const session = async ($: Engine, on: On) => {
  const values = stateStoreWithoutRedraw(on)
  const lines: string[] = []
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.log', (_$, e) => {
    lines.push(String(e.text))
    return { value: undefined }
  })
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('tool.describe', (_$, e) => ({ description: e.description }) as never)
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  return { values, lines }
}

const expectClean = (strings: [string, string][]) => {
  for (const [path, text] of strings) {
    for (const secret of SECRETS) expect(text.includes(secret), `${path} holds ${secret}`).toBe(false)
    expect([...text].some(isHidden), `${path} holds an ESC or bidi character`).toBe(false)
  }
}

for (const [name, seeded] of Object.entries(SEEDS)) {
  test(`V17: stored ${name} text is masked and capped again before the pane, the audit or the model reads it`, async ($, on) => {
    // Every field, drawn or not: the pane shows only some of them, and the audit only their lengths.
    expectClean(leaves(seeded.read(seeded.value)))

    const { values, lines } = await session($, on)
    if (name === 'view') values.set('flightdeck/agents/', { value: [card({})], version: 99 })
    values.set(`flightdeck/${seeded.key}/`, { value: seeded.value, version: 99 })

    await $.command.run({ command: 'flightdeck', args: 'audit' } as never)
    const line = lines.find(l => l.startsWith(`${seeded.key}: `)) ?? ''
    const lengths = new Map(line.slice(seeded.key.length + 2).split(', ').map(x => [x.split(' ')[0] ?? '', Number(x.split(' ')[1])]))
    for (const [path, cap] of Object.entries(seeded.caps)) {
      expect(lengths.has(path), `the audit lists ${path}: ${line}`).toBe(true)
      expect((lengths.get(path) ?? 0) <= cap, `${path} is ${lengths.get(path)} long, cap ${cap}`).toBe(true)
    }
    for (const path of seeded.dropped ?? []) expect(lengths.has(path), `the audit lists ${path}: ${line}`).toBe(false)

    const drawn: [string, string][] = []
    for (const layout of ['open', 'tabs', 'strip']) {
      if (name !== 'view') values.set('flightdeck/view/', { value: { expanded: null, viewDeny: null, gateOpen: 'denied', layout, armed: null, completedOpen: true }, version: 99 })
      const ui = await $.ui.mount(pane)
      leaves(await ui.drawn(), layout, drawn)
      await ui.unmount()
    }
    expect(drawn.length).toBeGreaterThan(0)
    expectClean(drawn)

    const described = (await $.tool.describe({ tool: TOOL, description: 'engine text', provider: { plugin: 'flightdeck', tier: 'user' } } as never)) as { description: string }
    expectClean([['tool.describe', described.description]])
  })
}

test('V17: a text read again is the text scrub() gives, at every cap and in any order of caps', () => {
  const texts = ['ran tests', raw('ran'), 'rotate password=hunter2 now', 'password=[masked]', `fix lint${ESC}[0m`, 'x'.repeat(300), 'git status', '']
  for (let pass = 0; pass < 3; pass++) {
    for (const cap of [...Object.values(CAP), 200].sort((a, b) => (pass % 2 ? a - b : b - a))) {
      for (const text of texts) expect(String(storedText(text, cap)), `${JSON.stringify(text.slice(0, 40))} at ${cap}`).toBe(String(scrub(text, cap).text))
    }
  }
  expect([storedText(undefined, 40), storedText(7, 40), storedText({ a: 1 }, 40)].map(String)).toEqual(['', '7', ''])
})

test('V17: the retry text of a stored refusal holds no secret', () => {
  const g = normalizeGate({ recent: [denied({ by: 'refused', refuser: 'person', approvable: true, epoch: 'e1', retriedAt: null }), null, 'junk'] })
  expect(g.recent.length).toBe(1)
  expectClean([['retry', retryText(g.recent[0]!.detail)]])
  expect(Object.hasOwn(g.recent[0]!, 'cause')).toBe(false)
})

test('V13, V17: a masked name counted again after a read stays one row', () => {
  const name = scrub(raw('gh'), CAP.name).text
  let use = normalizeUse({ mcp: countUse([], 'server', name) })
  use = normalizeUse({ ...use, mcp: countUse(use.mcp, 'server', name) })
  expect(use.mcp).toEqual([{ server: name, count: 2 }])
})

test('V17: a stored card with a type or tools of the wrong shape still reads', () => {
  const c = normalizeCard({ id: 'a', type: 3, tools: 'x' })
  expect([String(c.type), c.tools]).toEqual(['3', []])
  expect(normalizeCard({ id: 'a', tools: [null, { text: 'Read', isError: true }] }).tools.map(t => [String(t.text), t.isError])).toEqual([['Read', true]])
})

test('V15, V17: a stored todo with nothing left once masked is dropped, and its id stays free for the next', () => {
  expect(normalizeTodos([{ id: 't1', text: ESC, isDone: false, isActive: true }, { id: 't1', text: 'ship', isDone: false, isActive: true }]).map(t => [t.id, String(t.text), t.isActive])).toEqual([['t1', 'ship', true]])
})

test('V17: a stored external row keeps only ids the write path takes', () => {
  const x = normalizeExternal({ cards: [externalCard('call1', 'no id'), externalCard('no id', null), null], notices: 'x' })
  expect(x.cards.map(c => [String(c.id), c.taskId])).toEqual([['call1', null]])
  expect([x.notices, externalId(TOKEN), normalizeExternal(null)]).toEqual([[], null, { cards: [], notices: [] }])
})
