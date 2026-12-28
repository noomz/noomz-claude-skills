import type { AgentInfo, AgentStatus, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import {
  ALL_PANELS,
  DEFAULT_GATE,
  DEFAULT_PANELS,
  DEFAULT_TURN,
  NO_TEXT,
  afterCall,
  applyStep,
  reconcileStale,
  cachePctOf,
  cacheReadPct,
  fmtResetIn,
  fmtSpeed,
  gateSummary,
  limitLabel,
  limitOf,
  normalizeCard,
  normalizeGate,
  normalizeLog,
  parseConfig,
  partitionWorkers,
  prettyModel,
  promptLine,
  receiptOf,
  recordCheck,
  settleCheck,
  trimRecent,
  speedOf,
  stepSpeed,
  toolDetail,
} from '../hooks/core'
import type { AgentCard, Check, ExternalCard, LogLine } from '../types'
import type { ManagedActivity } from '../hooks/managed'
import { scrub } from '../hooks/hygiene'
import { flightdeck, leaves, stateStoreWithoutRedraw } from './store'
import type { Engine } from './store'

// ---------------------------------------------------------------- pure behaviour

test('a Bash or PowerShell detail shows the plain word a command opens with', () => {
  expect(toolDetail('Bash', { command: 'curl -u admin:s3cr3t https://h.example/x?sig=abc' })).toEqual({ text: 'Bash → curl', masked: 0 })
  expect(toolDetail('Bash', { command: '  /usr/local/bin/psql postgres://bob:hunter2@db/x' }).text).toBe('Bash → psql')
  expect(toolDetail('Bash', { command: 'export OPENAI_API_KEY=sk-proj-1234567890abcdef' }).text).toBe('Bash → export')
  expect(toolDetail('Bash', { command: 'echo $((1+2)) x' }).text).toBe('Bash → echo')
  expect(toolDetail('Bash', { command: 'git\tstatus' }).text).toBe('Bash → git')
  expect(toolDetail('Bash', { command: 'make' }).text).toBe('Bash → make')
  expect(toolDetail('Bash', { command: 'AKIAABCDEFGHIJKLMNOP x' })).toEqual({ text: 'Bash → [masked]', masked: 1 })
  expect(toolDetail('PowerShell', { command: 'Get-ChildItem -Recurse' }).text).toBe('PowerShell → Get-ChildItem')
})

test('the opening word: whitespace around it, its characters, one character, and its last segment taken after masking', () => {
  for (const command of ['\tgit status', '\ngit status', '\r\n git status', 'git\rstatus', 'git\nstatus']) {
    expect(toolDetail('Bash', { command }).text, JSON.stringify(command)).toBe('Bash → git')
  }
  for (const c of [':', '@', '"', "'", '$', '{', '}', '+', ',', '%', '~']) {
    expect(toolDetail('Bash', { command: `a${c}b x` }).text, c).toBe('Bash')
  }
  expect(toolDetail('Bash', { command: 'héllo x' }).text).toBe('Bash')
  expect(toolDetail('Bash', { command: 'l x' }).text).toBe('Bash → l')
  expect(toolDetail('Bash', { command: 'hooks.slack.com/services/T0001/B0002/XXXXXXXX x' })).toEqual({ text: 'Bash → [masked]', masked: 1 })
})

test('a Bash or PowerShell detail shows the tool name alone for a command that does not open with a plain word', () => {
  const failClosed = [
    ['Bash', 'PGPASSWORD=$(echo "a) hunter2xyz") psql'],
    ['Bash', "PGPASSWORD=$(echo 'Pa)ss w0rdxyz') psql"],
    ['Bash', "PGPASSWORD=$(printf %s $(printf pre\\)) 'correct horse9') psql"],
    ['Bash', 'PGPASSWORD=$(echo \\) hunter2zz) psql'],
    ['Bash', 'PGPASSWORD+=hunter2zz psql'],
    ['Bash', 'X=$(case $k in a) hunter2zz;; esac) psql'],
    ['Bash', 'PGPASSWORD=`printf %s \\`echo hunter2x\\`` psql'],
    ['Bash', 'PGPASSWORD="`echo "hunter 2x"`" psql'],
    ['Bash', 'PGPASSWORD=$(printf %s $(printf pre) hunter2) psql'],
    ['Bash', 'PGPASSWORD=$(echo hunter2) psql -h db'],
    ['Bash', 'TOKEN=`echo abc123def456` ./deploy'],
    ['Bash', 'PGPASSWORD="correct horse battery staple" psql -h db'],
    ['Bash', "API_KEY='Winter 2024!' mysql -u root"],
    ['Bash', 'DB_PASS=hunter2 GITHUB_TOKEN=abc "/opt/tool/run" --go'],
    ['Bash', 'API_KEY=(abc123def456) run'],
    ['Bash', 'A=x{hunter2} run'],
    ['Bash', 'A=x\u00a0hunter2 psql'],
    ['Bash', 'x\u00a0hunter2 run'],
    ['Bash', '\u3000hunter2 run'],
    ['Bash', 'h\u00e9hunter2 run'],
    ['Bash', 'A=1;hunter2 psql'],
    ['Bash', 'A=1\nhunter2 psql'],
    ['Bash', 'pass"word=hunter2"'],
    ['Bash', 'p\\assword=hunter2 x'],
    ['Bash', 'run\\ me.sh --token abc12345'],
    ['Bash', "'/opt/my tool/run' --go"],
    ['Bash', '$(echo hunter2) deploy'],
    ['Bash', 'foo(bar) baz'],
    ['Bash', 'hunter2;ls'],
    ['Bash', '--token=abc/def123'],
    ['Bash', 'postgres://app:S3cr/et@db'],
    ['Bash', 'AWS_SECRET_ACCESS_KEY=notARealKey/exampleOnly+fakeValue00000000'],
    ['PowerShell', "${env:PGPASSWORD}='hunter2zz'; psql -h db"],
    ['PowerShell', '${env:DB_PASS}="S3cretPass99"; ./deploy'],
    ['PowerShell', "$env:PGPASSWORD+='hunter2'; psql"],
    ['PowerShell', "$env:PGPASSWORD=(Write-Output 'hunter2'); psql"],
    ['PowerShell', "$env:TOKEN='abc123def456'; gh pr list"],
    ['PowerShell', "$cred='hunter2xyz'; psql"],
    ['PowerShell', "[Environment]::SetEnvironmentVariable('API_KEY','abc123def456')"],
    ['PowerShell', '& "C:\\Program Files\\tool.exe" --go'],
  ] as const
  expect(failClosed.map(([tool, command]) => toolDetail(tool, { command }))).toEqual(failClosed.map(([tool]) => ({ text: tool, masked: 0 })))
})

test('a command that opens with an assignment, or with `$`, `\\` or `-`, shows the tool name alone', () => {
  const opens = [
    ['Bash', 'PGPASSWORD=hunter2 psql -h db'],
    ['Bash', 'DB_HOST=db.local PORT=5432 ./deploy.sh --go'],
    ['Bash', ' \tA=1 run'],
    ['Bash', 'H=Authorization:Bearer dummytok123456 curl https://api.example/v1'],
    ['Bash', 'H=Authorization:Basic dXNlcjpwYXNzZHVtbXk curl https://api.example/v1'],
    ['Bash', 'X=/Bearer abcdefgh12345678 curl'],
    ['Bash', 'AUTH_HEADER=token abc123def456hunter2 curl https://api.github.com'],
    ['Bash', 'AUTH=Token abc123def456 curl x'],
    ['Bash', 'PGPASSWORD=hunter2 hunter2xyz psql'],
    ['Bash', 'PGPASSWORD=correct horse9 psql'],
    ['Bash', 'ARGS=-p hunter2x mysql'],
    ['Bash', 'X=password:x hunter2zz run'],
    ['Bash', 'password= hunter2 run'],
    ['Bash', 'X_AUTHORIZATION=token abc123def curl x'],
    ['Bash', 'X=a\\ hunter2x cmd'],
    ['Bash', 'X=$a hunter2x'],
    ['Bash', '$hunter2x run'],
    ['Bash', '\\hunter2x run'],
    ['Bash', '-x hunter2x'],
    ['PowerShell', 'X=Authorization=Basic xyz987 curl'],
    ['PowerShell', '$x=1; psql'],
    ['PowerShell', "$env:PGPASSWORD='hunter2'; psql"],
  ] as const
  expect(opens.map(([tool, command]) => toolDetail(tool, { command }))).toEqual(opens.map(([tool]) => ({ text: tool, masked: 0 })))
})

test('a tool detail with a long tool name is cut to 64 characters in all', () => {
  const shown = toolDetail('mcp__deploy_server__run_command', { command: 'x'.repeat(100) }).text
  expect([shown.length, shown.startsWith('mcp__deploy_server__run_command → x'), shown.endsWith('…')]).toEqual([64, true, true])
})

test('a file tool detail keeps the last two path segments and drops the pattern', () => {
  expect(toolDetail('Read', { file_path: 'C:\\Users\\me\\proj\\src\\main.ts' }).text).toBe('Read → src/main.ts')
  expect(toolDetail('Read', { file_path: '/home/me/password=hunter2/notes.txt' }).text).toBe('Read → me/password=[masked]')
  expect(toolDetail('Grep', { pattern: 'password=hunter2', path: '/repo/src/auth' }).text).toBe('Grep → src/auth')
  expect(toolDetail('Grep', { pattern: 'AKIAABCDEFGHIJKLMNOP' }).text).toBe('Grep')
  expect(toolDetail('Grep', { path: '/repo/postgres://u:pw@h/db' }).text).toBe('Grep → u:[masked]@h/db')
  expect(toolDetail('Read', { file_path: 'https://u:hunter2zz@h.example/a' }).text).toBe('Read → u:[masked]@h.example/a')
  expect(toolDetail('Grep', { path: '/repo/Authorization: Bearer fakeTokenForTests/notReal/000000000000000' }).text).toBe('Grep → repo/Authorization: Bearer [masked]')
  expect(toolDetail('Grep', { path: '/repo/db_password=\\"XqObGXO7f\\"' }).text).toBe('Grep → repo/db_password=[masked]')
  expect(toolDetail('Read', { file_path: '/a/password=hun/ter2/y' }).text).toBe('Read → a/password=[masked]')
  expect(toolDetail('Grep', { path: '/repo/gh --token abc12345/x/y' }).text).toBe('Grep → repo/gh --token [masked]')
  expect(toolDetail('Read', { file_path: '/Users/me/My Project/src/main.ts' }).text).toBe('Read → src/main.ts')
})

test('a URL tool detail keeps the host alone', () => {
  expect(toolDetail('WebFetch', { url: 'https://bob:hunter2@docs.example.com:8443/a/b?token=abc#frag', prompt: 'summarise' }).text).toBe('WebFetch → docs.example.com')
  expect(toolDetail('WebFetch', { url: 'not a url' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://API_KEY=`P@ssw0rd`' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://MY_SECRET="Qa:p@user--QbPWD' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://export NPM_TOKEN=TR!bh@wmZgIO.' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://user%40x.com:pw@host.example/a' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://[::1]:8080/x' }).text).toBe('WebFetch → [::1]')
  expect(toolDetail('WebFetch', { url: 'https://--secret:@api.x.com/v1' }).text).toBe('WebFetch → api.x.com')
  expect(toolDetail('WebFetch', { url: 'https://AKIAABCDEFGHIJKLMNOP.example.com/x' }).text).toBe('WebFetch → [masked].example.com')
  expect(toolDetail('WebFetch', { url: 'https://Docs.Example.COM/x' }).text).toBe('WebFetch → Docs.Example.COM')
  expect(toolDetail('WebFetch', { url: 'https://Bearer\tP@ssw0rd.example/x' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://docs.example.com/a\nb' }).text).toBe('WebFetch')
  expect(toolDetail('WebFetch', { url: 'https://docs.example.com/a\rb' }).text).toBe('WebFetch')
  expect(toolDetail('WebSearch', { query: 'my password is hunter2' }).text).toBe('WebSearch')
})

const check = (id: string, verdict: 'rule' | 'ask' | 'deny', bucket: Check['bucket'] = 'shell', approvable = false): Check => {
  const base = { id, bucket, agentId: null, detail: toolDetail('Bash', { command: 'ls' }).text, at: 1 }
  if (verdict === 'ask') return { ...base, verdict, approvable }
  if (verdict === 'deny') return { ...base, verdict, by: 'policy', cause: NO_TEXT }
  return { ...base, verdict }
}

const ran = { didRun: true } as const
const refused = { didRun: false, isHeld: false, epoch: 'e1', refuser: 'person', at: 2 } as const

test('an ask is settled by the call that follows: cleared if it ran, deny if refused', () => {
  let g = recordCheck(DEFAULT_GATE, check('a', 'ask'))
  g = recordCheck(g, check('b', 'ask'))
  g = recordCheck(g, check('c', 'rule', 'file'))
  g = settleCheck(g, 'a', ran)
  g = settleCheck(g, 'b', refused)
  g = settleCheck(g, 'zzz', ran)
  const s = gateSummary(g)
  expect([s.rule, s.ask, s.cleared, s.deny, s.total]).toEqual([1, 0, 1, 1, 3])
  expect(g.recent.map(c => c.verdict)).toEqual(['cleared', 'deny', 'rule'])
})

test('the gate tallies a mixed run of verdicts per family', () => {
  let g = DEFAULT_GATE
  g = recordCheck(g, check('r1', 'rule', 'file'))
  g = recordCheck(g, check('a1', 'ask', 'shell'))
  g = recordCheck(g, check('a2', 'ask', 'shell'))
  g = recordCheck(g, check('d1', 'deny', 'other'))
  g = settleCheck(g, 'a1', ran)
  g = settleCheck(g, 'a2', refused)
  expect(g.totals.file).toEqual({ rule: 1, granted: 0, ask: 0, cleared: 0, deny: 0 })
  expect(g.totals.shell).toEqual({ rule: 0, granted: 0, ask: 0, cleared: 1, deny: 1 })
  expect(g.totals.other.deny).toBe(1)
  expect(gateSummary(g)).toEqual({ rule: 1, granted: 0, ask: 0, cleared: 1, deny: 2, total: 4 })
  expect(gateSummary(DEFAULT_GATE).total).toBe(0)
})

test('a v1-shaped gate reads as empty, then records normally', () => {
  const g = normalizeGate({ file: { allow: 3, ask: 1, deny: 0, cleared: 2 }, shell: null })
  expect(gateSummary(g).total).toBe(0)
  const next = recordCheck(g, check('n1', 'rule', 'file'))
  expect(next.totals.file.rule).toBe(1)
  expect(next.recent.length).toBe(1)
})

test('a pending ask is never trimmed out before it settles', () => {
  let g = recordCheck(DEFAULT_GATE, check('old-ask', 'ask'))
  for (let i = 0; i < 120; i += 1) g = recordCheck(g, check(`r${i}`, 'rule', 'file'))
  expect(g.recent.length).toBe(80)
  expect(g.recent.some(c => c.id === 'old-ask')).toBe(true)
  g = settleCheck(g, 'old-ask', ran)
  expect(gateSummary(g).ask).toBe(0)
  expect(trimRecent([check('a', 'rule'), check('b', 'rule')], 5).length).toBe(2)
})

test('the newest 8 approvable refusals outlast a burst of other checks; older ones and blocked denials do not', () => {
  const approvable = (id: string) => settleCheck(recordCheck(DEFAULT_GATE, check(id, 'ask', 'shell', true)), id, { didRun: false, isHeld: true, epoch: 'e1', refuser: 'person', at: 2 }).recent
  let g = DEFAULT_GATE
  for (let i = 0; i < 10; i += 1) g = { ...g, recent: [...g.recent, ...approvable(`ok${i}`)] }
  g = recordCheck(g, check('blocked', 'deny'))
  for (let i = 0; i < 120; i += 1) g = recordCheck(g, check(`r${i}`, 'rule', 'file'))
  expect(g.recent.filter(c => c.verdict === 'deny').map(c => c.id)).toEqual(['ok2', 'ok3', 'ok4', 'ok5', 'ok6', 'ok7', 'ok8', 'ok9'])
  expect(g.recent.length).toBe(80)
})

test('edits count from every loop; errors only from the main loop', () => {
  const t = { ...DEFAULT_TURN, errorStreak: 1 }
  expect(afterCall(t, { inSubagent: true, hasFailed: false, isEdit: true }).edits).toBe(1)
  expect(afterCall(t, { inSubagent: true, hasFailed: true, isEdit: false }).errorStreak).toBe(1)
  expect(afterCall(t, { inSubagent: false, hasFailed: true, isEdit: false })).toEqual({ ...t, errorStreak: 2, errors: 1 })
})

test("a card's context is its latest step's whole input; output adds up", () => {
  let c = normalizeCard({ id: 'x' })
  c = applyStep(c, { model: 'claude-sonnet-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 2_000, output_tokens: 500 }, stopReason: 'tool_use' })
  c = applyStep(c, { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 40_000, output_tokens: 700 }, stopReason: 'max_tokens' })
  expect([c.ctx, c.out, c.steps, c.lastStop, c.model]).toEqual([40_005, 1200, 2, 'max_tokens', 'claude-sonnet-5-5'])
})

test('config is read leniently: bad values fall back to quiet defaults', () => {
  const d = parseConfig({})
  expect(d.layout).toBe('auto')
  expect(d.panels).toEqual([...DEFAULT_PANELS])
  expect(ALL_PANELS).toEqual(['todo', 'gate', 'agents', 'use', 'log'])
  // The advisor's options and the old card and motion options are retired: a stored value is ignored, and an architect panel is no panel.
  const c = parseConfig({ architectPattern: '([', architectLabel: 'REVIEWER', moments: true, matchDescriptions: true, maxCards: 99, layout: 'diagonal', panels: 'log, gate ,nope,architect,gate', motion: 'while-active' })
  expect(c.layout).toBe('auto')
  expect(c.panels).toEqual(['log', 'gate'])
  expect(Object.keys(c).filter(k => /architect|moments|matchDescriptions|maxCards|motion/.test(k))).toEqual([])
})

test('cacheReadPct and cachePctOf compute reuse and suppress meaningless or invalid values', () => {
  expect(cacheReadPct(null)).toBeNull()
  expect(cacheReadPct(undefined)).toBeNull()
  expect(cacheReadPct({ input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })).toBeNull()
  expect(cacheReadPct({ input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })).toBeNull()
  expect(cacheReadPct({ input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 4000 })).toBe(0)
  expect(cacheReadPct({ input_tokens: 8000, cache_read_input_tokens: 92000, cache_creation_input_tokens: 0 })).toBe(92)
  expect(cacheReadPct({ input_tokens: 8200, cache_read_input_tokens: 1800, cache_creation_input_tokens: 0 })).toBe(18)
  expect([cachePctOf(92.4), cachePctOf(0), cachePctOf(100)]).toEqual([92, 0, 100])
  expect([cachePctOf(null), cachePctOf(undefined), cachePctOf(-1), cachePctOf(101), cachePctOf(Number.NaN), cachePctOf('92')]).toEqual([null, null, null, null, null, null])
})

test('partitionWorkers separates live, review, pinned, and completed across native, external, and managed workers', () => {
  const native = [
    normalizeCard({ id: 'live1', status: 'running' }),
    normalizeCard({ id: 'stale1', status: 'stale' }),
    normalizeCard({ id: 'max1', status: 'done', lastStop: 'max_tokens' }),
    normalizeCard({ id: 'pinned1', status: 'done' }),
    normalizeCard({ id: 'done1', status: 'done' }),
  ]
  const ext: ExternalCard[] = [
    { kind: 'external', id: scrub('e1', 64).text, taskId: null, provider: 'codex', status: 'handed-off', sequence: 1, startedAt: 1, endedAt: null },
    { kind: 'external', id: scrub('e2', 64).text, taskId: null, provider: 'pi', status: 'failed', sequence: 2, startedAt: 2, endedAt: 3 },
    { kind: 'external', id: scrub('e3', 64).text, taskId: null, provider: 'grok', status: 'completed', sequence: 3, startedAt: 3, endedAt: 4 },
    { kind: 'external', id: scrub('e4', 64).text, taskId: null, provider: 'hermes', status: 'handed-off', sequence: 4, startedAt: 4, endedAt: 5 },
  ]
  const mgd: ManagedActivity[] = [
    { spawnKey: 'm1', provider: 'pi-bolt', status: 'live', sessionId: null, phase: null, exitCode: null, signal: null, startedAt: 1, lastAt: 1, endedAt: null },
    { spawnKey: 'm2', provider: 'pi-bolt', status: 'unavailable', sessionId: null, phase: null, exitCode: 1, signal: null, startedAt: 2, lastAt: 2, endedAt: 3 },
    { spawnKey: 'm3', provider: 'pi-bolt', status: 'completed', sessionId: null, phase: null, exitCode: 0, signal: null, startedAt: 3, lastAt: 3, endedAt: 4 },
  ]
  const closed = partitionWorkers(native, ext, mgd, { viewed: 'pinned1', expanded: null, completedOpen: false })
  expect([closed.liveCount, closed.reviewCount, closed.completedCount, closed.hasAny]).toEqual([3, 4, 4, true])
  expect(closed.visibleNative.map(c => c.id)).toEqual(['pinned1', 'live1', 'stale1', 'max1'])
  expect(closed.visibleExternal.map(c => c.id)).toEqual(['e1', 'e2'])
  expect(closed.visibleManaged.map(c => c.spawnKey)).toEqual(['m1', 'm2'])

  const open = partitionWorkers(native, ext, mgd, { viewed: 'pinned1', expanded: null, completedOpen: true })
  expect(open.visibleNative.map(c => c.id)).toEqual(['pinned1', 'live1', 'stale1', 'max1', 'done1'])
  expect(open.visibleExternal.map(c => c.id)).toEqual(['e1', 'e2', 'e4', 'e3'])
  expect(open.visibleManaged.map(c => c.spawnKey)).toEqual(['m1', 'm2', 'm3'])

  const sevenDone = Array.from({ length: 7 }, (_, i) => normalizeCard({ id: `d${i + 1}`, status: 'done' }))
  const historyNewest = partitionWorkers(sevenDone, [], [], { viewed: null, expanded: null, completedOpen: true })
  expect(historyNewest.visibleNative.slice(0, 6).map(c => c.id)).toEqual(['d7', 'd6', 'd5', 'd4', 'd3', 'd2'])

  const crowded = [
    ...Array.from({ length: 6 }, (_, i) => normalizeCard({ id: `run${i}`, status: 'running' })),
    normalizeCard({ id: 'viewedDone', status: 'done' }),
  ]
  const pinnedFirst = partitionWorkers(crowded, [], [], { viewed: 'viewedDone', expanded: null, completedOpen: false })
  expect(pinnedFirst.visibleNative.slice(0, 6)[0]?.id).toBe('viewedDone')
})

test('state saved under an older shape still reads', () => {
  expect(normalizeLog([{ at: '08:00:00', who: 'jev', text: 'x' }])[0]).toEqual({ at: 0, who: 'jev', text: 'x', agentId: null, kind: 'info' })
  const g = normalizeGate({ file: { allow: 1 } }) // v1 gate shape
  expect(g.recent).toEqual([])
  expect(g.totals.shell.rule).toBe(0)
  expect(normalizeCard({ id: 'a', status: 'done' }).tools).toEqual([])
})

test('labels: rate-limit windows and model names read short', () => {
  expect(limitLabel('five_hour')).toBe('5h')
  expect(prettyModel('claude-opus-5-5[1m]')).toBe('Opus 5.5 1M')
  expect(prettyModel('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('Sonnet 4.5')
  expect(prettyModel('claude-3-5-haiku-20241022')).toBe('Haiku 3.5')
  expect(prettyModel('claude-opus-4-20250514')).toBe('Opus 4')
  expect(prettyModel('claude-3-opus-20240229')).toBe('Opus 3')
  expect(prettyModel('z-ai/glm-5.3-flash-with-a-long-name')).toBe('z-ai/glm-5.3-flash-wi…')
  expect(prettyModel('')).toBe('—')
  expect(promptLine('fix the parser', 'composer')).toEqual({ who: 'you', text: 'new turn · 14 chars' })
  expect(promptLine('fix the parser', undefined)).toEqual({ who: 'you', text: 'new turn · 14 chars' })
  expect(promptLine('<instructions> rotate the creds </instructions>', 'bridge')).toEqual({ who: 'you', text: 'new turn · 47 chars' })
  expect(promptLine('<note> db creds from="hunter2pw" ok', 'sdk')).toEqual({ who: 'you', text: 'new turn · 35 chars' })
  expect(promptLine('<task-notification from="ab12">password=hunter2</task-notification>', 'task-notification')).toEqual({ who: 'engine', text: 'message delivered' })
  expect(promptLine('anything', 'peer-send-message')).toEqual({ who: 'engine', text: 'message delivered' })
  expect(promptLine('anything', 'scheduled-trigger')).toEqual({ who: 'engine', text: 'scheduled task' })
  expect(promptLine('anything', 'plugin')).toEqual({ who: 'you', text: 'new turn · 8 chars' })
  expect(promptLine('anything', 'unclassified')).toEqual({ who: 'you', text: 'new turn · 8 chars' })
  expect(promptLine('anything', 'future_source')).toEqual({ who: 'you', text: 'new turn · 8 chars' })
  expect(receiptOf({ ...DEFAULT_TURN, costAtStart: 5 }, { durationMs: 1, agentsSince: 0, costNow: 5, reason: 'answer' }).costDelta).toBe(null)
  expect(receiptOf({ ...DEFAULT_TURN, costAtStart: 1, edits: 2 }, { durationMs: 1000, agentsSince: 3, costNow: 1.5, reason: 'answer' }).costDelta).toBe(0.5)
})

test('a source named after an object property is a typed prompt', () => {
  for (const source of ['__proto__', 'constructor', 'toString', 'weird', undefined]) {
    expect(promptLine('password=hunter2 deploy', source), String(source)).toEqual({ who: 'you', text: 'new turn · 23 chars' })
  }
})

test('a request\'s speed: time to its first piece, and output tokens per second from the send to the stop', () => {
  expect(stepSpeed(1000, 1800, 3000, 120)).toEqual({ ttftMs: 800, tokPerS: 60 })
  expect(stepSpeed(1000, null, 3800, 120)).toBe(null) // no response arrived
  expect(stepSpeed(1000, 1000, 1000, 120)?.tokPerS).toBe(null) // nothing to divide by
  expect(stepSpeed(1000, 1800, 3800, null)?.tokPerS).toBe(null)
  expect(fmtSpeed({ ttftMs: 800, tokPerS: 60.4 })).toBe('ttft 0.8s · 60 tok/s')
  expect(fmtSpeed({ ttftMs: 1250, tokPerS: null })).toBe('ttft 1.3s')
})

test('a response that arrives in one burst at its end reads as a real rate, not thousands of tokens per second', () => {
  // Measured on 2026-12-24: 194 tokens, nothing for 2,356 ms, then the whole text within 19 ms.
  expect(Math.round(stepSpeed(0, 2356, 2375, 194)?.tokPerS ?? 0)).toBe(82)
  // The same request gives the same rate however late its first piece shows up.
  expect(stepSpeed(0, 2375, 2375, 194)?.tokPerS).toBe(stepSpeed(0, 400, 2375, 194)?.tokPerS)
})

test('a stored speed is drawn only when it holds numbers', () => {
  expect(speedOf({ ttftMs: 800, tokPerS: 60 })).toEqual({ ttftMs: 800, tokPerS: 60 })
  expect(speedOf({ ttftMs: 800, tokPerS: 'fast' })).toEqual({ ttftMs: 800, tokPerS: null })
  expect([speedOf(null), speedOf(undefined), speedOf({ ttftMs: 'sk-live-zz9' }), speedOf('ttft 1s')]).toEqual([null, null, null, null])
})

test('a window keeps its reset time, drawn as the time left', () => {
  expect(limitOf({ kind: 'five_hour', percentUsed: 19, resetsAt: '1970-01-01T03:10:00.000Z' })).toEqual({ kind: 'five_hour', pct: 19, resetsAt: 11_400_000 })
  expect(limitOf({ kind: 'seven_day', percentUsed: 3 }).resetsAt).toBe(null)
  expect(limitOf({ kind: 'spend_limit', percentUsed: 1, resetsAt: 'soon' }).resetsAt).toBe(null)
  expect([fmtResetIn(11_400_000, 0), fmtResetIn(25 * 60_000 + 5_000, 0), fmtResetIn(4 * 86_400_000 + 2 * 3_600_000, 0)]).toEqual(['3h10m', '25m', '4d2h'])
  expect([fmtResetIn(null, 0), fmtResetIn(undefined, 0), fmtResetIn(5, 10), fmtResetIn('9999999999999', 0)]).toEqual(['', '', '', ''])
})

// ---------------------------------------------------------------- drawing

const engine = (on: On) => {
  const clock = mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.view', () => ({ value: { deny: 'no agent holds the id' } }))
  return clock
}

const pane = (bodyColumns: number) => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  props: {
    title: 'Flightdeck',
    isFocused: true,
    bodyColumns,
    placement: 'dock' as const,
    scroll: { offset: 0, bodyRows: 70 },
    view: {},
  },
})

let spawnN = 0
const spawn = (subagentType: string, description: string) => ({
  prompt: description,
  description,
  subagentType,
  tool_use_id: `tu${++spawnN}`,
  provider: { plugin: 'engine', tier: 'core' as const },
  parentModel: 'claude-opus-5-5',
  background: true,
  fork: false,
})

const rosterEntry = (id: string, status: AgentStatus) => ({ id, status, description: id, type: 'Explore' }) as AgentInfo
// Stale detection runs from events, not the draw: a measurement after the roster changed checks it.
const checkRoster = ($: Engine) => $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: [] })

test('stale subagents can be removed in WORKERS without affecting other rows, and the strip counts them', async ($, on) => {
  engine(on)
  const roster = new Map<string, AgentInfo>()
  on('agent.list', () => ({ value: [...roster.values()] }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-sonnet-5-5', agentId: e.description }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  for (const id of ['history', 'waiting', 'missing']) {
    roster.set(id, rosterEntry(id, id === 'waiting' ? 'waiting' : 'running'))
    await $.agent.spawn(spawn('Explore', id))
  }
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 'history-turn', agentId: 'history', reason: 'answer' })
  roster.delete('history')
  roster.delete('missing')
  for (const [columns, placement] of [[80, 'dock'], [40, 'dock'], [80, 'inline']] as const) {
    await checkRoster($)
    const ui = await $.ui.mount({ ...pane(columns), props: { ...pane(columns).props, placement }, surface: 'terminal' })
    if (placement === 'inline') {
      // The strip lists live workers only: a stale one is counted, and dismissed from WORKERS.
      expect(await ui.find({ text: /^ {2}1 stale$/ })).toBeDefined()
      expect(await ui.find({ key: 'stale-missing' })).toBeUndefined()
      await ui.unmount()
      continue
    }
    expect(await ui.find({ key: 'stale-missing', text: 'stale ×' })).toBeDefined()
    expect(await ui.find({ key: 'stale-waiting' })).toBeUndefined()
    expect(await ui.find({ key: 'stale-history' })).toBeUndefined()
    await ui.press({ key: 'stale-missing' })
    expect(await ui.find({ key: 'stale-missing' })).toBeUndefined()
    expect(await ui.find({ key: 'card-missing' })).toBeUndefined()
    expect(await ui.find({ text: /^waiting$/ })).toBeDefined()
    await ui.press({ key: 'toggle-completed' })
    await ui.redraw()
    expect(await ui.find({ text: /^history$/ })).toBeDefined()
    await ui.press({ key: 'toggle-completed' })
    await ui.unmount()
    await $.agent.spawn(spawn('Explore', 'missing'))
  }
})

test('a stale button rechecks the roster before dismissing a subagent', async ($, on) => {
  engine(on)
  let status: AgentStatus | null = 'killed'
  on('agent.list', () => {
    if (status === null) throw new Error('roster unavailable')
    return { value: [rosterEntry('revived', status)] }
  })
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'revived' }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await $.agent.spawn(spawn('Explore', 'Revived agent'))
  await checkRoster($)
  const input = { ...pane(80), surface: 'terminal' as const }
  const ui = await $.ui.mount(input)
  expect(await ui.find({ key: 'stale-revived' })).toBeDefined()
  status = null
  await ui.press({ key: 'stale-revived' })
  await ui.redraw(input.props)
  expect(await ui.find({ key: 'card-revived' })).toBeDefined()
  expect(await ui.find({ key: 'stale-revived' }), 'an unread roster leaves it stale').toBeDefined()
  status = 'completed'
  await checkRoster($)
  await ui.redraw(input.props)
  expect(await ui.find({ key: 'stale-revived' })).toBeDefined()
  status = 'running'
  await ui.press({ key: 'stale-revived' })
  await ui.redraw(input.props)
  expect(await ui.find({ key: 'card-revived' })).toBeDefined()
  expect(await ui.find({ key: 'stale-revived' })).toBeUndefined()
  await ui.unmount()
})

test('reconcileStale marks a running card the roster ended or dropped, revives a stale one it runs, and leaves the rest', () => {
  const card = (id: string, status: string) => ({ ...normalizeCard({ id }), status })
  const cards = [card('gone', 'running'), card('done1', 'running'), card('failed1', 'running'), card('killed1', 'running'), card('wait1', 'running'), card('back', 'stale'), card('fin', 'done')]
  const roster = [rosterEntry('done1', 'completed'), rosterEntry('failed1', 'failed'), rosterEntry('killed1', 'killed'), rosterEntry('wait1', 'waiting'), rosterEntry('back', 'idle')]
  expect(reconcileStale(cards, roster).map(c => [c.id, c.status])).toEqual([
    ['gone', 'stale'], ['done1', 'stale'], ['failed1', 'stale'], ['killed1', 'stale'], ['wait1', 'running'], ['back', 'running'], ['fin', 'done'],
  ])
  expect(reconcileStale(cards, null)).toBe(cards)
  const asked = [card('new1', 'stale'), card('same1', 'running')]
  expect(reconcileStale([card('new1', 'running'), card('same1', 'running'), card('added1', 'running')], [], asked).map(c => [c.id, c.status]), 'only a card unchanged since the request moves').toEqual([
    ['new1', 'running'], ['same1', 'stale'], ['added1', 'running'],
  ])
  const settled = [card('wait1', 'running'), card('gone', 'stale')]
  expect(reconcileStale(settled, [rosterEntry('wait1', 'pending')])).toBe(settled)
})

test('the pane draws stale cards from stored state and never reads the roster', async ($, on) => {
  engine(on)
  let listed = 0
  on('agent.list', () => {
    listed++
    return { value: [] }
  })
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'gone' }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await $.agent.spawn(spawn('Explore', 'gone'))
  await checkRoster($)
  listed = 0
  for (const [columns, placement] of [[80, 'dock'], [40, 'dock'], [80, 'inline']] as const) {
    const ui = await $.ui.mount({ ...pane(columns), props: { ...pane(columns).props, placement }, surface: 'terminal' })
    // Under tabs, WORKERS is a press away: a tab press writes view state and reads no roster either.
    if (await ui.find({ key: 'tab-agents' })) {
      await ui.press({ key: 'tab-agents' })
      await ui.redraw()
    }
    if (placement === 'inline') expect(await ui.find({ text: /^ {2}1 stale$/ })).toBeDefined()
    else expect(await ui.find({ key: 'stale-gone', text: 'stale ×' })).toBeDefined()
    await ui.redraw()
    await ui.unmount()
  }
  expect(listed).toBe(0)
})

test('stale detection runs on main-loop events in both directions, never at spawn or on a subagent turn', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  const roster = new Map<string, AgentInfo>()
  on('agent.list', () => ({ value: [...roster.values()] }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'ev1' }))
  const status = () => (flightdeck(values).agents as { status: string }[] | undefined)?.[0]?.status
  await $.agent.spawn(spawn('Explore', 'ev1'))
  expect(status()).toBe('running')
  await $.turn.start({ text: '', turnId: 'E1' })
  expect(status()).toBe('stale')
  roster.set('ev1', rosterEntry('ev1', 'running'))
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'E1', reason: 'answer' })
  expect(status()).toBe('running')
  roster.set('ev1', rosterEntry('ev1', 'killed'))
  await $.turn.start({ text: '', turnId: 'E2', agentId: 'ev1' })
  expect(status()).toBe('running')
})

