import type { Layout } from '../types'

// ---------------------------------------------------------------- the four sizes (V3)

export type Size = 'hidden' | 'strip' | 'narrow' | 'short' | 'tall'
/** The `layout` option: `auto` picks by the seat; the rest force a size. */
export type LayoutOption = Layout

/** The seat a draw gets: where the pane sits, its body size, and the rows every shown section needs open. */
export type Seat = { placement: 'dock' | 'inline'; columns: number; rows: number; tallRows: number }

export const MIN_COLUMNS = 40
export const MIN_ROWS = 2
export const STRIP_BELOW_ROWS = 16
export const STRIP_ROWS = 5
export const NARROW_BELOW_COLUMNS = 52
/** A forced `open` needs the 21-row stats and one row more; under it, it steps down to `tabs` (B6). */
export const OPEN_MIN_ROWS = 22
/** A forced `tabs` needs the 12-row one-row stats, the tab row and a 4-row section; under it, the strip (B6). */
export const TABS_MIN_ROWS = 17

const cells = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)

/**
 * The size to draw, pure and total. Hidden under 40 columns or 2 rows, whatever is forced. Then a forced
 * option wins: `open` is tall, `tabs` short, `strip` the strip. Else the strip when inline or under 16
 * rows, narrow under 52 columns, tall when every shown section fits open, and short when not.
 */
export function pickSize(seat: Seat, option: LayoutOption = 'auto'): Size {
  const columns = cells(seat.columns)
  const rows = cells(seat.rows)
  if (columns < MIN_COLUMNS || rows < MIN_ROWS) return 'hidden'
  // A forced size that cannot hold its fixed rows steps down, so nothing draws past the body (V3, B6).
  if (option === 'open') return rows >= OPEN_MIN_ROWS ? 'tall' : rows >= TABS_MIN_ROWS ? 'short' : 'strip'
  if (option === 'tabs') return rows >= TABS_MIN_ROWS ? 'short' : 'strip'
  if (option === 'strip') return 'strip'
  if (seat.placement === 'inline' || rows < STRIP_BELOW_ROWS) return 'strip'
  if (columns < NARROW_BELOW_COLUMNS) return 'narrow'
  const need = Number.isFinite(seat.tallRows) ? Math.max(0, seat.tallRows) : Number.POSITIVE_INFINITY
  return need <= rows ? 'tall' : 'short'
}

/** How many rows the strip takes in a seat: at most 5. */
export const stripRows = (rows: number) => Math.min(STRIP_ROWS, cells(rows))

/** The `layout` option as stored or set: a retired value reads as its replacement (compact and wide as auto, mini as strip), anything else as auto (V17). */
export function layoutOption(raw: unknown): LayoutOption {
  if (raw === 'open' || raw === 'tabs' || raw === 'strip' || raw === 'auto') return raw
  if (raw === 'mini') return 'strip'
  return 'auto'
}

/** A saved view.layout: null stays null (no forced layout), anything else reads as `layoutOption` does. */
export const savedLayout = (raw: unknown): LayoutOption | null => (raw === null || raw === undefined ? null : layoutOption(raw))
