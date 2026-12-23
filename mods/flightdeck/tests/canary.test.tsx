import { expect, mock, test } from 'claude-code/testing'

import { CAP, subjectLine } from '../hooks/core'
import { identityOf, markOf } from '../hooks/grants'
import type { Subject } from '../hooks/grants'
import { flightdeck, leaves, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

const SURFACES = ['terminal', 'desktop'] as const
const LAYOUTS = ['auto', 'open', 'tabs', 'strip'] as const

const ESC = String.fromCodePoint(0x1b)
const RLO = String.fromCodePoint(0x202e)
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln'
const PROMPT = 'password=hunter2 aws_secret_access_key ABCDEFGHIJKLMNOPQRST'
const ANSWER = 'All set, the key is sk-ant-api03-AAAAAAAAAAAAAAAAAAAA and the ANSWERMARK'
const ADVICE = 'Use ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA, sk-abcdefghijklmnop and pk_live_abcdefghijklmnop then ADVICEMARK'
const COMMAND = 'curl -u admin:s3cr3t https://h.example/x?sig=abc'

const SECRETS = ['hunter2', 'ABCDEFGHIJKLMNOPQRST', 'eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'sk-ant-', 'ghp_', 's3cr3t', 'sig=abc', 'abcdefghijklmnop']
const SESSION_TEXT = ['aws_secret_access_key', 'All set', 'ANSWERMARK', 'admin:', 'h.example/x']
// The denied list draws what an approval would match: this masked line, from module memory, never state.
const SUBJECT_LINE = subjectLine('Bash', { command: COMMAND }, markOf(identityOf('Bash', { command: COMMAND }) as Subject)).text
const HIDDEN = /[\u001b\u009b\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

const CAPS: [path: RegExp, cap: number][] = [
  [/^agents\.\d+\.description$/, 80],
  [/^agents\.\d+\.type$/, 40],
  [/^agents\.\d+\.tools\.\d+\.text$/, 64],
  [/^external\.cards\.\d+\.id$/, 64],
  [/^external\.cards\.\d+\.taskId$/, 64],
  [/^external\.notices\.\d+\.id$/, 64],
  [/^external\.notices\.\d+\.taskId$/, 64],
  [/^gate\.recent\.\d+\.detail$/, 64],
  [/^gate\.recent\.\d+\.cause$/, 40],
  [/^gate\.grants\.\d+\.detail$/, 64],
  [/^view\.viewDeny$/, 64],
  [/^log\.\d+\.who$/, 40],
  [/^log\.\d+\.text$/, 160],
  [/^main\.version$/, 40],
  [/^use\.skills\.\d+\.name$/, 40],
  [/^use\.mcp\.\d+\.server$/, 40],
  [/^use\.servers\.\d+\.name$/, 40],
  [/^use\.servers\.\d+\.scope$/, 16],
  [/^todos\.\d+\.text$/, 200],
]

const spawnArgs = (n: number, subagentType: string, description: string, name?: string) => ({
  prompt: 'do the task',
  description,
  subagentType,
  ...(name === undefined ? {} : { name }),
  tool_use_id: `spawn${n}`,
  provider: { plugin: 'engine', tier: 'core' as const },
  parentModel: 'claude-opus-5-5',
  background: true,
  fork: false,
})

const RETRIES: string[] = []

const pane = (surface: (typeof SURFACES)[number], placement: 'dock' | 'inline' = 'dock') => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  surface,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns: 120, placement, scroll: { offset: 0, bodyRows: 70 }, view: {} },
})