test('the main box shows the mode a main-loop spawn reported with a last: qualifier', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'm1' }))
  await $.agent.spawn({ ...spawn('Explore', 'map it'), permissionMode: 'acceptEdits' })
  await $.agent.spawn({ ...spawn('Explore', 'nested'), permissionMode: 'plan', parentAgentId: 'm1' })
  const ui = await $.ui.mount({ ...pane(120), surface: 'terminal' })
  expect(await ui.find({ text: /last: acceptEdits/ })).toBeDefined()
  await ui.unmount()
})

// The kit raises no engine state.set, so the mode hook is checked live (T20), as the servers hook is.
test("V32: the mode is read from the engine's mode state at start, and a plan-mode attachment row changes nothing", async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  values.set('engine/mode/', { value: 'acceptEdits', version: 1 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('prompt.attachment', (_$, e) => ({ text: e.text }))
  const mode = () => (flightdeck(values).main as { mode?: string } | undefined)?.mode
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  expect(mode()).toBe('acceptEdits')
  await $.prompt.attachment({ type: 'plan_mode', text: 'x', origin: { kind: 'engine' }, detail: { reminder: 'full', planFilePath: '/p.md', hasPlan: false } } as never)
  expect(mode()).toBe('acceptEdits')
})

test("Claude's plan-mode tools set and clear plan mode in the main loop only, and a refused or failed call changes nothing", async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  let answer: object = { result: {}, text: 'ok' }
  on('tool.call', () => answer as never)
  const mode = () => (flightdeck(values).main as { mode?: string } | undefined)?.mode
  let n = 0
  const call = (tool: 'EnterPlanMode' | 'ExitPlanMode', agentId?: string) =>
    $.tool.call({ tool, tool_use_id: `pm${++n}`, agentId, ...(tool === 'ExitPlanMode' ? { plan: 'p' } : {}) } as never)
  await call('EnterPlanMode', 'sub1')
  expect(mode() ?? '').toBe('')
  answer = { deny: 'no' }
  await call('EnterPlanMode')
  expect(mode() ?? '').toBe('')
  answer = { result: {}, text: 'ok' }
  await call('EnterPlanMode')
  expect(mode()).toBe('plan')
  answer = { result: {}, text: 'rejected', isError: true }
  await call('ExitPlanMode')
  expect(mode()).toBe('plan')
  answer = { result: {}, text: 'ok' }
  await call('ExitPlanMode', 'sub1')
  expect(mode()).toBe('plan')
  await call('ExitPlanMode')
  expect(mode()).toBe('')
})

