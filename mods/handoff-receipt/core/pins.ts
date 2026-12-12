// Pins (V22, V23, I.pin). A person pins a rule with a `receipt-pin:` line in
// a prompt. The receipt keeps ref + line + hash, never the rule text (V2); the
// text lives in memory only and is re-read from session history on resume.
// Pin id = `<add-receipt hash>:<line>`, known only when the Writer seals the
// add receipt, so ops that cite a pin are built at seal time (as approvals are).
import { check, type Check } from './checks'
import { receiptHash, segmentHash } from './hash'
import type { Label } from './label'
import { notObservable, type InheritOp, type NotObservable } from './session'
import type { ReceiptBody, Writer } from './writer'

export type PinResult = 'verbatim' | 'partial' | 'missing' | NotObservable
export type AddOp = { op: 'add'; ref: string; line: number; hash: string }
export type PinOp =
  | AddOp
  | { op: 'drop'; pin: string }
  | { op: 'check'; pin: string; result: PinResult }
  | { op: 'restore'; pin: string }
  | InheritOp

export const RESTORE_HEADER = 'Pinned rules (restored by handoff-receipt):'
/** V23: a rule is partial when at least this share of its content words survives. */
export const PARTIAL_SHARE = 0.6
const UNAVAILABLE = 'pin text unavailable'

const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x
const MARKER = /^[ \t]*receipt-pin:(.*)$/i
const splitLines = (text: string) => text.split(/\r\n|\n|\r/)

/** Whitespace runs collapsed to one space, trimmed. No Unicode normalization (V3). */
export const normalizeRule = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Segment hash of the normalized rule: the hash an add op stores. */
export const ruleHash = (rule: string) => segmentHash([{ t: 'text', s: normalizeRule(rule) }])

export type Marker = { line: number; rule: string }

/** Marker lines of one segment, 1-based line numbers; an empty rule is no pin. */
export function parseMarkers(text: string): Marker[] {
  const out: Marker[] = []
  splitLines(text).forEach((l, i) => {
    const m = MARKER.exec(l)
    const rule = m ? normalizeRule(m[1]!) : ''
    if (rule) out.push({ line: i + 1, rule })
  })
  return out
}

export type Scan = { markers: (Marker & { hash: string })[]; foreign: boolean }

/**
 * Markers that make pins: only a person-origin segment pins (V22). Markers in
 * any other origin make no pin and set foreign, for the pin.foreign check.
 */
export async function scanSegment(text: string, label: Pick<Label, 'origin'>): Promise<Scan> {
  const found = parseMarkers(text)
  if (label.origin !== 'person') return { markers: [], foreign: found.length > 0 }
  return { markers: await Promise.all(found.map(async m => ({ ...m, hash: await ruleHash(m.rule) }))), foreign: false }
}

/**
 * pin.foreign (V22, V25) for an observation receipt. Only a segment holding a
 * marker gets the check: warn when its origin is not person, pass when it is.
 * Subject: the segment ref.
 */
export function foreignCheck(scan: Scan, ref: string): Check | undefined {
  if (scan.foreign) return check('pin.foreign', 'warn', ref)
  return scan.markers.length ? check('pin.foreign', 'pass', ref) : undefined
}

/** Re-read a pin's rule from the source segment and check it against the stored hash. */
export async function rereadRule(source: string | undefined, line: number, hash: string): Promise<string | NotObservable> {
  if (typeof source !== 'string') return notObservable(UNAVAILABLE)
  const m = MARKER.exec(splitLines(source)[line - 1] ?? '')
  const rule = m ? normalizeRule(m[1]!) : ''
  return rule && (await ruleHash(rule)) === hash ? rule : notObservable(UNAVAILABLE)
}

// ------------------------------------------------------------------ survival

/** Fixed English stopword list for content words (V23). */
const STOPWORDS = new Set((
  'a an the and or but nor so yet if then else of to in on at by for from with without into onto over under ' +
  'about as is am are was were be been being do does did done have has had having it its this that these those ' +
  'i me my we our you your he him his she her they them their there here what which who whom when where why how ' +
  'all any each every some no not only own same such than too very can will just should would could may might must ' +
  'shall up down out off again once until while'
).split(' '))

/** Lowercased letter/number runs minus stopwords, as a set. */
export function contentWords(s: string): Set<string> {
  const out = new Set<string>()
  for (const w of s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) if (!STOPWORDS.has(w)) out.add(w)
  return out
}

/**
 * V23 survival of one rule against everything the harness exposes after
 * compaction. after undefined (or not observable) means the after-text is not visible.
 */
