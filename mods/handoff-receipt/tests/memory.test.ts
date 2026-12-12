import { describe, expect, test } from 'claude-code/testing'

import { originLabel, type Label } from '../core/label'
import { isMemoryPath, memoryWriteLabel, memoryWriteTarget, MemoryIndex, recallLabel, Window, type MemoryEnv } from '../core/memory'

const NO = (reason: string) => ({ not_observable: reason })
const web: Label = { origin: 'web', integrity: 'untrusted', conf: 'public' }
const secret: Label = { origin: 'repo', integrity: 'trusted', conf: 'secret' }
const person = originLabel('person')
const child = originLabel('subagent')

describe('Window taint (V19)', () => {
  test('empty window is trusted and private', () => {
    expect(new Window().taint()).toEqual({ integrity: 'trusted', conf: 'private', via: [] })
  })
  test('one untrusted segment taints the window and is named in via', () => {
    const w = new Window()
    w.add('msg:1', person)
    w.add('tool:a', web)
    w.add('msg:2', person)
    expect(w.taint()).toEqual({ integrity: 'untrusted', conf: 'private', via: ['tool:a'] })
  })
  test('conf takes the highest level; via adds the secret refs', () => {
    const w = new Window()
    w.add('tool:a', web)
    w.add('tool:b', secret)
    w.add('tool:c', web)
    expect(w.taint()).toEqual({ integrity: 'untrusted', conf: 'secret', via: ['tool:a', 'tool:c', 'tool:b'] })
    expect(w.untrusted()).toEqual(['tool:a', 'tool:c'])
    expect(w.secret()).toEqual(['tool:b'])
  })
  test('untrusted outranks not observable; not observable outranks trusted', () => {
    const w = new Window()
    w.add('tool:x', child)
    expect(w.taint()).toEqual({ integrity: NO('subagent result'), conf: 'private', via: ['tool:x'] })
    w.add('tool:a', web)
    expect(w.taint().integrity).toBe('untrusted')
    expect(w.taint().via).toEqual(['tool:a'])
  })
  test('public alone stays private: the window default', () => {
    const w = new Window()
    w.add('tool:a', { ...web, integrity: 'trusted' })
    expect(w.taint()).toEqual({ integrity: 'trusted', conf: 'private', via: [] })
  })
  test('removing the untrusted segments (paging) cleans the window', () => {
    const w = new Window()
    w.add('msg:1', person)
    w.add('tool:a', web)
    w.remove('tool:a')
    expect(w.taint()).toEqual({ integrity: 'trusted', conf: 'private', via: [] })
  })
  test('a full assembly after compaction replaces the window', () => {
    const w = new Window()
    w.add('tool:a', web)
    w.reset([{ ref: 'msg:summary', label: originLabel('model') }, { ref: 'msg:9', label: person }])
    expect(w.size).toBe(2)
    expect(w.taint().integrity).toBe('trusted')
  })
  test('a rewrite of a ref keeps its first label (V21)', () => {
    const w = new Window()
    w.add('tool:a', web)
    w.add('tool:a', person)
    expect(w.taint().integrity).toBe('untrusted')
  })
  test('memory write label carries the window taint with origin model', () => {
    const w = new Window()
    w.add('tool:a', web)
    w.add('tool:b', secret)
    expect(memoryWriteLabel(w)).toEqual({ label: { origin: 'model', integrity: 'untrusted', conf: 'secret' }, via: ['tool:a', 'tool:b'] })
  })
})