async function seed($: Engine, on: On) {
  const values = stateStoreWithoutRedraw(on)
  RETRIES.length = 0
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.view', () => ({ value: { deny: `no agent holds password=hunter2 ${ESC}[31m` } }))
  const refusedAsks = new Set(['refusedMain', 'refusedAgent', 'refusedLast'])
  on('tool.check', (_$, e) => (e.tool_use_id === 'external1' || e.tool_use_id === 'skill1' ? { decision: 'allow' as const } : refusedAsks.has(e.tool_use_id ?? '') ? { decision: 'ask' as const } : ({ decision: 'deny' as const, reason: 'rule', rule: 'Bash(password=hunter2)' }) as never))
  on('tool.call', (_$, e) =>
    (e.tool_use_id === 'external1' ? { result: { backgroundTaskId: 'task1', stdout: PROMPT }, text: PROMPT } : e.tool_use_id === 'skill1' ? { result: PROMPT, text: PROMPT } : refusedAsks.has(e.tool_use_id) ? { result: `Error: ${COMMAND}`, text: `The user doesn't want to proceed with this tool use. ${COMMAND}`, isError: true } : { result: { stdout: '', stderr: 'boom', interrupted: false }, text: 'boom', isError: true }) as never,
  )
  on('agent.list', () => ({ value: [{ id: 'ag1', description: 'deploy', type: 'general-purpose', status: 'completed' }] }) as never)
  on('prompt.submit', (_$, e) => {
    if (e.origin.kind !== 'task-notification') RETRIES.push(e.text)
    return { text: e.text }
  })
  on('session.send', (_$, e) => {
    RETRIES.push(e.text)
    return { isDelivered: true }
  })
  let n = 0
  on('agent.spawn', (_$, e) => ({ model: 'claude-sonnet-5-5', agentId: e.subagentType === 'architect' ? 'arch1' : `ag${++n}` }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.version', () => ({ value: { version: `2.1.353 password=hunter2 ${ESC}[31m${RLO} ${'v'.repeat(80)}` } }))

  values.set('engine/servers/', { value: [{ name: `vault password=hunter2 ${ESC}[31m`, scope: `user${RLO}`, state: 'connected' }], version: 1 })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  await $.tool.call({ tool: 'Skill', skill: `deploy ${JWT} ${ESC}[31m`, args: PROMPT, tool_use_id: 'skill1' } as never)
  await $.tool.call({ tool: 'mcp__flightdeck__todo', add: [`ship ${JWT} ${ESC}[31m${RLO} ${'t'.repeat(300)}`], tool_use_id: 'todo1' } as never)
  await $.command.run({ command: 'flightdeck', args: `todo deploy password=hunter2 ${JWT} ${ESC}[31m` } as never)

  await $.turn.start({ text: PROMPT, turnId: 'T1' })
  await $.turn.start({ text: `<agent-message from="${JWT}">\nThe report follows:\n${PROMPT}\n</agent-message>`, turnId: 'T2' })
  await $.agent.spawn(spawnArgs(1, 'general-purpose', `deploy ${JWT} ${ESC}[31mred${RLO}evil`, 'N'.repeat(300)) as never)
  await $.tool.check({ tool: 'Bash', input: { command: COMMAND }, tool_use_id: 'k1' })
  await $.tool.call({ tool: 'Bash', command: COMMAND, agentId: 'ag1', tool_use_id: 'c1' } as never)
  await $.tool.call({ tool: 'Bash', command: `codex exec "${PROMPT}"`, tool_use_id: 'external1' } as never)
  await $.prompt.submit({ text: `<task-notification><task-id>task1</task-id><tool-use-id>external1</tool-use-id><status>completed</status><summary>${ANSWER}</summary></task-notification>`, origin: { kind: 'task-notification' }, wait: false })
  await $.tool.check({ tool: 'mcp__vault__password=hunter2', input: { query: 'x' }, tool_use_id: 'k2' } as never)
  await $.tool.call({ tool: 'mcp__vault__password=hunter2', query: 'x', agentId: 'ag1', tool_use_id: 'c3' } as never)
  await $.tool.check({ tool: 'WebFetch', input: { url: 'https://bob:s3cr3t@h.example/x?sig=abc', prompt: 'hunter2' }, tool_use_id: 'k3' })
  await $.tool.call({ tool: 'Grep', pattern: 'password=hunter2', path: '/repo/src', agentId: 'ag1', tool_use_id: 'c4' } as never)
  await $.turn.complete({ answer: ANSWER, durationMs: 1200, isAborted: false, turnId: 'T3', agentId: 'ag1', reason: 'answer' } as never)
  await $.agent.spawn(spawnArgs(2, 'architect', 'review the plan') as never)
  await $.tool.call({ tool: 'SubagentHandback', message: ADVICE, agentId: 'arch1', tool_use_id: 'c2' } as never)
  await $.turn.start({ text: `<agent-message from="arch1">\nThe report follows:\n${ADVICE} two\n</agent-message>`, turnId: 'T4' })
  await $.turn.complete({ answer: `${ADVICE} three`, durationMs: 900, isAborted: false, turnId: 'T5', agentId: 'arch1', reason: 'answer' } as never)
  await $.tool.check({ tool: 'Bash', input: { command: COMMAND }, tool_use_id: 'refusedMain' })
  await $.tool.call({ tool: 'Bash', command: COMMAND, tool_use_id: 'refusedMain' } as never)
  await $.tool.check({ tool: 'Bash', input: { command: COMMAND }, tool_use_id: 'refusedAgent', agentId: 'ag1' })
  await $.tool.call({ tool: 'Bash', command: COMMAND, agentId: 'ag1', tool_use_id: 'refusedAgent' } as never)
  await $.tool.check({ tool: 'Bash', input: { command: COMMAND }, tool_use_id: 'refusedLast' })
  await $.turn.complete({ answer: ANSWER, durationMs: 300, isAborted: true, turnId: 'T6', reason: 'aborted' } as never)
  await $.command.run({ command: 'flightdeck', args: 'open' } as never)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'toggle-completed' })
  await ui.redraw()
  await ui.press({ key: 'card-ag1' })
  await ui.redraw()
  if (!(await ui.find({ key: 'gate-denied', text: /▾/ }))) await ui.press({ key: 'gate-denied' })
  for (const key of ['ok-refusedMain', 'ok-refusedMain', 're-refusedMain', 'ok-refusedAgent', 'ok-refusedAgent', 're-refusedAgent', 'ok-refusedLast', 'ok-refusedLast', 're-refusedLast']) {
    await ui.redraw()
    await ui.press({ key })
  }  await ui.unmount()
  return values
}

