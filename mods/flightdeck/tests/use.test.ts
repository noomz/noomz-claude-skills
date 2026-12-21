import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_GATE, SERVERS_CAP, USE_CAP, countUse, mcpServerOf, normalizeUse, serversOf, textFields } from '../hooks/core'
import type { SafeText } from '../hooks/hygiene'
import type { Use } from '../types'
import { flightdeck, stateStoreWithoutRedraw } from './store'
import type { Engine, On } from './store'

const s = (t: string) => t as SafeText

test('an MCP tool name names its server; any other tool names none', () => {
  expect(mcpServerOf('mcp__claude_ai_Gmail__create_draft')).toBe('claude_ai_Gmail')
  expect(mcpServerOf('mcp__vault__password=hunter2')).toBe('vault')
  expect(mcpServerOf('mcp__plugin_x_y__tool__with__parts')).toBe('plugin_x_y')
  expect([mcpServerOf('Bash'), mcpServerOf('mcp__'), mcpServerOf('mcp__only'), mcpServerOf('mcp__srv__'), mcpServerOf('xmcp__a__b')]).toEqual([null, null, null, null, null])
})

test('a use is counted once more and moved last; past the cap the least recently used drops', () => {
  let l = countUse([], 'name', s('a'))
  l = countUse(l, 'name', s('b'))
  l = countUse(l, 'name', s('a'))
  expect(l).toEqual([{ name: 'b', count: 1 }, { name: 'a', count: 2 }])
  for (let i = 0; i < USE_CAP + 3; i++) l = countUse(l, 'name', s(`k${i}`))
  expect([l.length, l[0]?.name, l[l.length - 1]?.name]).toEqual([USE_CAP, 'k3', `k${USE_CAP + 2}`])
})

test('the server list is masked and capped, an unknown state is left out, and none served reads as null', () => {
  const raw = [
    { name: 'gh', scope: 'user', state: 'connected' },
    { name: 'vault password=hunter2', scope: 'project', state: 'needs-auth' },
    { name: 'odd', scope: 'user', state: 'exploded' },
    { name: 'n'.repeat(300), scope: 's'.repeat(300), state: 'failed' },
    'not a server',
  ]
  const { servers, masked } = serversOf(raw)
  expect(servers?.map(x => x.state)).toEqual(['connected', 'needs-auth', 'failed'])
  expect(servers?.[1]?.name).toBe('vault password=[masked]')
  expect([servers?.[2]?.name.length, servers?.[2]?.scope.length, masked]).toEqual([40, 16, 1])
  expect([serversOf(undefined).servers, serversOf({}).servers]).toEqual([null, null])
  expect(serversOf(Array.from({ length: 50 }, (_, i) => ({ name: `m${i}`, scope: 'user', state: 'pending' }))).servers?.length).toBe(SERVERS_CAP)
})

test('stored USE reads only rows of the right shape', () => {
  expect(normalizeUse(undefined)).toEqual({ skills: [], mcp: [], servers: null })
  const u = normalizeUse({ skills: [{ name: 'tdd', count: 2 }, { name: 3, count: 1 }, { name: 'x', count: -1 }], mcp: 'no', servers: [{ name: 'gh', scope: 'user', state: 'connected' }, { name: 'z', scope: 'user', state: 'weird' }] })
  expect(u).toEqual({ skills: [{ name: 'tdd', count: 2 }], mcp: [], servers: [{ name: 'gh', scope: 'user', state: 'connected' }] })
})

test('the audit lists USE names by path and length', () => {
  const view = { expanded: null, viewDeny: null, gateOpen: null, layout: null, armed: null }
  const use: Use = { skills: [{ name: s('tdd'), count: 1 }], mcp: [{ server: s('vault'), count: 2 }], servers: [{ name: s('gh'), scope: s('user'), state: 'connected' }] }
  expect(textFields({ use, log: [], agents: [], gate: DEFAULT_GATE, view }).map(f => `${f.path} ${f.length}`)).toEqual([
    'use.skills.0.name 3',
    'use.mcp.0.server 5',
    'use.servers.0.name 2',
    'use.servers.0.scope 4',
  ])
})

