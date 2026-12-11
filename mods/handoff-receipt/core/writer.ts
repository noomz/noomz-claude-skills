// Receipt writer (V1, V4, V5, V6, I.head). One Writer owns one chain.
// enqueue() is synchronous and never throws: a hook never waits for a write.
import { canonicalize } from './jcs'
import { GENESIS_PREV, seal } from './hash'
import { join, type StoragePort } from './port'

export type ReceiptBody = Record<string, unknown>

/**
 * Seal-time context for a lazy receipt body. epoch only goes up: it moves on
 * every drop (overflow, invalid receipt, failed batch), so a builder that saw
 * one epoch at its base can tell a gap has happened since.
 */
export type SealContext = { seq: number; epoch: number }
/** A body built when the receipt is sealed. Synchronous; a throw counts as a drop. */
export type LazyBody = (ctx: SealContext) => ReceiptBody

export type Head = { chain: string; seq: number; hash: string; dropped: number; writer: string; beat: number }

export type WriterOptions = {
  /** Chain folder, per I.storage. */
  dir: string
  chain: string
  /** Random 64-bit hex id; generated when absent. */
  writer?: string
  /** Continue an existing chain after its verified tail. */
  resume?: { seq: number; hash: string }
  /** Queue bound; receipts past it are dropped and counted. Default 1000. */
  maxQueue?: number
  /** Head heartbeat period in ms. Default 30000; 0 turns the timer off. */
  beatMs?: number
  now?: () => number
  /** Inject a timer for tests; returns a stop function. */
  every?: (fn: () => void, ms: number) => () => void
  /** Debug sink for swallowed errors. */
  debug?: (line: string) => void
}

export function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes)
  crypto.getRandomValues(b)
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

function defaultEvery(fn: () => void, ms: number): () => void {
  const id = (globalThis as { setInterval?: (f: () => void, ms: number) => unknown }).setInterval?.(fn, ms)
  ;(id as { unref?: () => void } | undefined)?.unref?.()
  return () => (globalThis as { clearInterval?: (id: unknown) => void }).clearInterval?.(id)
}

export class Writer {
  readonly writer: string
  private queue: (ReceiptBody | LazyBody)[] = []
  private inflight?: Promise<void>
  private nextSeq: number
  private lastHash: string
  private persisted: boolean
  private pendingDropped = 0
  private pendingReasons = new Set<string>()
  private epoch = 0
  private stopTimer?: () => void
  private closed = false
  private maxQueue: number
  private now: () => number

  constructor(private port: StoragePort, private opts: WriterOptions) {
    this.writer = opts.writer ?? randomHex(8)
    this.nextSeq = opts.resume ? opts.resume.seq + 1 : 0
    this.lastHash = opts.resume ? opts.resume.hash : GENESIS_PREV
    this.persisted = !!opts.resume
    this.maxQueue = opts.maxQueue ?? 1000
    this.now = opts.now ?? Date.now
    const beatMs = opts.beatMs ?? 30_000
    if (beatMs > 0) this.stopTimer = (opts.every ?? defaultEvery)(() => void this.beat(), beatMs)
  }

  /** Receipt without seq and prev, or a LazyBody that builds it at seal time. Never throws, never awaits. */
  enqueue(receipt: ReceiptBody | LazyBody): void {
    try {
      if (this.closed) return this.drop(1, 'writer closed')
      if (this.queue.length >= this.maxQueue) return this.drop(1, 'queue overflow')
      this.queue.push(receipt)
      this.kick()
    } catch (e) {
      this.debug('enqueue: ' + String(e))
    }
  }

  /** Resolves once the queue is empty and no flush is in flight. */
  async flush(): Promise<void> {
    while (this.inflight || this.queue.length) {
      this.kick()
      await this.inflight
    }
  }

  /** Stop the heartbeat timer after draining the queue. */
  async close(): Promise<void> {
    await this.flush()
    this.closed = true
    this.stopTimer?.()
  }

  /** Refresh head.json's beat. Skipped while a flush runs (it rewrites head itself) or before any write. */
  async beat(): Promise<void> {
    if (this.inflight || !this.persisted || this.closed) return
    await this.writeHead()
  }

  private debug(line: string) {
    try { this.opts.debug?.(line) } catch { /* a debug sink never breaks a hook */ }
  }

  private drop(n: number, reason: string) {
    this.epoch++
    this.pendingDropped += n
    this.pendingReasons.add(reason)
  }

  private kick() {
    if (this.inflight || !this.queue.length) return
    this.inflight = Promise.resolve()
      .then(() => this.run())
      .catch(e => this.debug('flush: ' + String(e)))
      .finally(() => {
        this.inflight = undefined
        this.kick()
      })
  }

  private async run() {
    const batch = this.queue.splice(0)
    if (!batch.length) return
    // Take the pending gap; it rides on the first receipt that seals.
    const gap = { dropped: this.pendingDropped, reasons: [...this.pendingReasons] }
    this.pendingDropped = 0
    this.pendingReasons.clear()
    let gapUsed = false
    let seq = this.nextSeq
    let prev = this.lastHash
    const lines: string[] = []
    let last = ''
    for (const r of batch) {
      try {
        const built = typeof r === 'function' ? r({ seq, epoch: this.epoch }) : r
        let body = built
        if (!gapUsed && gap.dropped > 0) {
          const meta = typeof built.meta === 'object' && built.meta !== null ? (built.meta as ReceiptBody) : {}
          body = { ...built, meta: { ...meta, gap: { dropped: gap.dropped, reason: gap.reasons.sort().join(', ') } } }
        }
        const s = await seal(body, seq, prev)
        const line = canonicalize(s.receipt) + '\n'
        lines.push(line)
        if (body !== built) gapUsed = true
        prev = s.hash
        last = s.hash
        seq++
      } catch (e) {
        this.debug('seal: ' + String(e))
        this.drop(1, 'invalid receipt')
      }
    }
    if (!lines.length) {
      this.pendingDropped += gap.dropped
      gap.reasons.forEach(x => this.pendingReasons.add(x))
      return
    }
    const first = this.nextSeq
    const path = join(this.opts.dir, first + '-' + (seq - 1) + '-' + this.writer + '.jsonl')
    try {
      await this.port.write(path, lines.join(''))
    } catch (e) {
      this.debug('write: ' + String(e))
      this.drop(gap.dropped + lines.length, 'write failed')
      gap.reasons.forEach(x => this.pendingReasons.add(x))
      if (this.persisted) await this.writeHead()
      return
    }
    this.nextSeq = seq
    this.lastHash = last
    this.persisted = true
    await this.writeHead()
  }

  // Batch first, head second (V5). A head failure is only a debug line.
  private async writeHead() {
    const head: Head = {
      chain: this.opts.chain,
      seq: this.nextSeq - 1,
      hash: this.lastHash,
      dropped: this.pendingDropped,
      writer: this.writer,
      beat: this.now(),
    }
    try {
      await this.port.write(join(this.opts.dir, 'head.json'), canonicalize(head))
    } catch (e) {
      this.debug('head: ' + String(e))
    }
  }
}