const stored = (values: Map<string, { value: unknown }>) => leaves(flightdeck(values))

const panes = async ($: Engine, surface: (typeof SURFACES)[number]) => {
  const out: [string, string][] = []
  for (const layout of LAYOUTS) {
    await $.command.run({ command: 'flightdeck', args: `layout ${layout}` } as never)
    for (const placement of ['dock', 'inline'] as const) {
      const ui = await $.ui.mount(pane(surface, placement))
      // Inline is the strip unless a forced open or tabs says otherwise (V3).
      const hasButtons = layout === 'open' || layout === 'tabs' || (layout === 'auto' && placement === 'dock')
      // Under tabs a key is a tab press away: WORKERS for a card (and its completed list), GATE for the gate.
      const reach = async (key: string) => {
        if (!hasButtons || (await ui.find({ key }))) return
        const tab = key.startsWith('card-') ? 'tab-agents' : key.startsWith('gate-') ? 'tab-gate' : 'tab-log'
        if (await ui.find({ key: tab })) {
          await ui.press({ key: tab })
          await ui.redraw()
        }
        if (key.startsWith('card-') && !(await ui.find({ key }))) {
          await ui.press({ key: 'toggle-completed' })
          await ui.redraw()
        }
      }
      for (const key of ['card-ag1', 'gate-shell', 'gate-other', 'gate-denied']) {
        await reach(key)
        expect(Boolean(await ui.find({ key })), `${layout}.${placement} draws ${key}`).toBe(hasButtons)
        if (hasButtons) await ui.press({ key })
      }
      if (hasButtons) {
        expect(await ui.find({ text: /no tool calls yet/ }), `${layout}.${placement} expands the card`).toBeUndefined()
        await ui.redraw()
        await reach('gate-denied')
        if (!(await ui.find({ key: 'gate-denied', text: /▾/ }))) {
          await ui.press({ key: 'gate-denied' })
          await ui.redraw()
        }
        expect(await ui.find({ key: 'ok-refusedMain' }), `${layout}.${placement} draws the denied list`).toBeUndefined()
        expect(await ui.find({ text: /refused/ }), `${layout}.${placement} draws the denied list`).toBeDefined()
        if (!(await ui.find({ text: /newest last/ })) && (await ui.find({ key: 'tab-log' }))) {
          await ui.press({ key: 'tab-log' })
          await ui.redraw()
        }
        expect(await ui.find({ text: /newest last/ }), `${layout}.${placement} draws LOG`).toBeDefined()
      }
      leaves(await ui.drawn(), `${layout}.${placement}`, out)
      await ui.unmount()
    }
  }
  return out
}

