import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CREDENTIAL_DIRS, CREDENTIAL_FILES } from '../core/label'
import { ENV_NAMES } from '../hooks/register'

const HOME = '/home/p'
const ROOT = HOME + '/.local/state/handoff-receipt'

/** Serves $.fs and $.process beneath the plugin from a map; `hang` holds every write forever. */
function disk(on: On, o: { hang?: boolean } = {}) {
  const files = new Map<string, string>()
  const v = (value: unknown) => ({ value }) as never
  on('fs.write', (_$, e) => (o.hang ? new Promise<never>(() => {}) : (files.set(e.path, e.text), v(undefined))) as never)
  on('fs.read', (_$, e) => { const t = files.get(e.path); return t === undefined ? ({ deny: 'ENOENT' }) as never : v(t) })
  on('fs.exists', (_$, e) => v(files.has(e.path) || [...files.keys()].some(k => k.startsWith(e.path + '/'))))
  on('fs.list', (_$, e) => {
    const pre = e.path.replace(/\/+$/, '') + '/'
    const names = [...new Set([...files.keys()].filter(k => k.startsWith(pre)).map(k => k.slice(pre.length).split('/')[0]!))]
    return names.length ? v(names.map(name => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false }))) : ({ deny: 'ENOENT' }) as never
  })
  on('process.run', () => v({ exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }))
  on('session.id', () => v('S1'))
  on('session.root', () => v('/ws'))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('classic.PostToolUse', () => ({}) as never)
  return files
}

const settle = async (files: Map<string, string>, n: number) => {
  for (let i = 0; i < 5000; i++) {
    const lines = [...files].filter(([k]) => k.endsWith('.jsonl')).flatMap(([, v]) => v.trim().split('\n'))
    if (lines.length >= n) return lines.map(l => JSON.parse(l)).sort((a, b) => a.seq - b.seq)
    await new Promise(r => (globalThis as unknown as { setTimeout: (f: (v: unknown) => void, ms: number) => void }).setTimeout(r, 1))
  }
  throw new Error('receipts did not land')
}

describe('hooks/register.ts through the engine (V32, V1)', () => {
  test('the env it reads covers every credential location the labels check (V18)', () => {
    for (const n of [...CREDENTIAL_FILES, ...CREDENTIAL_DIRS, 'HOME', 'XDG_STATE_HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID']) expect(ENV_NAMES as readonly string[]).toContain(n)
  })

  test('a session start, a prompt row and a tool call land as receipts under the state root', async ($, on) => {
    mock.env(on, { HOME })
    mock.clock(on, { now: Date.parse('2026-12-11T00:00:00Z') })
    const files = disk(on)
    on('tool.call', () => ({ result: 'file list' }) as never)
    await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
    await $.classic.SessionStart({ source: 'startup', session_id: 'S1' })
    await $.session.append({ message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'hi' }] }, door: 'prompt', origin: { kind: 'composer' }, uuid: 'u1' } as never)
    await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'tu1' } as never)
    const rs = await settle(files, 4)
    expect([...files.keys()].every(k => k.startsWith(ROOT + '/claude-code/S1/'))).toBe(true)
    // No classic PostToolUse: the observation comes from the tool.call result itself.
    expect(rs.map(r => r.handoff)).toEqual(['session', 'observation', 'action', 'observation'])
    expect(rs[2].in[0].ref).toBe('tool:tu1')
    expect(rs[3].out[0].ref).toBe('tool:tu1')
    expect(rs[2].snapshot.transcript).toBe('u1')
  })

  test('a write that never answers delays no hook', async ($, on) => {
    mock.env(on, { HOME })
    mock.clock(on, { now: 0 })
    disk(on, { hang: true })
    on('tool.call', () => ({ result: 'ok' }) as never)
    await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
    await $.classic.SessionStart({ source: 'startup', session_id: 'S1' })
    for (let i = 0; i < 20; i++) {
      const r = await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'x' + i } as never)
      expect((r as { result?: unknown }).result).toBe('ok')
    }
  })
})