test('session identity is off the pane and exposed on demand via /flightdeck id, hidden across an end', async ($, on) => {
  engine(on)
  stateStoreWithoutRedraw(on)
  const logged: string[] = []
  on('ui.log', (_$, e) => { logged.push(e.text); return { value: undefined } })
  let id = 'session-before'
  on('session.id', () => ({ value: id }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  const ui = await $.ui.mount({ ...pane(120), surface: 'terminal' })
  expect(await ui.find({ text: /session-before/ })).toBeUndefined()
  await ui.unmount()
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text).toBe('Flightdeck session id: session-before')
  await $.session.end({ reason: 'clear', sessionId: id } as never)
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text).toBe('Flightdeck session id: unavailable')
  await $.command.run({ command: 'flightdeck', args: 'audit' } as never)
  expect(logged.some(l => l.includes('session-before'))).toBe(false)
  expect(logged.some(l => l.includes('ended ID 14'))).toBe(true)
  id = 'session-after'
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text).toBe('Flightdeck session id: session-after')
  await $.session.end({ reason: 'resume', sessionId: id } as never)
  id = 'session-before'
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text).toBe('Flightdeck session id: session-before')
})

test('on-demand session identity from /flightdeck id is scrubbed and bounded', async ($, on) => {
  engine(on)
  on('session.id', () => ({ value: `password=hunter2 ${'x'.repeat(100)}` }))
  const res = await $.command.run({ command: 'flightdeck', args: 'id' } as never)
  expect(res.text).toMatch(/^Flightdeck session id: password=\[masked\]/)
  expect(res.text?.includes('hunter2')).toBe(false)
  expect(new RegExp('x{65}').test(res.text ?? '')).toBe(false)
})

