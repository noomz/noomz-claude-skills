// Window taint, memory-write detection and recall matching (V19, V20).
// The window is one shared function: memory writes (V19), delegation
// meta.window (I.delegation) and the trifecta check (V26) all read it.
import {
  basename, expandHome, normalize, resolveToolPath, toolPath, within,
  type Conf, type Integrity, type Label,
} from './label'
import { notObservable, type NotObservable } from './session'

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x

/** trusted < not observable < untrusted */
const integrityRank = (i: Integrity) => i === 'trusted' ? 0 : isNO(i) ? 1 : 2
/** public < private < not observable < secret */
const confRank = (c: Conf) => c === 'public' ? 0 : c === 'private' ? 1 : isNO(c) ? 2 : 3

export type WindowTaint = { integrity: Integrity; conf: Conf; via: string[] }

/**
 * The segments in one agent's working context, by ref, in the order they
 * entered. Adding a ref already present keeps its first label: a rewrite keeps
 * the label (V21). Compaction and paging remove refs or reset the list, which
 * clears the taint they carried (V19).
 */
export class Window {
  private entries = new Map<string, Label>()

  add(ref: string, label: Label): void {
    if (!this.entries.has(ref)) this.entries.set(ref, label)
  }

  remove(...refs: string[]): void {
    for (const r of refs) this.entries.delete(r)
  }

  /** Replace the whole list: a full context assembly after compaction, rollback or a gap. */
  reset(list: Iterable<{ ref: string; label: Label }>): void {
    this.entries.clear()
    for (const { ref, label } of list) this.add(ref, label)
  }

  get size(): number { return this.entries.size }

  /** Refs of untrusted segments, in window order. */
  untrusted(): string[] {
    return [...this.entries].filter(([, l]) => l.integrity === 'untrusted').map(([r]) => r)
  }

  /** Refs of conf: secret segments, in window order. */
  secret(): string[] {
    return [...this.entries].filter(([, l]) => l.conf === 'secret').map(([r]) => r)
  }

  /**
   * Worst integrity and highest conf in the window. via names the refs that
   * set them: those at the worst integrity when worse than trusted, then those
   * at the highest conf when above private. Empty window: trusted, private.
   */
  taint(): WindowTaint {
    let integrity: Integrity = 'trusted'
    let conf: Conf = 'private'
    for (const l of this.entries.values()) {
      if (integrityRank(l.integrity) > integrityRank(integrity)) integrity = l.integrity
      if (confRank(l.conf) > confRank(conf)) conf = l.conf
    }
    const via: string[] = []
    const ir = integrityRank(integrity), cr = confRank(conf)
    if (ir > 0) for (const [r, l] of this.entries) if (integrityRank(l.integrity) === ir) via.push(r)
    if (cr > 1) for (const [r, l] of this.entries) if (confRank(l.conf) === cr && !via.includes(r)) via.push(r)
    return { integrity, conf, via }
  }
}

/** Label of the content of a memory write: model-written, carrying the acting agent's window taint (V19). */
export function memoryWriteLabel(w: Window): { label: Label; via: string[] } {
  const t = w.taint()
  return { label: { origin: 'model', integrity: t.integrity, conf: t.conf }, via: t.via }
}

// ---------------------------------------------------------------- memory paths

export type MemoryEnv = {
  home: string
  /** The harness process environment: CLAUDE_CONFIG_DIR adds a config root. */
  vars?: Record<string, string | undefined>
  /** config.json memory_paths: files or folders, ~ allowed. */
  memoryPaths?: string[]
}

const INSTRUCTION_FILES = new Set(['CLAUDE.md', 'AGENTS.md'])
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Claude Code config roots: ~/.claude, every CCS instance, and CLAUDE_CONFIG_DIR. A * stands for one path segment. */
export function configRoots(m: MemoryEnv): string[] {
  const roots = [m.home + '/.claude', m.home + '/.ccs/instances/*']
  const dir = m.vars?.CLAUDE_CONFIG_DIR
  const d = dir ? expandHome(dir, m.home) : undefined
  if (d && d.startsWith('/')) roots.push(normalize(d))
  return roots
}

