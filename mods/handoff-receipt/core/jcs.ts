// RFC 8785 (JCS) canonical JSON for the receipt value domain: strings, safe
// integers, booleans, arrays, objects. Floats, null, undefined and anything
// else throw, so a receipt can never hash differently on two harnesses.

export type Json = string | number | boolean | Json[] | { [key: string]: Json }

export function canonicalize(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('canonicalize: only integers within +-2^53 are allowed')
    return String(value)
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']'
  if (typeof value === 'object' && value !== null) {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) throw new TypeError('canonicalize: plain objects only')
    // Default sort compares UTF-16 code units, which is the JCS key order.
    const keys = Object.keys(value).sort()
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalize((value as Record<string, unknown>)[k])).join(',') + '}'
  }
  throw new TypeError('canonicalize: unsupported value (' + (value === null ? 'null' : typeof value) + ')')
}