test('a fresh session draws cleanly on every surface and width with quiet defaults and no chrome', async ($, on) => {
  engine(on)
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    for (const cols of [40, 48, 54, 66, 109, 110]) {
      const ui = await $.ui.mount({ ...pane(cols), surface })
      expect(await ui.find({ text: /○ idle/ })).toBeDefined()
      expect(await ui.find({ text: /FLIGHTDECK/ })).toBeUndefined()
      expect(await ui.find({ text: /workers ·/ })).toBeUndefined()
      expect(await ui.find({ text: /masked/ })).toBeUndefined()
      // TODO is open in tall and the first tab under tabs; GATE is open or a tab.
      expect(await ui.find({ text: /the model keeps them here/ })).toBeDefined()
      expect(Boolean((await ui.find({ key: 'gate-denied' })) ?? (await ui.find({ key: 'tab-gate' })))).toBe(true)
      await ui.unmount()
    }
  }
})

test('the layout command takes auto, open, tabs and strip, and refuses the retired names', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const run = async (arg: string) => ((await $.command.run({ command: 'flightdeck', args: `layout ${arg}` } as never)) as { text?: string }).text
  for (const old of ['compact', 'wide', 'mini']) expect(await run(old)).toBe('Usage: /flightdeck layout auto|open|tabs|strip')
  for (const now of ['open', 'tabs', 'strip', 'auto'] as const) {
    expect(await run(now)).toBe(`Flightdeck layout: ${now}.`)
    expect((flightdeck(values).view as { layout: string }).layout).toBe(now)
  }
  // open forces tall and strip the strip, whatever the seat (V3).
  await run('strip')
  let ui = await $.ui.mount({ ...pane(110), surface: 'terminal' })
  expect(await ui.find({ key: 'strip-status' })).toBeDefined()
  await ui.unmount()
  await run('open')
  ui = await $.ui.mount({ ...pane(110), surface: 'terminal' })
  expect(await ui.find({ key: 'tab-todo' })).toBeUndefined()
  expect(await ui.find({ text: /the model keeps them here/ })).toBeDefined()
  await ui.unmount()
})