/**
 * V19 memory path: a harness memory dir (projects/<name>/memory/ under a
 * config root), any CLAUDE.md or AGENTS.md, or a path under memory_paths.
 */
export function isMemoryPath(p: string, m: MemoryEnv): boolean {
  if (INSTRUCTION_FILES.has(basename(p))) return true
  for (const root of configRoots(m)) {
    const re = new RegExp('^' + normalize(root).split('*').map(esc).join('[^/]+') + '/projects/[^/]+/memory/')
    if (re.test(p)) return true
  }
  for (const raw of m.memoryPaths ?? []) {
    const e = expandHome(raw, m.home)
    if (e && e.startsWith('/') && within(p, normalize(e))) return true
  }
  return false
}

/** File-writing tools: Claude Code Write, Edit, MultiEdit, NotebookEdit; pi write, edit. */
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write', 'edit'])

/**
 * The memory path a tool call writes, or undefined when it is not a memory
 * write. Only file tools count: a bash command is a command string, not an
 * observable write (V19).
 */
export function memoryWriteTarget(tool: string, input: Record<string, unknown>, cwd: string, m: MemoryEnv): string | undefined {
  if (!WRITE_TOOLS.has(tool)) return undefined
  const raw = toolPath(input)
  const p = raw === undefined ? undefined : resolveToolPath(raw, cwd, m.home)
  return p !== undefined && isMemoryPath(p, m) ? p : undefined
}

// ---------------------------------------------------------------- recall (V20)

export type MemoryWrite = { chain: string; seq: number; at: string; ref: string; hash: string; label: Label }

const isLabel = (l: unknown): l is Label =>
  !!l && typeof l === 'object' && typeof (l as Label).origin === 'string' && 'integrity' in l && 'conf' in l

/** Every memory-write segment in a set of receipts, by content hash. */
export class MemoryIndex {
  private byHash = new Map<string, MemoryWrite[]>()

  add(receipts: Iterable<Record<string, unknown>>): this {
    for (const r of receipts) {
      if (r.handoff !== 'memory write' || !Array.isArray(r.out)) continue
      if (typeof r.chain !== 'string' || typeof r.seq !== 'number' || typeof r.at !== 'string') continue
      for (const s of r.out as unknown[]) {
        const seg = s as { ref?: unknown; hash?: unknown; label?: unknown }
        if (typeof seg?.ref !== 'string' || typeof seg.hash !== 'string' || !isLabel(seg.label)) continue
        const w: MemoryWrite = { chain: r.chain, seq: r.seq, at: r.at, ref: seg.ref, hash: seg.hash, label: seg.label }
        const list = this.byHash.get(w.hash)
        if (list) list.push(w)
        else this.byHash.set(w.hash, [w])
      }
    }
    return this
  }

  /** The newest write of this hash at or before `before` (ISO-8601), by time then seq. Unparseable times never match. */
  match(hash: string, before?: string): MemoryWrite | undefined {
    const limit = before === undefined ? Infinity : Date.parse(before)
    let best: MemoryWrite | undefined, bestT = -Infinity
    for (const w of this.byHash.get(hash) ?? []) {
      const t = Date.parse(w.at)
      if (Number.isNaN(t) || !(t <= limit)) continue
      if (!best || t > bestT || (t === bestT && w.seq > best.seq)) { best = w; bestT = t }
    }
    return best
  }
}

/**
 * V20: recalled memory text takes the integrity and conf of the write that
 * produced the same hash, with origin memory. No matching write (hand edit,
 * script write, auto-memory): integrity not observable, conf the V18 default.
 */
export function recallLabel(index: MemoryIndex, hash: string, at?: string): { label: Label; write?: MemoryWrite } {
  const w = index.match(hash, at)
  if (!w) return { label: { origin: 'memory', integrity: notObservable('no matching memory write'), conf: 'private' } }
  return { label: { origin: 'memory', integrity: w.label.integrity, conf: w.label.conf }, write: w }
}