export function survival(rule: string | NotObservable, after: string | NotObservable | undefined): PinResult {
  if (isNO(rule)) return rule
  if (after === undefined) return notObservable('after-text not visible')
  if (isNO(after)) return after
  const r = normalizeRule(rule)
  if (r && normalizeRule(after).includes(r)) return 'verbatim'
  const words = contentWords(r)
  if (!words.size) return 'missing'
  const seen = contentWords(after)
  let present = 0
  for (const w of words) if (seen.has(w)) present++
  // present / size >= 0.6, in integers
  return present * 5 >= words.size * 3 ? 'partial' : 'missing'
}

/** pin.survival level (V25): missing and partial warn, verbatim passes. */
export function survivalCheck(r: PinResult): 'pass' | 'warn' | NotObservable {
  return isNO(r) ? r : r === 'verbatim' ? 'pass' : 'warn'
}

/** The fixed restore block (V23): header, then one rule per line in add order. */
export const restoreBlock = (rules: string[]) => [RESTORE_HEADER, ...rules.map(normalizeRule)].join('\n')

// --------------------------------------------------------------------- state

type Status = 'queued' | 'sealed' | 'written' | 'lost'

/** One pin as this chain knows it. text is memory-only and never written. */
export class Pin {
  status: Status = 'queued'
  receipt?: string
  dropped = false
  /** The chain whose receipt holds the add: this chain, or the parent for an inherited pin. */
  origin: string
  constructor(
    readonly line: number,
    public text: string | NotObservable,
    origin: string,
    readonly ref?: string,
    readonly hash?: string,
    private fixedId?: string,
  ) {
    this.origin = origin
  }
  get id(): string | undefined { return this.fixedId ?? (this.receipt ? this.receipt + ':' + this.line : undefined) }
  /** Sealed or written: a citing receipt in the same batch shares its fate. */
  get known(): boolean { return (this.status === 'sealed' || this.status === 'written') && !!this.id }
}

export type Restore = { text: string; hash: string; pins: Pin[]; pinned: () => PinOp[] }

/** Pins of one chain, in add order. One instance per Writer. */
export class Pins {
  private list: Pin[] = []

  constructor(readonly chain: string) {}

  /** Active pins in add order: not dropped, not lost. */
  active(): Pin[] { return this.list.filter(p => !p.dropped && p.status !== 'lost') }

  get(id: string): Pin | undefined { return this.list.find(p => p.id === id) }

  /**
   * Enqueue the prompt's observation receipt with one add op per marker. The
   * pins get their ids when it seals; a dropped receipt makes them lost (C10:
   * no guessed id). Never throws (V1).
   */
  add(writer: Writer, body: ReceiptBody, ref: string, markers: Scan['markers']): Pin[] {
    const pins = markers.map(m => new Pin(m.line, m.rule, this.chain, ref, m.hash))
    this.list.push(...pins)
    const ops: PinOp[] = markers.map(m => ({ op: 'add', ref, line: m.line, hash: m.hash }))
    const prior = Array.isArray(body.pinned) ? body.pinned : []
    writer.enqueue({ ...body, pinned: [...prior, ...ops] }, {
      sealed: (_seq, hash) => { for (const p of pins) { p.status = 'sealed'; p.receipt = hash } },
      settled: ok => { for (const p of pins) p.status = ok && p.receipt ? 'written' : 'lost' },
    })
    return pins
  }

  /** /receipts unpin: the pin leaves the active set now; the drop op is built at seal time. */
  drop(pin: Pin): () => PinOp[] {
    pin.dropped = true
    return () => (pin.known ? [{ op: 'drop', pin: pin.id! }] : [])
  }

  /**
   * Check ops for a main-agent compaction (V23), one per active pin. Results
   * are computed now; ids are read at seal time, so call the thunk from the
   * compaction receipt's lazy body.
   */
  survival(after: string | NotObservable | undefined): () => PinOp[] {
    const f = this.compaction(after)
    return () => f().pinned
  }

  /**
   * The compaction receipt's pinned check ops and its pin.survival entries,
   * built together at seal time from the same known pins so they pair 1:1 in
   * order (V25). Subject: the pin id.
   */
  compaction(after: string | NotObservable | undefined): () => { pinned: PinOp[]; checks: Check[] } {
    const items = this.active().map(p => ({ p, result: survival(p.text, after) }))
    return () => {
      const known = items.filter(c => c.p.known)
      return {
        pinned: known.map(c => ({ op: 'check', pin: c.p.id!, result: c.result })),
        checks: known.map(c => check('pin.survival', survivalCheck(c.result), c.p.id!)),
      }
    }
  }