describe('memory paths (V19)', () => {
  const m: MemoryEnv = { home: '/Users/me', vars: { CLAUDE_CONFIG_DIR: '~/alt-claude' }, memoryPaths: ['~/notes/agent-memory', '/srv/mem.md'] }
  test('harness memory dirs under every config root, CCS instances included', () => {
    expect(isMemoryPath('/Users/me/.claude/projects/-Users-me-p/memory/MEMORY.md', m)).toBe(true)
    expect(isMemoryPath('/Users/me/.ccs/instances/work/projects/-Users-me-p/memory/fact.md', m)).toBe(true)
    expect(isMemoryPath('/Users/me/alt-claude/projects/x/memory/a.md', m)).toBe(true)
    expect(isMemoryPath('/Users/me/.ccs/instances/work/projects/-Users-me-p/transcript.jsonl', m)).toBe(false)
    expect(isMemoryPath('/Users/me/.ccs/instances/a/b/projects/x/memory/a.md', m)).toBe(false)
    expect(isMemoryPath('/Users/me/code/projects/x/memory/a.md', m)).toBe(false)
  })
  test('instruction files anywhere', () => {
    expect(isMemoryPath('/Users/me/code/app/CLAUDE.md', m)).toBe(true)
    expect(isMemoryPath('/Users/me/code/app/sub/AGENTS.md', m)).toBe(true)
    expect(isMemoryPath('/Users/me/code/app/README.md', m)).toBe(false)
  })
  test('memory_paths, files and folders', () => {
    expect(isMemoryPath('/Users/me/notes/agent-memory/x.md', m)).toBe(true)
    expect(isMemoryPath('/srv/mem.md', m)).toBe(true)
    expect(isMemoryPath('/srv/mem.md.bak', m)).toBe(false)
  })
  test('file tools only; bash is a command string, not a write', () => {
    const cwd = '/Users/me/code/app'
    expect(memoryWriteTarget('Write', { file_path: 'CLAUDE.md', content: 'x' }, cwd, m)).toBe('/Users/me/code/app/CLAUDE.md')
    expect(memoryWriteTarget('Edit', { file_path: '/Users/me/.claude/projects/p/memory/a.md' }, cwd, m)).toBe('/Users/me/.claude/projects/p/memory/a.md')
    expect(memoryWriteTarget('MultiEdit', { file_path: 'AGENTS.md' }, cwd, m)).toBe('/Users/me/code/app/AGENTS.md')
    expect(memoryWriteTarget('NotebookEdit', { notebook_path: '/Users/me/notes/agent-memory/n.ipynb' }, cwd, m)).toBe('/Users/me/notes/agent-memory/n.ipynb')
    expect(memoryWriteTarget('write', { path: '~/notes/agent-memory/y.md' }, cwd, m)).toBe('/Users/me/notes/agent-memory/y.md')
    expect(memoryWriteTarget('edit', { path: 'src/a.ts' }, cwd, m)).toBeUndefined()
    expect(memoryWriteTarget('Read', { file_path: 'CLAUDE.md' }, cwd, m)).toBeUndefined()
    expect(memoryWriteTarget('Bash', { command: 'echo x >> CLAUDE.md' }, cwd, m)).toBeUndefined()
  })
})

describe('recall matching (V20)', () => {
  const writeReceipt = (seq: number, at: string, hash: string, label: Label, chain = 'c1') =>
    ({ v: 1, chain, seq, at, handoff: 'memory write', out: [{ ref: 'file:/m.md', hash, label }] })
  const tainted: Label = { origin: 'model', integrity: 'untrusted', conf: 'secret' }
  const clean: Label = { origin: 'model', integrity: 'trusted', conf: 'private' }

  test('a matching write gives its integrity and conf with origin memory', () => {
    const idx = new MemoryIndex().add([writeReceipt(3, '2026-12-11T00:00:03Z', 'h1', tainted)])
    const r = recallLabel(idx, 'h1')
    expect(r.label).toEqual({ origin: 'memory', integrity: 'untrusted', conf: 'secret' })
    expect(r.write).toMatchObject({ chain: 'c1', seq: 3, ref: 'file:/m.md' })
  })
  test('no matching write: integrity not observable', () => {
    const idx = new MemoryIndex().add([writeReceipt(3, '2026-12-11T00:00:03Z', 'h1', tainted)])
    expect(recallLabel(idx, 'h-edited')).toEqual({ label: { origin: 'memory', integrity: NO('no matching memory write'), conf: 'private' } })
  })
  test('the same text written twice: the newest earlier write wins', () => {
    const idx = new MemoryIndex().add([
      writeReceipt(1, '2026-12-11T00:00:01Z', 'h', tainted),
      writeReceipt(5, '2026-12-11T00:00:05Z', 'h', clean),
      writeReceipt(2, '2026-12-11T00:00:09Z', 'h', tainted, 'c2'),
    ])
    expect(recallLabel(idx, 'h', '2026-12-11T00:00:06Z').write).toMatchObject({ chain: 'c1', seq: 5 })
    expect(recallLabel(idx, 'h', '2026-12-11T00:00:06Z').label.integrity).toBe('trusted')
    expect(recallLabel(idx, 'h', '2026-12-11T00:00:02Z').write).toMatchObject({ seq: 1 })
    expect(recallLabel(idx, 'h').write).toMatchObject({ chain: 'c2' })
    expect(recallLabel(idx, 'h', '2026-12-11T00:00:00Z').write).toBeUndefined()
  })
  test('times compare as instants, not text: mixed precision', () => {
    const idx = new MemoryIndex().add([
      writeReceipt(1, '2026-12-11T00:00:01Z', 'h', clean),
      writeReceipt(2, '2026-12-11T00:00:01.500Z', 'h', tainted),
    ])
    expect(recallLabel(idx, 'h').write).toMatchObject({ seq: 2 })
    expect(recallLabel(idx, 'h', '2026-12-11T00:00:01.200Z').write).toMatchObject({ seq: 1 })
  })
  test('other receipts and malformed segments are ignored', () => {
    const idx = new MemoryIndex().add([
      { chain: 'c1', seq: 1, at: 'a', handoff: 'observation', out: [{ ref: 'tool:x', hash: 'h', label: clean }] },
      { chain: 'c1', seq: 2, at: 'b', handoff: 'memory write', out: [{ ref: 'file:/m', hash: 'h' }, null, 'x'] },
      { chain: 'c1', seq: 3, at: 'c', handoff: 'memory write' },
    ])
    expect(recallLabel(idx, 'h').write).toBeUndefined()
  })
})
