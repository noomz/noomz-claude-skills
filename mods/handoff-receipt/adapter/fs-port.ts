// StoragePort over the mod's `$` (I.port, C5): reads, lists and writes through
// `$.fs`; a tree removal through `$.process.run` with an argv, never a shell.

import type { StoragePort } from '../core/port'

/** The part of `$` the port uses, so tests can hand in a fake. */
export type FsHost = {
  fs: {
    read: (path: string) => Promise<string>
    write: (path: string, data: string) => Promise<unknown>
    list: (path?: string) => Promise<readonly { name: string }[]>
    exists: (path: string) => Promise<boolean>
  }
  process: { run: (argv: readonly string[]) => Promise<unknown> }
}

export function fsPort($: FsHost): StoragePort {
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
    async remove(path) { await $.process.run(['rm', '-rf', '--', path]) },
  }
}
