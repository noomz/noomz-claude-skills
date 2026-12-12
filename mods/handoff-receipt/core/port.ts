// Storage port (I.port). Every adapter implements it; the core does all I/O
// through it (C5). Paths are '/'-joined strings.
export interface StoragePort {
  /** Names of the entries (files and directories) directly inside dir. A missing dir is an empty list. */
  list(dir: string): Promise<string[]>
  /** File text, or undefined when the file does not exist. */
  read(path: string): Promise<string | undefined>
  /** Whole-file write; creates parent directories. Rejects on failure. */
  write(path: string, data: string): Promise<void>
  /** Remove a file or a directory tree. Removing a missing path is not an error. */
  remove(path: string): Promise<void>
}

export const join = (...parts: string[]) => parts.join('/').replace(/\/{2,}/g, '/')
