import type { StoragePort } from './port'

/** In-memory port for tests. Records every write in order and can inject failures. */
export class MemoryPort implements StoragePort {
  files = new Map<string, string>()
  /** Paths of successful writes, oldest first. */
  writes: string[] = []
  /** Return an Error (or true) to make a write fail; thrown synchronously when failSync is set. */
  failWrite?: (path: string, data: string) => Error | boolean | undefined
  failSync = false
  /** When set, every write waits for it before it lands (to hold a flush in flight). */
  gate?: Promise<void>
  /** Called when a write starts, before the gate. */
  onWrite?: () => void

  async list(dir: string): Promise<string[]> {
    const prefix = dir.replace(/\/+$/, '') + '/'
    const names = new Set<string>()
    for (const p of this.files.keys()) {
      if (!p.startsWith(prefix)) continue
      const rest = p.slice(prefix.length)
      if (!rest.includes('/')) names.add(rest)
    }
    return [...names].sort()
  }

  async read(path: string): Promise<string | undefined> {
    return this.files.get(path)
  }

  write(path: string, data: string): Promise<void> {
    this.onWrite?.()
    const f = this.failWrite?.(path, data)
    if (f) {
      const err = f instanceof Error ? f : new Error('injected write failure')
      if (this.failSync) throw err
      return Promise.reject(err)
    }
    const land = () => {
      this.files.set(path, data)
      this.writes.push(path)
    }
    if (!this.gate) return Promise.resolve(land())
    return this.gate.then(land)
  }

  async remove(path: string): Promise<void> {
    const dir = path.replace(/\/+$/, '') + '/'
    for (const p of [...this.files.keys()]) if (p === path || p.startsWith(dir)) this.files.delete(p)
  }
}
