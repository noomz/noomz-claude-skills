// StoragePort over the mod's `$` (I.port, C5): reads, lists, writes and removes
// through `$.fs` only. It never starts a process (C8, V28).

import type { StoragePort } from '../core/port'

type Entry = { name: string; kind: 'file' | 'dir' | 'other' }

/** The part of `$` the port uses, so tests can hand in a fake. */
export type FsHost = {
  fs: {
    read: (path: string) => Promise<string>
    write: (path: string, data: string) => Promise<unknown>
    list: (path?: string) => Promise<readonly Entry[]>
    exists: (path: string) => Promise<boolean>
    remove: (path: string) => Promise<unknown>
  }
}

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/'
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)

export function fsPort($: FsHost): StoragePort {
  // Depth-first: a file or link (kind other) goes as itself, so a link's target is never entered;
  // a folder goes after its contents. A failing remove rejects (prune keeps the folder).
  async function removeEntry(path: string, kind: Entry['kind']): Promise<void> {
    if (kind === 'dir') {
      for (const e of await $.fs.list(path)) await removeEntry(path + '/' + e.name, e.kind)
    }
    await $.fs.remove(path)
  }

  return {
    async list(dir) {
      try { return (await $.fs.list(dir)).map(e => e.name).sort() } catch { return [] }
    },
    async read(path) {
      try { return await $.fs.read(path) } catch {
        // A missing file is undefined; any other failure rejects (the caller decides).
        if (!(await $.fs.exists(path).catch(() => false))) return undefined
        throw new Error('read failed: ' + path)
      }
    },
    async write(path, data) { await $.fs.write(path, data) },
    async remove(path) {
      const p = path.replace(/\/+$/, '')
      // The kind comes from the parent's listing, which does not follow a link at p.
      let entries: readonly Entry[]
      try { entries = await $.fs.list(parentOf(p)) } catch { return }
      const self = entries.find(e => e.name === baseOf(p))
      if (self) await removeEntry(p, self.kind)
    },
  }
}