test('inline above the prompt, the pane is the strip of at most 5 rows', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `m${++n}` }))
  on('tool.check', () => ({ decision: 'ask' }))
  await $.turn.start({ text: 'go', turnId: 'M1' })
  for (const d of ['one', 'two', 'three', 'four', 'five']) await $.agent.spawn(spawn('general-purpose', `task ${d}`))
  await $.tool.check({ tool: 'Read', input: { file_path: '/a' }, tool_use_id: 'm-k1' })
  for (const surface of ['terminal', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...pane(80), props: { ...pane(80).props, placement: 'inline' as const }, surface })
    const root = (await ui.drawn()) as { children?: unknown[] }
    expect((root.children ?? []).filter(Boolean).length <= 5).toBe(true)
    expect(await ui.find({ text: /^ {2}\+\d$/ })).toBeDefined()
    expect(await ui.find({ text: /! 1 pending/ })).toBeDefined()
    expect(await ui.find({ text: /session log/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('/clear starts the pane fresh', async ($, on) => {
  engine(on)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'c1' }))
  await $.turn.start({ text: 'go', turnId: 'C1' })
  await $.agent.spawn(spawn('Explore', 'look around'))
  await $.session.end({ reason: 'clear', sessionId: 's' } as never)
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /look around/ })).toBeUndefined()
  await ui.unmount()
})

test('colours come from the theme by default, raw hex only when asked', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  const label = (await ui.findAll({ type: 'Text', text: /^CONTEXT$/ })).find(n => n.props.color !== undefined)
  expect([label?.props.color, label?.props.bold]).toEqual(['claude', true])
  await ui.unmount()
})

test('pastel keeps the fixed dark-terminal colours', { options: { palette: 'pastel' } }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  const label = (await ui.findAll({ type: 'Text', text: /^CONTEXT$/ })).find(n => n.props.color !== undefined)
  expect(label?.props.color).toBe('#7dd3fc')
  await ui.unmount()
})

test("a card press shows that agent's transcript in the main view; pressing it again, or m, returns", async ($, on) => {
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  const asked: unknown[] = []
  on('ui.view', (_$, e) => {
    asked.push(e)
    return { value: {} }
  })
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'tv1' }))
  await $.turn.start({ text: 'go', turnId: 'V1' })
  await $.agent.spawn(spawn('general-purpose', 'Write the parser tests'))
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ key: 'view-main' })).toBeUndefined()
  await ui.press({ key: 'card-tv1' })
  await ui.redraw({ ...pane(64).props, view: { agentId: 'tv1' } })
  expect(await ui.find({ text: /^in main view$/ })).toBeDefined()
  await ui.press({ key: 'card-tv1' })
  await ui.press({ key: 'view-main' })
  expect(asked).toEqual([{ agentId: 'tv1' }, {}, {}])
  await ui.unmount()
})

test('a card Claude Code cannot show opens its summary with the reason, masked; a second press closes it', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'td1' }))
  await $.turn.start({ text: 'go', turnId: 'V2' })
  await $.agent.spawn(spawn('general-purpose', 'Write the parser tests'))
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  await ui.press({ key: 'card-td1' })
  expect(await ui.find({ text: /^not shown: no agent holds the id$/ })).toBeDefined()
  expect(await ui.find({ text: /^Write the parser tests$/ })).toBeDefined()
  await ui.press({ key: 'card-td1' })
  expect(await ui.find({ text: /not shown/ })).toBeUndefined()
  await ui.unmount()
})

const PERSON_NO_RESULT = {
  result: "Error: The user doesn't want to proceed with this tool use.",
  text: "The user doesn't want to proceed with this tool use.",
  isError: true,
}

test('the denied list names who refused each call and offers approve only where it may', async ($, on) => {
  engine(on)
  const verdicts: Record<string, unknown> = {
    r1: { decision: 'deny', rule: 'Bash(rm:*)' },
    h1: { decision: 'deny', hook: 'PreToolUse' },
    p1: { decision: 'deny' },
    a1: { decision: 'ask' },
    s1: { decision: 'ask', rule: 'Bash(git push:*)' },
  }
  on('tool.check', (_$, e) => (verdicts[e.tool_use_id ?? ''] ?? { decision: 'ask' }) as never)
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }))
  on('tool.call', () => PERSON_NO_RESULT as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  for (const id of Object.keys(verdicts)) {
    if (id === 'a1' || id === 's1') await $.tool.call({ tool: 'Bash', command: `${id} x`, tool_use_id: id } as never)
    else await $.tool.check({ tool: 'Bash', input: { command: `${id} x` }, tool_use_id: id })
  }
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /^! 1 approvable · 5 denied$/ })).toBeDefined()
  // GATE needs no hunting (V10): it is open, so the attention row offers no review press.
  expect(await ui.find({ key: 'gate-review' })).toBeUndefined()
  expect(await ui.find({ text: /^rule Bash\(rm:\*\) $/ })).toBeUndefined()
  for (const label of [/^hook PreToolUse $/, /^policy $/, /^refused · you $/]) expect(await ui.find({ text: label }), String(label)).toBeDefined()
  expect((await ui.findAll({ type: 'Button' })).map(b => b.props.key).filter(k => String(k).startsWith('ok-'))).toEqual(['ok-a1'])
  expect((await ui.find({ key: 'ok-a1' }))?.props.hotkey).toBe('a')
  await ui.press({ key: 'ok-a1' })
  await ui.redraw()
  expect(await ui.find({ text: /^approved$/ })).toBeUndefined()
  expect((await ui.find({ key: 'ok-a1' }))?.props).toMatchObject({ label: 'confirm', hotkey: 'a' })
  await ui.press({ key: 'ok-a1' })
  // The status and its use count are two runs, so a narrow row can let the count go (V30).
  expect(await ui.find({ text: /^approved$/ })).toBeDefined()
  expect(await ui.find({ text: /^ · not used yet$/ })).toBeDefined()
  expect((await ui.find({ key: 're-a1' }))?.props.hotkey).toBe('r')
  await $.tool.check({ tool: 'Bash', input: { command: 'a1 x' }, tool_use_id: 'a2' })
  await ui.redraw()
  expect(await ui.find({ text: /^ · used 1×$/ })).toBeDefined()
  expect(await ui.find({ text: /1 approved this session/ })).toBeDefined()
  await ui.press({ key: 're-a1' })
  await ui.redraw()
  expect(await ui.find({ key: 'gate-forget', text: 'forget all' })).toBeDefined()
  await ui.unmount()
})

test('the strip counts a denial with nothing of its subject, within five rows', async ($, on) => {
  engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.check', () => ({ decision: 'deny', rule: 'Bash(password=hunter2)' }))
  await $.tool.check({ tool: 'Bash', input: { command: 'git password=hunter2' }, tool_use_id: 'denied-mini' })
  await $.command.run({ command: 'flightdeck', args: 'layout strip' } as never)
  const ui = await $.ui.mount({ ...pane(80), props: { ...pane(80).props, placement: 'inline' as const }, surface: 'terminal' })
  expect(await ui.find({ text: /^1 denied$/ })).toBeDefined()
  expect(await ui.find({ text: /hunter2|password/ })).toBeUndefined()
  const root = await ui.drawn() as { children?: unknown[] }
  expect((root.children ?? []).filter(Boolean).length <= 5).toBe(true)
  await ui.unmount()
})

test('a refusal recorded under another load reads as expired, with nothing to press', async ($, on) => {
  engine(on)
  on('tool.check', () => ({ decision: 'ask' as const }))
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }))
  on('tool.call', () => PERSON_NO_RESULT as never)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'e1' } as never)
  await $.session.end({ reason: 'other', sessionId: 's' } as never)
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /^expired$/ })).toBeDefined()
  expect(await ui.find({ key: 'ok-e1' })).toBeUndefined()
  await ui.unmount()
})

test('subagents render as unified single-line worker rows and expand on hotkey', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `ag${++n}` }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.turn.start({ text: 'fan out', turnId: 'T1' })
  await $.agent.spawn(spawn('general-purpose', 'Write the parser tests'))
  await $.agent.spawn(spawn('Explore', 'Map the call sites'))
  await $.tool.call({ tool: 'Grep', path: '/repo/tests/hygiene.test.ts', pattern: 'x', agentId: 'ag2', tool_use_id: 'wt1' } as never)

  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /WORKERS {2}2 live/ })).toBeDefined()
  expect(await ui.find({ text: /^1-2 transcript$/ })).toBeDefined()
  expect(await ui.find({ key: 'card-ag1', text: /^Write the parser tests$/ })).toBeDefined()
  expect(await ui.find({ text: /a number opens its transcript/ })).toBeDefined()
  expect(await ui.find({ text: /Grep|hygiene\.test/ })).toBeUndefined()
  await ui.press({ key: 'card-ag2' })
  // The selected worker's one detail row: its type, model, context and tool count (V11).
  await ui.redraw({ ...pane(64).props, view: { agentId: 'ag2' } })
  expect(await ui.find({ text: /^Explore · Sonnet 5\.5 · ctx — · 1 tool$/ })).toBeDefined()
  await ui.unmount()

  await $.agent.spawn(spawn('general-purpose', 'Implement the parser'))
  await $.agent.spawn(spawn('general-purpose', 'Review the parser'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const unifiedUi = await $.ui.mount({ ...pane(64), surface })
    expect(await unifiedUi.find({ text: /WORKERS {2}4 live/ })).toBeDefined()
    expect(await unifiedUi.find({ text: /^1-4 transcript$/ })).toBeDefined()
    expect(await unifiedUi.find({ text: /━/ })).toBeUndefined()
    await unifiedUi.unmount()
  }
})

