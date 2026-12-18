import type { SidebarPanelInfo, SidebarPlacement, SidebarRole, SidebarTheme } from '../types'

/** A validated announcement with all display defaults filled in. */
export type CleanPanel = Required<SidebarPanelInfo>

/** Space outside the body of an open panel, excluding its title. */
export type FrameCost = { rows: number; columns: number }

/** Pane dimensions, per-panel decoration cost and the host's current view. */
export type LayoutSeat = {
  placement: SidebarPlacement
  columns: number
  rows: number
  frame: FrameCost
  folded: ReadonlySet<string>
  opened: string | null
}

/** rows is the inner viewport, including any notice. Pass bodyRows and columns to the panel. */
export type PanelSlot = {
  panel: CleanPanel
  state: 'open' | 'folded'
  rows: number
  columns: number
  bodyRows: number
  cut: boolean
}

/** Draw lines or slots in order. A positive more count reserves the final summary line. */
export type LayoutPlan =
  | { kind: 'hidden' }
  | { kind: 'line'; lines: CleanPanel[]; more: number }
  | { kind: 'stack'; slots: PanelSlot[] }

/** The key of a panel's title button. */
export const titleKey = (id: string) => `title:${id}`
/** The key of the empty row drawn after an opened panel's body. */
export const endKey = (id: string) => `end:${id}`

/**
 * What opening a panel asks `$.ui.scroll` for in the pane: its title at the top for keep start, the row after
 * its body at the bottom for keep end. `block: 'end'` on the body itself would show its top when it is taller
 * than the window.
 */
export const openScroll = (pane: string, panel: Pick<CleanPanel, 'id' | 'keep'>) =>
  panel.keep === 'end'
    ? { in: pane, to: { key: endKey(panel.id) }, block: 'end' as const }
    : { in: pane, to: { key: titleKey(panel.id) }, block: 'start' as const }

/** Count both edges of a border and the bottom and right shadow. */
export function frameCost(theme: SidebarTheme): FrameCost {
  const extra = (theme.borderStyle === 'none' ? 0 : 2) + (theme.shadow === 'none' ? 0 : 1)
  return { rows: extra, columns: extra }
}

const roles: readonly SidebarRole[] = [
  'text', 'dim', 'title', 'accent', 'good', 'warn', 'bad', 'info', 'border', 'shadow', 'bg',
]

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && value.trim().length > 0 &&
    !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)
}

function cells(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)))
}

function height(value: unknown, minimum: number): number {
  const n = typeof value === 'string' ? Number(value) : value
  return Math.min(200, Math.max(minimum, cells(n)))
}

function firstLine(value: unknown): string {
  if (typeof value !== 'string') return ''
  const line = value.slice(0, 200).split(/[\r\n\x85\u2028\u2029]/, 1)[0] ?? ''
  const text = line.replace(/[\x00-\x1f\x7f-\x9f]/g, '')
  return /[\ud800-\udbff]/.test(text.slice(-1)) ? text.slice(0, -1) : text
}

/** Keep the first 32 valid, distinct panels. Names are limited to 80 UTF-16 units and summaries to 200. */
export function clean(entries: unknown): CleanPanel[] {
  const panels: CleanPanel[] = []
  const seen = new Set<string>()
  let length: number
  try {
    if (!Array.isArray(entries)) return []
    length = cells(entries.length)
  } catch {
    return []
  }
  for (let i = 0; i < length && panels.length < 32; i++) {
    try {
      const entry = entries[i]
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const { id, title } = entry
      if (!validName(id) || !validName(title) || seen.has(id)) continue
      const { order, min: requested, want, tone, keep, summary } = entry
      const min = height(requested, 1)
      panels.push({
        id, title, min, want: height(want, min),
        order: Number.isFinite(order) ? order : 0,
        summary: firstLine(summary),
        tone: roles.find(role => role === tone) ?? 'title',
        keep: keep === 'end' ? 'end' : 'start',
      })
      seen.add(id)
    } catch {
      // A throwing field must not suppress other panels.
      continue
    }
  }
  return panels
}

function readSeat(seat: LayoutSeat): LayoutSeat | null {
  try {
    return {
      placement: seat.placement,
      rows: cells(seat.rows),
      columns: cells(seat.columns),
      frame: { rows: cells(seat.frame?.rows), columns: cells(seat.frame?.columns) },
      folded: new Set(seat.folded),
      opened: seat.opened,
    }
  } catch {
    return null
  }
}

/** Fit announcements to the pane. An opened panel gets its full want in a scrollable viewport. */
export function plan(seat: LayoutSeat, panels: readonly SidebarPanelInfo[]): LayoutPlan {
  const view = readSeat(seat)
  if (!view || view.columns < 40 || view.rows < 2) return { kind: 'hidden' }
  const { rows, columns, frame, folded } = view
  let list = clean(panels).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
  if (view.placement === 'inline' || rows < 16) {
    const lines = list.length > rows ? list.slice(0, rows - 1) : list
    return { kind: 'line', lines, more: list.length - lines.length }
  }

  const width = Math.max(0, columns - frame.columns)
  const opened = list.find(panel => panel.id === view.opened)
  if (opened && list.length + frame.rows + 1 > rows) {
    // Leave a viewport even when all the other titles cannot fit after a resize.
    let titles = rows - frame.rows - 2
    list = list.filter(panel => panel === opened || titles-- > 0)
  }

  // Reserve every title first. Once a minimum fails, all lower panels fold.
  let remaining = rows - list.length
  let fits = true
  const slots: PanelSlot[] = list.map(panel => {
    const isFolded = opened ? panel !== opened : folded.has(panel.id)
    // A panel that can be cut needs its notice row beside min body rows (V20).
    const minimum = opened ? 1 : panel.min + Number(panel.want > panel.min)
    if (!isFolded && minimum + frame.rows > remaining) fits = false
    if (isFolded || !fits) return { panel, state: 'folded', rows: 0, columns: 0, bodyRows: 0, cut: false }
    remaining -= minimum + frame.rows
    return { panel, state: 'open', rows: minimum, columns: width, bodyRows: 0, cut: false }
  })

  const open = slots.filter(slot => slot.state === 'open')
  while (remaining > 0) {
    const before = remaining
    for (const slot of open) {
      if (remaining === 0) break
      if (slot.rows === slot.panel.want) continue
      slot.rows++
      remaining--
    }
    if (remaining === before) break
  }
  for (const slot of open) {
    slot.cut = !opened && slot.rows < slot.panel.want
    slot.bodyRows = opened ? slot.panel.want : slot.rows - Number(slot.cut)
  }
  return { kind: 'stack', slots }
}