const session = async ($: Engine, on: On, servers: unknown) => {
  const values = stateStoreWithoutRedraw(on)
  if (servers !== undefined) values.set('engine/servers/', { value: servers, version: 1 })
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('tool.check', () => ({ decision: 'allow' as const }))
  on('tool.call', (_$, e) =>
    (e.tool_use_id === 'refused'
      ? { result: 'no', text: "The user doesn't want to proceed with this tool use.", isError: true }
      : e.tool_use_id === 'failed'
        ? { result: 'no', text: '<tool_use_error>Unknown skill: nope</tool_use_error>', isError: true }
        : { result: 'ok', text: 'ok' }) as never)
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  return values
}
const use = (values: Map<string, { value: unknown }>) => flightdeck(values).use as Use

test('a session counts each skill and each MCP server that ran, by name only', async ($, on) => {
  const values = await session($, on, [{ name: 'vault', scope: 'user', state: 'connected' }])
  for (const [i, skill] of ['tdd', 'tdd', 'password=hunter2'].entries()) await $.tool.call({ tool: 'Skill', skill, args: 'SKILLTEXT body', tool_use_id: `s${i}` } as never)
  await $.tool.call({ tool: 'mcp__vault__search', query: 'QUERYTEXT', tool_use_id: 'c1' } as never)
  await $.tool.call({ tool: 'mcp__vault__read', id: 'x', agentId: 'ag1', tool_use_id: 'c2' } as never)
  await $.tool.call({ tool: 'mcp__gh__issues', tool_use_id: 'refused' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'x', tool_use_id: 'c3' } as never)
  const u = use(values)
  expect(u.skills).toEqual([{ name: 'tdd', count: 2 }, { name: 'password=[masked]', count: 1 }])
  expect(u.mcp).toEqual([{ server: 'vault', count: 2 }])
  expect(u.servers).toEqual([{ name: 'vault', scope: 'user', state: 'connected' }])
  expect(JSON.stringify(u)).not.toMatch(/SKILLTEXT|QUERYTEXT|hunter2/)
})

test('a session start reads the server list as it stands, and a host that serves none keeps null', async ($, on) => {
  const values = await session($, on, undefined)
  expect(use(values).servers).toBeNull()
  values.set('engine/servers/', { value: [{ name: 'gh', scope: 'project', state: 'needs-auth' }], version: 2 })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  expect(use(values).servers).toEqual([{ name: 'gh', scope: 'project', state: 'needs-auth' }])
})

test('reset clears the counts and keeps the server list', async ($, on) => {
  const values = await session($, on, [{ name: 'gh', scope: 'user', state: 'failed' }])
  await $.tool.call({ tool: 'Skill', skill: 'tdd', tool_use_id: 's1' } as never)
  await $.tool.call({ tool: 'mcp__gh__issues', tool_use_id: 'c1' } as never)
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  expect(use(values)).toEqual({ skills: [], mcp: [], servers: [{ name: 'gh', scope: 'user', state: 'failed' }] })
})

test('only a Skill tool call that ran counts a skill: a refused or failed call and a skill.prompt event do not (B14)', async ($, on) => {
  const values = await session($, on, undefined)
  await $.tool.call({ tool: 'Skill', skill: 'tdd', tool_use_id: 'refused' } as never)
  await $.tool.call({ tool: 'Skill', skill: 'nope', tool_use_id: 'failed' } as never)
  await $.skill.prompt({ skill: 'typed', text: 'x' } as never)
  expect(use(values).skills).toEqual([])
  await $.tool.call({ tool: 'Skill', skill: 'tdd', agentId: 'ag1', tool_use_id: 's1' } as never)
  expect(use(values).skills).toEqual([{ name: 'tdd', count: 1 }])
})