const expectClean = (strings: [string, string][], drawnLine = '') => {
  for (const [path, text] of strings) {
    for (const secret of SECRETS) expect(text.includes(secret), `${path} holds ${secret}`).toBe(false)
    const rest = drawnLine ? text.replaceAll(drawnLine, '') : text
    for (const words of SESSION_TEXT) expect(rest.includes(words), `${path} holds session text ${words}`).toBe(false)
    expect(HIDDEN.test(text), `${path} holds an ESC or bidi character`).toBe(false)
  }
}

test('state holds no canary secret, no prompt or answer text, and no ESC or bidi character', async ($, on) => {
  const values = await seed($, on)
  const strings = stored(values)
  expect(strings.length).toBeGreaterThan(0)
  expectClean(strings)
})

test('a denied command approved and retried does not reach state, and the retry text holds only its masked subject line', async ($, on) => {
  const values = await seed($, on)
  const s = flightdeck(values) as { gate: { grants: unknown[]; recent: { id: string; retriedAt?: number | null }[] } }
  expect(s.gate.grants.length).toBe(3)
  expect(s.gate.recent.filter(c => c.retriedAt != null).map(c => c.id)).toEqual(['refusedMain', 'refusedAgent', 'refusedLast'])
  expect(JSON.stringify(flightdeck(values)).includes(COMMAND)).toBe(false)
  expect(RETRIES.length).toBe(3)
  expect(RETRIES.every(text => text.includes(SUBJECT_LINE)), 'each retry names its call').toBe(true)
  expectClean(RETRIES.map((text, i) => [`retry.${i}`, text]), SUBJECT_LINE)
})

test('V15: the todo tool description holds no canary secret and no ESC or bidi character', async ($, on) => {
  on('tool.describe', (_$, e) => ({ description: e.description, ...(e.isDeferred ? { isDeferred: true as const } : {}) }) as never)
  await seed($, on)
  const { description: todos } = (await $.tool.describe({ tool: 'mcp__flightdeck__todo', description: 'engine text', provider: { plugin: 'flightdeck', tier: 'user' } } as never)) as { description: string }
  expect(todos).toContain('t1 [ ] "ship')
  for (const secret of SECRETS) expect(todos.includes(secret), `the description holds ${secret}`).toBe(false)
  expect(HIDDEN.test(todos), 'the description holds an ESC or bidi character').toBe(false)
})

test('every stored text field stays inside its cap', async ($, on) => {
  const values = await seed($, on)
  const strings = stored(values)
  for (const [pattern] of CAPS) expect(strings.some(([path]) => pattern.test(path)), `no stored ${pattern}`).toBe(true)
  for (const [path, text] of strings) {
    const cap = CAPS.find(([pattern]) => pattern.test(path))?.[1]
    if (cap !== undefined) expect(text.length <= cap, `${path} is ${text.length} long, cap ${cap}`).toBe(true)
  }
})

for (const surface of SURFACES) {
  test(`${surface}: every layout draws no canary secret, no session text, and no ESC or bidi character`, async ($, on) => {
    await seed($, on)
    const strings = await panes($, surface)
    expect(strings.length).toBeGreaterThan(0)
    expect(strings.some(([, text]) => text.includes(SUBJECT_LINE)), 'the denied list draws the masked subject line').toBe(true)
    expect([SUBJECT_LINE.length <= CAP.subject, SUBJECT_LINE.includes('[masked]')]).toEqual([true, true])
    expectClean(strings, SUBJECT_LINE)
  })
}