  /**
   * pin.unavailable for the resume session receipt (V25, V27): one entry per
   * active pin with an id, warn when its text could not be re-read. It stays a
   * warn, never a not-observable result, so it is shown. Call after reread().
   */
  unavailable(): Check[] {
    return this.active().filter(p => p.known).map(p => check('pin.unavailable', isNO(p.text) ? 'warn' : 'pass', p.id!))
  }

  /**
   * /receipts restore (V23): the fixed block of every active pin whose text is
   * available, its segment hash, and the restore ops for its context-assembly
   * receipt. undefined when there is nothing to restore.
   */
  async restore(): Promise<Restore | undefined> {
    const pins = this.active().filter(p => typeof p.text === 'string')
    if (!pins.length) return undefined
    const text = restoreBlock(pins.map(p => p.text as string))
    return {
      text,
      hash: await segmentHash([{ t: 'text', s: text }]),
      pins,
      pinned: () => pins.filter(p => p.known).map(p => ({ op: 'restore', pin: p.id! })),
    }
  }

  /** inherit ops for a fork's first receipt (V11): every active pin with a known id. */
  inheritOps(): InheritOp[] {
    return this.active().filter(p => p.known).map(p => ({ op: 'inherit', pin: p.id!, chain: p.origin }))
  }

  /** A fork's pins: the parent's active pins, carried in memory with their text. */
  static fork(parent: Pins, chain: string): Pins {
    const out = new Pins(chain)
    for (const p of parent.active()) {
      if (!p.known) continue
      const q = new Pin(p.line, p.text, p.origin, p.ref, p.hash, p.id)
      q.status = 'written'
      out.list.push(q)
    }
    return out
  }

  /**
   * Resume (V22): rebuild the active set by replaying the chain's pinned ops.
   * Ids are recomputed from the stored add receipts. Text is unknown until
   * reread(); inherited pins take ref, line and hash from the chain that holds
   * their add when the caller passes its receipts.
   */
  async hydrate(receipts: Iterable<Record<string, unknown>>, origins: Record<string, Iterable<Record<string, unknown>>> = {}): Promise<this> {
    const noText = notObservable(UNAVAILABLE)
    const addsOf = new Map<string, Map<string, AddOp>>()
    const addsIn = async (chain: string) => {
      let m = addsOf.get(chain)
      if (!m) {
        m = new Map()
        for (const r of origins[chain] ?? []) for (const [id, op] of await addOps(r)) m.set(id, op)
        addsOf.set(chain, m)
      }
      return m
    }
    for (const r of receipts) {
      for (const op of pinnedOf(r)) {
        if (op.op === 'add') {
          const id = (await receiptHash(r)) + ':' + op.line
          if (this.get(id)) continue
          const p = new Pin(op.line, noText, this.chain, op.ref, op.hash, id)
          p.status = 'written'
          this.list.push(p)
        } else if (op.op === 'inherit') {
          if (this.get(op.pin)) continue
          const a = (await addsIn(op.chain)).get(op.pin)
          const line = Number(op.pin.slice(op.pin.lastIndexOf(':') + 1))
          const p = new Pin(a?.line ?? line, noText, op.chain, a?.ref, a?.hash, op.pin)
          p.status = 'written'
          this.list.push(p)
        } else if (op.op === 'drop') {
          const p = this.get(op.pin)
          if (p) p.dropped = true
        }
      }
    }
    return this
  }

  /** Set a hydrated pin's text from its source segment; a mismatch is not observable (V22). */
  async reread(pin: Pin, source: string | undefined): Promise<string | NotObservable> {
    pin.text = pin.hash ? await rereadRule(source, pin.line, pin.hash) : notObservable(UNAVAILABLE)
    return pin.text
  }
}

const HEX64 = /^[0-9a-f]{64}$/

/** Well-formed pinned ops of a stored receipt; anything else is skipped. */
export function pinnedOf(r: Record<string, unknown>): PinOp[] {
  if (!Array.isArray(r.pinned)) return []
  return (r.pinned as Record<string, unknown>[]).filter(o => {
    if (!o || typeof o !== 'object') return false
    if (o.op === 'add') return typeof o.ref === 'string' && Number.isInteger(o.line) && (o.line as number) > 0 && typeof o.hash === 'string' && HEX64.test(o.hash)
    if (o.op === 'inherit') return typeof o.pin === 'string' && typeof o.chain === 'string'
    return (o.op === 'drop' || o.op === 'check' || o.op === 'restore') && typeof o.pin === 'string'
  }) as PinOp[]
}

async function addOps(r: Record<string, unknown>): Promise<[string, AddOp][]> {
  const adds = pinnedOf(r).filter((o): o is AddOp => o.op === 'add')
  if (!adds.length) return []
  const h = await receiptHash(r)
  return adds.map(a => [h + ':' + a.line, a])
}