// The model beneath answers each main-loop step with these server-side tool calls in its result.
const serverUses = (on: On, uses: unknown[]) =>
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], serverToolUses: uses, stopReason: 'end_turn', usage: null } as never
  })
const mainStep = async ($: Engine, turnId: string) => {
  for await (const _ of $.turn.step({ turnId, index: 0, model: 'claude-opus-5-5', messageCount: 1 })) void _
}

test('a server tool named advisor is not tracked: nothing of it is kept, logged or drawn', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  engine(on)
  serverUses(on, [{ id: 'srv5', name: 'advisor', input: { question: 'SERVERSECRET' }, startedAt: 0, endedAt: 1 }])
  await $.turn.start({ text: 'plan it', turnId: 'T5' })
  await mainStep($, 'T5')
  expect(JSON.stringify(flightdeck(values))).not.toMatch(/advis|consult|SERVERSECRET/i)
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /advis|consult/i })).toBeUndefined()
  expect(await ui.find({ key: 'drawer-consults' })).toBeUndefined()
  await ui.unmount()
})

test('a pending ask fills the attention row, and GATE shows its bucket counts and a bucket on demand', async ($, on) => {
  engine(on)
  on('tool.check', (_$, e) => ({ decision: e.tool === 'Read' ? 'allow' : 'ask' }))
  await $.tool.check({ tool: 'Read', input: { file_path: '/a/b.ts' }, tool_use_id: 'k1' })
  await $.tool.check({ tool: 'Bash', input: { command: 'curl -H "Authorization: Bearer abcdefgh12345" api' }, tool_use_id: 'k2' })
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /^! 1 pending$/ })).toBeDefined()
  expect(await ui.find({ key: 'gate-file', text: /^file 1$/ })).toBeDefined()
  expect(await ui.find({ key: 'gate-shell', text: /^shell 1$/ })).toBeDefined()
  await ui.press({ key: 'gate-shell' })
  await ui.redraw()
  expect(await ui.find({ text: /Bash → curl/ })).toBeDefined()
  expect(await ui.find({ text: /abcdefgh12345|Authorization/ })).toBeUndefined()
  await ui.unmount()
})

test('stored advisor options are ignored: the gate hides by panels, and an advisor type is an ordinary worker row', { options: { architectLabel: 'REVIEWER', architectPattern: 'fable-advisor', panels: 'main,architect,agents,log', moments: true, matchDescriptions: true } }, async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-fable-5-1', agentId: `r${++n}` }))
  await $.turn.start({ text: 'review it', turnId: 'T3' })
  await $.agent.spawn(spawn('fable-advisor:fable-advisor', 'final review'))
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ key: 'card-r1' })).toBeDefined()
  expect(await ui.find({ text: /REVIEWER|ADVISOR|advising|consult|inferred/ })).toBeUndefined()
  expect(await ui.find({ text: /permissions/ })).toBeUndefined()
  await ui.unmount()
})

test('completed workers collapse behind [h], while a viewed agent stays pinned so [m] remains accessible', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `w${++n}` }))
  await $.turn.start({ text: 'go', turnId: 'W1' })
  for (const d of ['alpha', 'beta']) await $.agent.spawn(spawn('Explore', `task ${d}`))
  await $.turn.complete({ answer: 'done', durationMs: 2_000, isAborted: false, turnId: 'W1a', agentId: 'w1', reason: 'answer' })
  await $.turn.complete({ answer: 'done', durationMs: 2_000, isAborted: false, turnId: 'W1b', agentId: 'w2', reason: 'answer' })

  const pinned = await $.ui.mount({ ...pane(66), props: { ...pane(66).props, view: { agentId: 'w1' } }, surface: 'terminal' })
  expect(await pinned.find({ key: 'card-w1' })).toBeDefined()
  expect(await pinned.find({ key: 'view-main' })).toBeDefined()
  expect(await pinned.find({ key: 'card-w2' })).toBeUndefined()
  expect(await pinned.find({ key: 'toggle-completed', text: /^1 done ▸$/ })).toBeDefined()
  await pinned.press({ key: 'toggle-completed' })
  await pinned.redraw()
  expect(await pinned.find({ key: 'card-w2' })).toBeDefined()
  await pinned.unmount()
})

test('a finished agent the engine wakes again keeps one card, running again, and the pane still draws', async ($, on) => {
  engine(on)
  const ids = ['r1', 'r2', 'r3', 'r1']
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: ids.shift() }))
  await $.turn.start({ text: 'go', turnId: 'R1' })
  for (const d of ['alpha', 'beta', 'gamma']) await $.agent.spawn(spawn('Explore', `task ${d}`))
  await $.turn.complete({ answer: 'done', durationMs: 5_000, isAborted: false, turnId: 'R2', agentId: 'r1', reason: 'answer' })
  await $.agent.spawn(spawn('Explore', 'task alpha'))
  for (const [cols, placement] of [[40, 'dock'], [70, 'dock'], [80, 'inline']] as const) {
    const ui = await $.ui.mount({ ...pane(cols), props: { ...pane(cols).props, placement }, surface: 'terminal' })
    expect(await ui.find({ text: /task alpha/ })).toBeDefined()
    if (placement === 'dock') {
      expect(await ui.find({ text: /3 live/ })).toBeDefined()
      if (!(await ui.find({ text: /newest last/ }))) {
        await ui.press({ key: 'tab-log' })
        await ui.redraw()
      }
      expect(await ui.find({ text: /woken/ })).toBeDefined()
    }
    await ui.unmount()
  }
})

test("a subagent's hand-back the engine delivers is logged as a fixed label, never its report", async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'gp1' }))
  await $.turn.start({ text: 'go', turnId: 'H10' })
  await $.agent.spawn(spawn('general-purpose', 'count lines'))
  const text = '<agent-message from="gp1">\nThe report follows:\nThere are 42 lines.\n</agent-message>'
  await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'H11' })
  const s = flightdeck(values) as { log: LogLine[] }
  expect(s.log.map(l => [l.who, l.text]).at(-1)).toEqual(['engine', 'message delivered'])
  expect(JSON.stringify(s)).not.toMatch(/42 lines/)
})

test("a typed prompt shaped as a live subagent's hand-back is still its length alone", async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('agent.spawn', () => ({ model: 'claude-fable-5-1', agentId: 'arch1' }))
  await $.turn.start({ text: 'go', turnId: 'H5' })
  await $.agent.spawn(spawn('general-purpose', 'review'))
  const text = '<agent-message from="arch1">\nThe report follows:\n**Password**: hunter2zz\n</agent-message>'
  await $.prompt.submit({ text: text, origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text, turnId: 'H6' })
  const s = flightdeck(values) as { log: LogLine[] }
  expect(s.log.map(l => [l.who, l.text]).at(-1)).toEqual(['you', `new turn · ${[...text].length} chars`])
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /hunter2zz|Password/ })).toBeUndefined()
  await ui.unmount()
})

test('a prompt typed while a turn runs stays typed when the engine delivers a message into that turn', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('agent.spawn', () => ({ model: 'claude-fable-5-1', agentId: 'arch1' }))
  await $.turn.start({ text: 'go', turnId: 'H7' })
  await $.agent.spawn(spawn('general-purpose', 'review'))
  const text = '<agent-message from="arch1">\nThe report follows:\nmy deploy plan for friday\n</agent-message>'
  await $.prompt.submit({ text: text, origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: 'a peer session says hello', origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'H8' })
  const s = flightdeck(values) as { log: LogLine[] }
  expect(s.log.map(l => [l.who, l.text]).at(-1)).toEqual(['you', `new turn · ${[...text].length} chars`])
})

test('a prompt submitted from two sources with the same text is typed', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'same words', origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: 'same words', origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text: 'same words', turnId: 'H9' })
  expect((flightdeck(values).log as LogLine[]).map(l => [l.who, l.text])).toEqual([['you', 'new turn · 10 chars']])
})

const subagentAt = async ($: Engine, on: On) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('agent.spawn', () => ({ model: 'claude-fable-5-1', agentId: 'arch1' }))
  await $.turn.start({ text: 'go', turnId: 'A0' })
  await $.agent.spawn(spawn('general-purpose', 'review'))
  return () => flightdeck(values) as { log: LogLine[] }
}
const archReport = (body: string) => `<agent-message from="arch1">\nThe report follows:\n${body}\n</agent-message>`

test('a prompt once typed stays typed after 32 other submits and an engine delivery of the same text', async ($, on) => {
  const now = await subagentAt($, on)
  const text = archReport('my typed words for friday')
  await $.prompt.submit({ text: text, origin: { kind: 'composer' }, wait: false })
  for (let i = 0; i < 32; i++) await $.prompt.submit({ text: `peer ${i}`, origin: { kind: 'task-notification' }, wait: false })
  await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'A1' })
  expect(now().log.map(l => [l.who, l.text]).at(-1)).toEqual(['you', `new turn · ${[...text].length} chars`])
})

test("an engine delivery's source is read by the one turn it starts", async ($, on) => {
  const now = await subagentAt($, on)
  const text = archReport('ship it')
  await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'A1' })
  await $.turn.start({ text, turnId: 'A2' })
  expect(now().log.slice(-2).map(l => l.who)).toEqual(['engine', 'you'])
})

test('the source map remembers the last 32 engine deliveries', async ($, on) => {
  const now = await subagentAt($, on)
  const kept = archReport('kept advice')
  const dropped = archReport('dropped advice')
  await $.prompt.submit({ text: kept, origin: { kind: 'task-notification' }, wait: false })
  for (let i = 0; i < 31; i++) await $.prompt.submit({ text: `peer ${i}`, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text: kept, turnId: 'A1' })
  await $.prompt.submit({ text: dropped, origin: { kind: 'task-notification' }, wait: false })
  for (let i = 0; i < 32; i++) await $.prompt.submit({ text: `more ${i}`, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text: dropped, turnId: 'A2' })
  expect(now().log.slice(-2).map(l => l.who)).toEqual(['engine', 'you'])
})

