// Text read back from state. State is not trusted (V17): another tool or an older build may have written it, so
// every normalizer masks and caps text again here before the pane or the model gets it.
import { scrub } from './hygiene'
import type { SafeText } from './hygiene'

// Every draw reads all of state, and masking it all took a busy deck past its draw budget (V21). So a text that
// scrub() left as it was is remembered as clean. Only such a text is: one that was masked or cut never enters, so
// no secret is held here. More than the state's caps allow at once, so a draw never clears what it just read.
const CLEAN_MAX = 2048
const clean = new Set<string>()

/** A stored text masked and capped as it would be when kept. The masks are not tallied: a draw reads state many times. */
export const storedText = (raw: unknown, cap: number): SafeText => {
  if (typeof raw === 'string' && raw.length <= cap && clean.has(raw)) return raw as SafeText
  const s = scrub(raw, cap)
  if (s.masked === 0 && s.text === raw) {
    if (clean.size >= CLEAN_MAX) clean.clear()
    clean.add(s.text)
  }
  return s.text
}

// The readers of one stored value (V37): what is stored may be of any type, and one of the wrong type reads as the
// other value given, so no normalizer spreads a stored object it has not checked.

export type Stored = Record<string, unknown>

export const isObject = (v: unknown): v is Stored => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A stored object's fields; none when what is stored is not an object. */
export const fieldsOf = (stored: unknown): Stored => (isObject(stored) ? stored : {})

/** A stored list's entries that are objects; none when what is stored is not a list. */
export const rowsOf = (stored: unknown): Stored[] => (Array.isArray(stored) ? stored.filter(isObject) : [])

export const stringOr = <T>(v: unknown, other: T): string | T => (typeof v === 'string' ? v : other)

export const numberOr = <T>(v: unknown, other: T): number | T => (typeof v === 'number' && Number.isFinite(v) ? v : other)

export const booleanOr = <T>(v: unknown, other: T): boolean | T => (typeof v === 'boolean' ? v : other)

export const oneOf = <V extends string, T>(options: readonly V[], v: unknown, other: T): V | T => options.find(o => o === v) ?? other

/** A field that may be absent: left out when it was, else as `read` reads it. */
export const optional = <K extends string, T>(row: Stored, key: K, read: (v: unknown) => T): { [P in K]?: T } =>
  row[key] === undefined ? {} : ({ [key]: read(row[key]) } as { [P in K]?: T })

/** A stored text field, masked and capped again; one that is not text is empty. */
export const textField = (v: unknown, cap: number): SafeText => (typeof v === 'string' ? storedText(v, cap) : ('' as SafeText))

/** Forgets the clean texts, so a session reset leaves none of the session's text in module memory. */
export const forgetStoredText = () => clean.clear()
