import type { RenderPropsOf, RenderSurface, RenderViewport } from 'claude-code'
import type { Layout } from '../types'

export type PaneLayout =
  | { kind: 'hidden' }
  | { kind: 'mini'; columns: number; rows: number }
  | { kind: 'narrow'; columns: number; rows: number }
  | { kind: 'compact' | 'wide'; columns: number; columnWidth: number }

type LayoutInput = {
  layout: Layout
  surface: RenderSurface
  props: Pick<RenderPropsOf['Pane'], 'bodyColumns' | 'placement' | 'scroll'>
  viewport?: RenderViewport
}

export type NarrowDemand = {
  mainRows: number
  bannerRows: number
  workerHeaderRows: number
  workerCoreRows: number
  hasCapOverflow?: boolean
  completedToggleRows: number
  footerRows: number
}

export type NarrowPlan = {
  fits: boolean
  coreRows: number
  maxWorkers: number
}

export const narrowFits = (rows: number, requiredRows: number): boolean => requiredRows <= rows

export function narrowBudget(rows: number, d: NarrowDemand): NarrowPlan {
  const sections = (d.mainRows > 0 ? 1 : 0) + (d.workerHeaderRows > 0 ? 1 : 0)
  const dividers = Math.max(0, sections - 1) + (d.footerRows > 0 ? 1 : 0)
  const capOverflow = Boolean(d.hasCapOverflow)
  const minWorkerRows = d.workerHeaderRows > 0 ? d.workerHeaderRows + Math.min(d.workerCoreRows, 1) + Number(capOverflow) : 0
  const minCore = d.mainRows + d.bannerRows + minWorkerRows + d.completedToggleRows + d.footerRows + dividers
  if (!narrowFits(rows, minCore)) return { fits: false, coreRows: minCore, maxWorkers: 0 }
  const fixedWithoutWorkers = d.mainRows + d.bannerRows + d.workerHeaderRows + d.completedToggleRows + d.footerRows + dividers
  const room = Math.max(0, rows - fixedWithoutWorkers)
  const needsOverflow = capOverflow || d.workerCoreRows > room
  const maxWorkers = needsOverflow ? Math.min(d.workerCoreRows, Math.max(0, room - 1)) : d.workerCoreRows
  return { fits: true, coreRows: minCore, maxWorkers }
}

export function paneLayout({ layout, surface, props, viewport }: LayoutInput): PaneLayout {
  const terminal = surface === 'terminal'
  const columns = terminal ? Math.max(0, Math.floor(props.bodyColumns)) : Math.max(40, props.bodyColumns)
  const bodyRows = props.scroll?.bodyRows ?? viewport?.rows ?? 40
  if (terminal && (columns < 40 || bodyRows < 2 || (viewport !== undefined && viewport.rows < 16))) return { kind: 'hidden' }

  const inline = props.placement === 'inline'
  const mini = layout === 'mini' || (layout === 'auto' && (inline || (terminal && bodyRows < 16)))
  if (mini) {
    const screenBudget = terminal && inline && viewport ? Math.floor(viewport.rows / 4) : 8
    const rows = Math.max(0, Math.min(8, bodyRows, screenBudget))
    return rows < 2 ? { kind: 'hidden' } : { kind: 'mini', columns, rows }
  }

  if (layout === 'auto' && terminal && bodyRows < 24) {
    return { kind: 'narrow', columns, rows: bodyRows }
  }

  const wide = (layout === 'wide' || layout === 'auto') && columns >= 110
  return { kind: wide ? 'wide' : 'compact', columns, columnWidth: wide ? Math.floor((columns - 2) / 2) : columns }
}

// ---------------------------------------------------------------- the four sizes (V3)

export type Size = 'hidden' | 'strip' | 'narrow' | 'short' | 'tall'
/** The `layout` option: `auto` picks by the seat; the rest force a size. */
export type LayoutOption = 'auto' | 'open' | 'tabs' | 'strip'

/** The seat a draw gets: where the pane sits, its body size, and the rows every shown section needs open. */
export type Seat = { placement: 'dock' | 'inline'; columns: number; rows: number; tallRows: number }

export const MIN_COLUMNS = 40
export const MIN_ROWS = 2
export const STRIP_BELOW_ROWS = 16
export const STRIP_ROWS = 5
export const NARROW_BELOW_COLUMNS = 52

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
  if (option === 'open') return 'tall'
  if (option === 'tabs') return 'short'
  if (option === 'strip') return 'strip'
  if (seat.placement === 'inline' || rows < STRIP_BELOW_ROWS) return 'strip'
  if (columns < NARROW_BELOW_COLUMNS) return 'narrow'
  const need = Number.isFinite(seat.tallRows) ? Math.max(0, seat.tallRows) : Number.POSITIVE_INFINITY
  return need <= rows ? 'tall' : 'short'
}

/** How many rows the strip takes in a seat: at most 5. */
export const stripRows = (rows: number) => Math.min(STRIP_ROWS, cells(rows))

/** The `layout` option as stored or set: a retired value reads as its replacement (compact and wide as auto, mini as strip), anything else as auto. */
export function layoutOption(raw: unknown): LayoutOption {
  if (raw === 'open' || raw === 'tabs' || raw === 'strip' || raw === 'auto') return raw
  if (raw === 'mini') return 'strip'
  return 'auto'
}