test('once 4096 typed texts fill its memory, every later turn reads as typed', async ($, on) => {
  const now = await subagentAt($, on)
  for (let i = 0; i < 4097; i++) await $.prompt.submit({ text: `typed ${i}`, origin: { kind: 'composer' }, wait: false })
  const text = archReport('late advice')
  await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'A1' })
  expect(now().log.at(-1)?.who).toBe('you')
})

test('LOG is open by default with bounded entries, and /flightdeck log hide|show hides and shows it', async ($, on) => {
  engine(on)
  await $.turn.start({ text: 'password=hunter2 rotate the API keys', turnId: 'P1' })
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /newest last · 1 of 1/ })).toBeDefined()
  expect(await ui.find({ text: /^you\s*$/ })).toBeDefined()
  expect(await ui.find({ text: /^new turn · 36 chars$/ })).toBeDefined()
  expect(await ui.find({ text: /hunter2|rotate/ })).toBeUndefined()
  await ui.unmount()

  await $.command.run({ command: 'flightdeck', args: 'log hide' } as never)
  const hiddenUi = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await hiddenUi.find({ text: /newest last/ })).toBeUndefined()
  await hiddenUi.unmount()

  await $.command.run({ command: 'flightdeck', args: 'log show' } as never)
  const shownUi = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await shownUi.find({ text: /^new turn · 36 chars$/ })).toBeDefined()
  await shownUi.unmount()
})

test('a typed prompt that opens with a tag, or holds from="…", is still its length alone', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  const text = '<instructions> db creds from="hunter2pw" ok </instructions>'
  await $.prompt.submit({ text: text, origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text, turnId: 'P2' })
  expect((flightdeck(values).log as LogLine[]).map(l => [l.who, l.text])).toEqual([['you', 'new turn · 59 chars']])
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /instructions|hunter2|from/ })).toBeUndefined()
  await ui.unmount()
})

test('a turn the engine started is logged as a fixed label for its source, never its text', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  const text = '<task-notification from="ab12cd">password=hunter2 done</task-notification>'
  await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
  await $.turn.start({ text, turnId: 'P3' })
  await $.turn.start({ text: 'then this one is typed', turnId: 'P4' })
  expect((flightdeck(values).log as LogLine[]).map(l => [l.who, l.text])).toEqual([
    ['engine', 'message delivered'],
    ['you', 'new turn · 22 chars'],
  ])
})

test('a denied PowerShell call that sets a variable never keeps the value', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  on('tool.check', () => ({ decision: 'deny' as const, reason: 'rule' }))
  await $.tool.check({ tool: 'PowerShell', input: { command: "[Environment]::SetEnvironmentVariable('API_KEY','abc123def456')" }, tool_use_id: 'ps1' })
  expect(leaves(flightdeck(values)).filter(([, text]) => text.includes('abc1'))).toEqual([])
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ text: /abc1/ })).toBeUndefined()
  await ui.unmount()
})

test('a finished card keeps its status and duration, never its answer', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'd1' }))
  await $.turn.start({ text: 'go', turnId: 'D1' })
  await $.agent.spawn(spawn('general-purpose', 'Count the lines'))
  await $.turn.complete({ answer: 'There are 42 lines.', durationMs: 75_000, isAborted: false, turnId: 'D2', agentId: 'd1', reason: 'answer' })
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  await ui.press({ key: 'toggle-completed' })
  await ui.redraw()
  // Done reads as ○, and the elapsed time is the loop's own duration.
  expect(await ui.find({ key: 'card-d1' })).toBeDefined()
  expect(await ui.find({ text: /^1:15$/ })).toBeDefined()
  expect(await ui.find({ text: /42 lines/ })).toBeUndefined()
  await ui.unmount()
})

test('an agent description is masked and cut to 80 characters, its name to 40', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'j1' }))
  await $.turn.start({ text: 'go', turnId: 'J1' })
  await $.agent.spawn({ ...spawn('general-purpose', `deploy eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln ${'x'.repeat(120)}`), name: 'n'.repeat(300) })
  const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  const kept = (flightdeck(values).agents as AgentCard[])[0]!
  expect(kept.description).toMatch(/^deploy \[masked\] x+…$/)
  expect(kept.description.length).toBe(80)
  expect(kept.type.length).toBe(40)
  expect(await ui.find({ key: 'card-j1', text: /^deploy \[masked\] x+…$/ })).toBeDefined()
  await ui.press({ key: 'card-j1' })
  await ui.redraw({ ...pane(64).props, view: { agentId: 'j1' } })
  expect(await ui.find({ text: new RegExp(`^${'n'.repeat(39)}… · Sonnet 5\\.5 · `) })).toBeDefined()
  await ui.unmount()
})

for (const [path, fire] of [
  ['its turn.complete answer', ($: Engine) => $.turn.complete({ answer: 'Rotate ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA first', durationMs: 5, isAborted: false, turnId: 'A2', agentId: 'arc1', reason: 'answer' })],
  [
    'its hand-back turn',
    async ($: Engine) => {
      const text = '<agent-message from="arc1">\nThe report follows:\nRotate ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA first\n</agent-message>'
      await $.prompt.submit({ text: text, origin: { kind: 'task-notification' }, wait: false })
      return $.turn.start({ text, turnId: 'A3' })
    },
  ],
  ['its SubagentHandback call', ($: Engine) => $.tool.call({ tool: 'SubagentHandback', message: 'Rotate ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA first', agentId: 'arc1', tool_use_id: 'h1' } as never)],
] as const) {
  test(`a subagent's report from ${path} is never kept or drawn, an architect's included`, async ($, on) => {
    const values = stateStoreWithoutRedraw(on)
    engine(on)
    on('agent.spawn', () => ({ model: 'claude-fable-5-1', agentId: 'arc1' }))
    on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'review it', turnId: 'A1' })
    await $.agent.spawn(spawn('architect', 'final review'))
    await fire($)
    const ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
    expect(await ui.find({ text: /ghp_|Rotate/ })).toBeUndefined()
    expect(JSON.stringify(flightdeck(values))).not.toMatch(/ghp_|Rotate/)
    await ui.unmount()
  })
}

const SESSION_TEXT_KEYS = ['log', 'agents', 'external', 'gate'] as const

const textFields = (values: Map<string, { value: unknown }>) => {
  const state = flightdeck(values)
  return SESSION_TEXT_KEYS.flatMap(key => leaves(state[key], key)).filter(([, text]) => text !== '')
}
for (const [how, end] of [
  ['/flightdeck reset', ($: Engine) => $.command.run({ command: 'flightdeck', args: 'reset' } as never)],
  ['session.end on resume', ($: Engine) => $.session.end({ reason: 'resume', sessionId: 's' } as never)],
] as const) {
  test(`${how} empties every text field, meta included, and a second run changes nothing`, async ($, on) => {
    const values = stateStoreWithoutRedraw(on)
    engine(on)
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
    on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'z1' }))
    await $.turn.start({ text: 'go', turnId: 'Z1' })
    await $.agent.spawn(spawn('Explore', 'look around'))
    expect(textFields(values).length).toBeGreaterThan(0)
    await $.command.run({ command: 'flightdeck', args: 'layout strip' } as never).catch(() => undefined)
    await end($)
    const once = JSON.stringify(flightdeck(values))
    expect(textFields(values)).toEqual([])
    expect([flightdeck(values).architect, flightdeck(values).roster]).toEqual([null, null])
    expect(flightdeck(values).meta).toEqual({ schemaVersion: 8 })
    expect(flightdeck(values).hygiene).toEqual({ masked: 0, rejected: 0 })
    await end($)
    expect(JSON.stringify(flightdeck(values))).toBe(once)
  })
}

const auditSession = async ($: Engine, on: On) => {
  const values = stateStoreWithoutRedraw(on)
  const logged: string[] = []
  engine(on)
  on('ui.log', (_$, e) => {
    logged.push(e.text)
    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'q1' }))
  await $.turn.start({ text: 'password=hunter2 deploy', turnId: 'Q1' })
  await $.agent.spawn(spawn('general-purpose', 'ship with token=abc123 now'))
  await $.turn.complete({ answer: 'ok', durationMs: 10, isAborted: false, turnId: 'Q1', reason: 'answer' })
  return { values, logged }
}

test('/flightdeck audit lists each stored text field by path and length, never a value, to the person alone', async ($, on) => {
  const { values, logged } = await auditSession($, on)
  const answer = await $.command.run({ command: 'flightdeck', args: 'audit' } as never)
  expect(answer.text).toBeUndefined()
  const masked = (flightdeck(values).hygiene as { masked: number }).masked
  expect(masked).toBe(1)
  expect(logged).toEqual([
    `flightdeck audit · 6 stored text fields · ${masked} masked · lengths in UTF-16 units`,
    'log: 0.who 3, 0.text 19, 1.who 12, 1.text 25',
    'agents: 0.type 15, 0.description 28',
  ])
  for (const row of logged) for (const value of ['\n', 'ship with', 'token=', '[masked]', 'new turn', 'general-purpose']) expect(row).not.toContain(value)
})

test('/flightdeck audit after /flightdeck reset reports 0 stored text fields', async ($, on) => {
  const { logged } = await auditSession($, on)
  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  await $.command.run({ command: 'flightdeck', args: 'audit' } as never)
  expect(logged).toEqual(['flightdeck audit · 0 stored text fields · 0 masked · lengths in UTF-16 units'])
})

for (const placement of ['dock', 'inline'] as const) {
  test(`the ${placement} pane shows the nonzero masked count the audit reports`, async ($, on) => {
    const { values } = await auditSession($, on)
    const ui = await $.ui.mount({ ...pane(80), props: { ...pane(80).props, placement }, surface: 'terminal' })
    const masked = (flightdeck(values).hygiene as { masked: number }).masked
    expect(await ui.find({ text: `${masked} masked` })).toBeDefined()
    await ui.unmount()
  })
}

