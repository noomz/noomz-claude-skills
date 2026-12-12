import { describe, expect, mock, test } from 'claude-code/testing'

import { fsPort, type FsHost } from '../adapter/fs-port'

type Kind = 'file' | 'dir' | 'other'

/** A tree of path -> kind. A link (other) at a folder path would be followed by a real list, so listing one fails the test. */
function fake(tree: Record<string, Kind>) {
  const nodes = new Map(Object.entries(tree))
  const removed: string[] = []
  const listed: string[] = []
  const kids = (p: string) => [...nodes].filter(([k]) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'))
  const host: FsHost = {
    fs: {
      read: async () => { throw new Error('unused') },
      write: async () => undefined,
      exists: async p => nodes.has(p),
      list: async (p = '') => {
        listed.push(p)
        if (nodes.get(p) === 'other') throw new Error('listed through a link: ' + p)
        if (nodes.get(p) !== 'dir') throw new Error('ENOENT ' + p)
        return kids(p).map(([k, kind]) => ({ name: k.slice(p.length + 1), kind }))
      },
      remove: async p => {
        if (!nodes.has(p)) throw new Error('ENOENT ' + p)
        if (kids(p).length) throw new Error('ENOTEMPTY ' + p)
        nodes.delete(p)
        removed.push(p)
      },
    },
  }
  return { host, nodes, removed, listed }
}

const TREE: Record<string, Kind> = {
  '/st': 'dir',
  '/st/claude-code': 'dir',
  '/st/claude-code/old': 'dir',
  '/st/claude-code/old/c1': 'dir',
  '/st/claude-code/old/c1/0-0-a.jsonl': 'file',
  '/st/claude-code/old/c1/head.json': 'file',
  '/st/claude-code/old/link': 'other',
  '/st/claude-code/keep': 'dir',
  '/home': 'dir',
  '/home/notes': 'dir',
  '/home/notes/x.md': 'file',
}

describe('fsPort remove (V28, C8)', () => {
  test('removes a tree depth-first through $.fs, a link as itself, and nothing outside it', async () => {
    const { host, nodes, removed, listed } = fake(TREE)
    await fsPort(host).remove('/st/claude-code/old/')
    expect(removed).toEqual([
      '/st/claude-code/old/c1/0-0-a.jsonl',
      '/st/claude-code/old/c1/head.json',
      '/st/claude-code/old/c1',
      '/st/claude-code/old/link',
      '/st/claude-code/old',
    ])
    expect(listed).not.toContain('/st/claude-code/old/link')
    expect([...nodes.keys()].sort()).toEqual(['/home', '/home/notes', '/home/notes/x.md', '/st', '/st/claude-code', '/st/claude-code/keep'])
  })

  test('a session folder that is itself a link is removed as the link; its target stays', async () => {
    const { host, nodes, removed } = fake({ ...TREE, '/st/claude-code/linked': 'other' })
    await fsPort(host).remove('/st/claude-code/linked')
    expect(removed).toEqual(['/st/claude-code/linked'])
    expect(nodes.has('/home/notes/x.md')).toBe(true)
  })

  test('a missing path or a missing parent is a no-op, as rm -rf was', async () => {
    const { host, removed } = fake(TREE)
    await fsPort(host).remove('/st/claude-code/none')
    await fsPort(host).remove('/nowhere/at/all')
    expect(removed).toEqual([])
  })

  test('a failing remove rejects, so prune keeps the folder', async () => {
    const { host } = fake(TREE)
    host.fs.remove = async () => { throw new Error('EBUSY') }
    await expect(fsPort(host).remove('/st/claude-code/old')).rejects.toThrow('EBUSY')
  })

  test('through the engine: session start prunes an old session folder with fs.remove and never calls process.run', async ($, on) => {
    const HOME = '/home/p'
    const ROOT = HOME + '/.local/state/handoff-receipt'
    const OLD = ROOT + '/claude-code/old'
    mock.env(on, { HOME })
    mock.clock(on, { now: Date.parse('2026-12-11T00:00:00Z') })
    const files = new Map<string, string>([
      [OLD + '/c0ffee/0-0-aa.jsonl', JSON.stringify({ at: '2026-01-01T00:00:00Z' }) + '\n'],
      [OLD + '/c0ffee/head.json', JSON.stringify({ beat: Date.parse('2026-01-01T00:00:00Z') })],
    ])
    const dirs = new Set<string>([OLD, OLD + '/c0ffee'])
    const removed: string[] = []
    const runs: unknown[] = []
    const v = (value: unknown) => ({ value }) as never
    const under = (p: string) => [...files.keys(), ...dirs].filter(k => k.startsWith(p + '/'))
    on('fs.write', (_$, e) => (files.set(e.path, e.text), v(undefined)))
    on('fs.read', (_$, e) => { const t = files.get(e.path); return t === undefined ? ({ deny: 'ENOENT' }) as never : v(t) })
    on('fs.exists', (_$, e) => v(files.has(e.path) || dirs.has(e.path) || under(e.path).length > 0))
    on('fs.list', (_$, e) => {
      const pre = e.path.replace(/\/+$/, '') + '/'
      const names = [...new Set(under(pre.slice(0, -1)).map(k => k.slice(pre.length).split('/')[0]!))]
      if (!names.length && !dirs.has(pre.slice(0, -1))) return ({ deny: 'ENOENT' }) as never
      return v(names.map(name => ({ name, kind: files.has(pre + name) ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false })))
    })
    on('fs.remove', (_$, e) => {
      if (files.delete(e.path)) return (removed.push(e.path), v(undefined))
      if (under(e.path).length) return ({ deny: 'ENOTEMPTY' }) as never
      if (!dirs.delete(e.path)) return ({ deny: 'ENOENT' }) as never
      return (removed.push(e.path), v(undefined))
    })
    on('process.run', (_$, e) => (runs.push((e as { argv: unknown }).argv), ({ deny: 'process.run is not allowed' }) as never))
    on('session.id', () => v('S1'))
    on('session.root', () => v('/ws'))
    on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
    on('classic.SessionStart', () => ({}) as never)
    on('command.register', (_$, e) => v({ command: e.name }))
    await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
    await $.classic.SessionStart({ source: 'startup', session_id: 'S1' })
    for (let i = 0; i < 3000 && !removed.includes(OLD); i++) await new Promise(r => (globalThis as unknown as { setTimeout: (f: (v: unknown) => void, ms: number) => void }).setTimeout(r, 1))
    expect(removed).toEqual([OLD + '/c0ffee/0-0-aa.jsonl', OLD + '/c0ffee/head.json', OLD + '/c0ffee', OLD])
    expect(runs).toEqual([])
  })
})
