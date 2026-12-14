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
  advisorRows: number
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
  const sections = (d.mainRows > 0 ? 1 : 0) + (d.advisorRows > 0 ? 1 : 0) + (d.workerHeaderRows > 0 ? 1 : 0)
  const dividers = Math.max(0, sections - 1) + (d.footerRows > 0 ? 1 : 0)
  const capOverflow = Boolean(d.hasCapOverflow)
  const minWorkerRows = d.workerHeaderRows > 0 ? d.workerHeaderRows + Math.min(d.workerCoreRows, 1) + Number(capOverflow) : 0
  const minCore = d.mainRows + d.bannerRows + d.advisorRows + minWorkerRows + d.completedToggleRows + d.footerRows + dividers
  if (!narrowFits(rows, minCore)) return { fits: false, coreRows: minCore, maxWorkers: 0 }
  const fixedWithoutWorkers = d.mainRows + d.bannerRows + d.advisorRows + d.workerHeaderRows + d.completedToggleRows + d.footerRows + dividers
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