test('a count of one reads singular, and the desktop draws the same text lanes with no SVG timeline', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `s${++n}` }))
  on('tool.check', () => ({ decision: 'allow' }))
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } as never
  })
  await $.turn.start({ text: 'go', turnId: 'S1' })
  await $.agent.spawn(spawn('general-purpose', 'only one'))
  await $.tool.check({ tool: 'Read', input: { file_path: '/a' }, tool_use_id: 's-k1' })
  for await (const _ of $.turn.step({ turnId: 'S1', index: 0, messageCount: 1, agentId: 's1', model: 'claude-sonnet-5-5' }));
  const dock = await $.ui.mount({ ...pane(64), surface: 'desktop' })
  expect(await dock.find({ key: 'gate-file', text: /^file 1$/ })).toBeDefined()
  expect(await dock.find({ text: /^1 transcript$/ })).toBeDefined()
  expect(await dock.find({ key: 'card-s1' })).toBeDefined()
  expect(await dock.find({ type: 'Svg' })).toBeUndefined()
  await dock.unmount()
  for (const d of ['two', 'three', 'four']) await $.agent.spawn(spawn('general-purpose', d))
  const mini = await $.ui.mount({ ...pane(80), props: { ...pane(80).props, placement: 'inline' as const }, surface: 'terminal' })
  expect(await mini.find({ key: 'strip-work' })).toBeDefined()
  expect(await mini.find({ text: /^ {2}\+\d$/ })).toBeDefined()
  await mini.unmount()
})

test('each rate-limit window shows its percentage, a warn bar from 80 percent, and its reset time even at 40 columns', async ($, on) => {
  engine(on)
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  const at = (ms: number) => new Date(ms).toISOString()
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 84, resetsAt: at(3 * 3_600_000 + 10 * 60_000) },
      { kind: 'seven_day', percentUsed: 3, resetsAt: at(4 * 86_400_000 + 2 * 3_600_000) },
    ],
    changed: ['rateLimits'],
  })
  for (const cols of [40, 48, 54, 66, 109, 110]) {
    const ui = await $.ui.mount({ ...pane(cols), surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /^84%$/ })).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /^█+$/ })).some(n => n.props.color === 'error'), `cols=${cols}`).toBe(true)
    expect(await ui.find({ type: 'Text', text: /3h10m$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^3%$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /4d2h$/ })).toBeDefined()
    await ui.unmount()
  }
})

test('CACHE shows last-request reuse without low-percentage alarms, a dash for meaningless usage, and no ttft', async ($, on) => {
  engine(on)
  let nextUsage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; model: string } | null = {
    input_tokens: 10,
    output_tokens: 120,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    model: 'claude-opus-5-5',
  }
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text' as const, index: 0, text: 'hello' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: nextUsage }
    return { turnId: e.turnId, index: e.index, answer: 'hello', toolUses: [], stopReason: 'end_turn' as const, usage: nextUsage }
  })
  const runStep = async (idx: number) => {
    const s = $.turn.step({ turnId: 'S1', index: idx, model: 'claude-opus-5-5', messageCount: 1 })
    for await (const _ of s) void _
    await s.result
  }

  await runStep(0)
  let ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^ hit$/ })).toBeUndefined()
  expect(await ui.find({ text: /ttft/ })).toBeUndefined()
  await ui.unmount()

  nextUsage = { input_tokens: 8_000, output_tokens: 50, cache_read_input_tokens: 92_000, cache_creation_input_tokens: 0, model: 'claude-opus-5-5' }
  await runStep(1)
  ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  const hi = await ui.find({ type: 'Text', text: /^92%$/ })
  expect(hi?.props.color).toBe('text')
  expect(await ui.find({ text: /read 92k/ })).toBeDefined()
  expect(await ui.find({ text: /new 8k/ })).toBeDefined()
  await ui.unmount()

  nextUsage = { input_tokens: 8_200, output_tokens: 50, cache_read_input_tokens: 1_800, cache_creation_input_tokens: 0, model: 'claude-opus-5-5' }
  await runStep(2)
  ui = await $.ui.mount({ ...pane(40), surface: 'terminal' })
  const lo = await ui.find({ type: 'Text', text: /^18%$/ })
  expect(lo?.props.color).toBe('text')
  await ui.unmount()

  nextUsage = null
  await runStep(3)
  ui = await $.ui.mount({ ...pane(64), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^ hit$/ })).toBeUndefined()
  await ui.unmount()
})

test('zero duplicate hotkeys across all mounted buttons in every drawer and layout state', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', (_$, e) => ({ model: 'claude-sonnet-5-5', agentId: e.subagentType === 'architect' ? 'ar1' : `hk${++n}` }))
  on('tool.check', () => ({ decision: 'ask' as const }))
  on('tool.call', () => PERSON_NO_RESULT as never)

  await $.turn.start({ text: 'work', turnId: 'HK1' })
  await $.agent.spawn(spawn('general-purpose', 'live worker'))
  await $.agent.spawn(spawn('Explore', 'done worker'))
  await $.turn.complete({ answer: 'ok', durationMs: 500, isAborted: false, turnId: 'HK2', agentId: 'hk2', reason: 'answer' })
  await $.agent.spawn(spawn('architect', 'advise'))
  await $.turn.complete({ answer: 'Keep hotkeys disjoint', durationMs: 200, isAborted: false, turnId: 'HK3', agentId: 'ar1', reason: 'answer' })
  await $.tool.check({ tool: 'Bash', input: { command: 'git status' }, tool_use_id: 'hk-ref1' })
  await $.tool.call({ tool: 'Bash', command: 'git status', tool_use_id: 'hk-ref1' } as never)
  await $.tool.check({ tool: 'Bash', input: { command: 'git diff' }, tool_use_id: 'hk-ref2' })
  await $.tool.call({ tool: 'Bash', command: 'git diff', tool_use_id: 'hk-ref2' } as never)

  const assertUniqueHotkeys = async (ui: { findAll: (q: { type: 'Button' }) => Promise<{ props: Record<string, unknown> }[]> }, label: string) => {
    const buttons = await ui.findAll({ type: 'Button' })
    const hotkeys = buttons.map(b => b.props.hotkey).filter((h): h is string => typeof h === 'string')
    expect(new Set(hotkeys).size, `${label}: duplicate hotkeys in [${hotkeys.join(', ')}]`).toBe(hotkeys.length)
  }

  for (const [cols, rows, focused] of [[40, 24, false], [48, 20, true], [54, 24, false], [66, 24, true], [109, 24, true], [110, 24, true]] as const) {
    const ui = await $.ui.mount({
      ...pane(cols),
      props: { ...pane(cols).props, isFocused: focused, scroll: { offset: 0, bodyRows: rows }, view: { agentId: 'hk1' } },
      surface: 'terminal',
    })
    await assertUniqueHotkeys(ui, `${cols}x${rows} collapsed`)
    if (await ui.find({ key: 'gate-review' })) {
      await ui.press({ key: 'gate-review' })
      await ui.redraw()
      await assertUniqueHotkeys(ui, `${cols}x${rows} gate-denied`)
    }
    if (await ui.find({ key: 'ok-hk-ref2' })) {
      await ui.press({ key: 'ok-hk-ref2' })
      await ui.redraw()
      await ui.press({ key: 'ok-hk-ref2' })
      await ui.redraw()
      await assertUniqueHotkeys(ui, `${cols}x${rows} approve+retry+forget`)
    }
    for (const tab of ['tab-todo', 'tab-gate', 'tab-agents', 'tab-use', 'tab-log']) {
      if (!(await ui.find({ key: tab }))) continue
      await ui.press({ key: tab })
      await ui.redraw()
      await assertUniqueHotkeys(ui, `${cols}x${rows} ${tab}`)
    }
    if (await ui.find({ key: 'toggle-completed' })) {
      await ui.press({ key: 'toggle-completed' })
      await ui.redraw()
    }
    await assertUniqueHotkeys(ui, `${cols}x${rows} all drawers open`)
    await ui.unmount()
  }
})

test('live external worker stays visible ahead of nine failed external launches under the cap', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  engine(on)
  const failed = Array.from({ length: 9 }, (_, i) => ({
    kind: 'external' as const,
    id: scrub(`fail${i}`, 64).text,
    taskId: null,
    provider: 'pi' as const,
    status: 'failed' as const,
    sequence: i + 1,
    startedAt: i + 1,
    endedAt: i + 2,
  }))
  const live = {
    kind: 'external' as const,
    id: scrub('live0', 64).text,
    taskId: null,
    provider: 'codex' as const,
    status: 'running' as const,
    sequence: 10,
    startedAt: 20,
    endedAt: null,
  }
  values.set('flightdeck/external/', { value: { cards: [...failed, live], notices: [] }, version: 1 })
  const ui = await $.ui.mount({ ...pane(66), surface: 'terminal' })
  expect(await ui.find({ text: /1 live · 9 review/ })).toBeDefined()
  // Ten rows past a cap of eight: the live one is the first row, six failed follow, three fold.
  const rows = leaves(await ui.drawn()).map(([, t]) => t).filter(t => /external (codex|pi) · /.test(t))
  expect(rows.length).toBe(7)
  expect(rows[0]).toMatch(/^external codex · running/)
  expect(await ui.find({ text: /^ {2}\+3 more$/ })).toBeDefined()
  await ui.unmount()
})

test('the top block leads, the configured panels follow it, and the gate and log commands say the inline strip leaves them out', { options: { panels: 'agents,main' } }, async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'ord1' }))
  await $.agent.spawn(spawn('Explore', 'ordered worker'))
  const logReply = await $.command.run({ command: 'flightdeck', args: 'log show' } as never)
  expect(logReply.text).toMatch(/strip draws only the newest LOG line/)
  const gateReply = await $.command.run({ command: 'flightdeck', args: 'gate show' } as never)
  expect(gateReply.text).toMatch(/strip draws GATE as counts only/)
  const ui = await $.ui.mount({ ...pane(66), surface: 'terminal' })
  const texts = leaves(await ui.drawn()).map(([, t]) => t)
  const workersIdx = texts.findIndex(t => t.includes('1 live'))
  const mainIdx = texts.findIndex(t => t.includes('idle'))
  expect(mainIdx).toBeGreaterThanOrEqual(0)
  expect(workersIdx).toBeGreaterThan(mainIdx)
  await ui.unmount()
})

test('V32: a spawn that resolves after plan mode starts does not write its older mode over plan', async ($, on) => {
  engine(on)
  const values = stateStoreWithoutRedraw(on)
  let release = () => {}
  const held = new Promise<void>(r => {
    release = r
  })
  on('agent.spawn', async () => {
    await held
    return { model: 'claude-sonnet-5-5', agentId: 'race1' }
  })
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
  const mode = () => (flightdeck(values).main as { mode?: string } | undefined)?.mode
  // The spawn carries the mode it started in; plan mode begins while it is still starting.
  const pending = $.agent.spawn({ ...spawn('Explore', 'slow start'), permissionMode: 'default' } as never)
  await $.tool.call({ tool: 'EnterPlanMode', tool_use_id: 'pm-race' } as never)
  expect(mode()).toBe('plan')
  release()
  await pending
  expect(mode()).toBe('plan')
})
