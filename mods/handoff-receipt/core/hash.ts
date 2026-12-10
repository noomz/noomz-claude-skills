// Web APIs only (crypto.subtle, TextEncoder): no node:* import (C5).
import { canonicalize } from './jcs'

export type Part = { t: 'text'; s: string } | { t: 'image'; sha256: string }

export const GENESIS_PREV = '0'.repeat(64)

const HEX64 = /^[0-9a-f]{64}$/

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function checkPart(p: unknown): asserts p is Part {
  const o = p as Record<string, unknown>
  if (o && o.t === 'text' && typeof o.s === 'string' && Object.keys(o).length === 2) return
  if (o && o.t === 'image' && typeof o.sha256 === 'string' && HEX64.test(o.sha256) && Object.keys(o).length === 2) return
  throw new TypeError('segmentHash: invalid part')
}

/** SHA-256 over JCS of the ordered parts the model reads. No Unicode normalization. */
export async function segmentHash(parts: Part[]): Promise<string> {
  if (!Array.isArray(parts)) throw new TypeError('segmentHash: parts must be an array')
  parts.forEach(checkPart)
  return sha256Hex(canonicalize(parts))
}

/** Receipt hash = SHA-256(JCS(receipt)). A receipt never stores its own hash. */
export function receiptHash(receipt: Record<string, unknown>): Promise<string> {
  return sha256Hex(canonicalize(receipt))
}

/** Writer-side sealing: set seq and prev, return the receipt and its hash. */
export async function seal(
  receipt: Record<string, unknown>,
  seq: number,
  prev: string = GENESIS_PREV,
): Promise<{ receipt: Record<string, unknown>; hash: string }> {
  if (!HEX64.test(prev)) throw new TypeError('seal: prev must be 64 hex chars')
  const sealed = { ...receipt, seq, prev }
  return { receipt: sealed, hash: await receiptHash(sealed) }
}

/** meta.order = SHA-256(JCS([[ref,hash],...])) of an ordered context list. */
export function orderHash(list: [ref: string, hash: string][]): Promise<string> {
  return sha256Hex(canonicalize(list))
}
