/**
 * The sidebar contract, version 1.
 *
 * A panel mod writes two `ui.render` hooks. On `sidebar/panels` it appends
 * its SidebarPanelInfo to `props.panels` and calls `next`. On `sidebar/panel`,
 * matched on `props.id`, it returns its body within `props.rows` and
 * `props.columns`.
 *
 * Panels are trusted to cooperate: a hook on `sidebar/panels` that does not
 * call `next` can suppress the whole list.
 */

export type SidebarRole =
  | 'text'
  | 'dim'
  | 'title'
  | 'accent'
  | 'good'
  | 'warn'
  | 'bad'
  | 'info'
  | 'border'
  | 'shadow'
  | 'bg'

export type SidebarBorderStyle = 'none' | 'single' | 'round' | 'double' | 'bold'

/**
 * One color per role: a Claude Code theme key, `#rrggbb`, or `none`.
 */
export type SidebarTheme = { readonly [R in SidebarRole]: string } & {
  readonly borderStyle: SidebarBorderStyle
}

export type SidebarPlacement = 'dock' | 'inline' | 'full'

export type SidebarPanelInfo = {
  /** Unique among panels; the `props.id` its `sidebar/panel` hook matches. */
  id: string
  title: string
  /** Lower draws higher; ties sort by id. Absent counts as 0. */
  order?: number
  /** Fewest body rows the panel is useful at. */
  min: number
  /** Body rows the panel would use if it had them all. */
  want: number
  /** One line drawn when the panel is folded or the sidebar is a line. */
  summary: string
  /** Color role of the title. */
  tone?: SidebarRole
  /** Which end stays when the body is cut: `start` (default) or `end`, for newest-last content. */
  keep?: 'start' | 'end'
}

declare module 'claude-code' {
  interface PluginComponents {
    sidebar: {
      panels: {
        apiVersion: 1
        panels: SidebarPanelInfo[]
        placement: SidebarPlacement
        columns: number
        rows: number
        theme: SidebarTheme
      }
      panel: {
        apiVersion: 1
        id: string
        columns: number
        rows: number
        theme: SidebarTheme
      }
    }
  }
  interface PluginState {
    sidebar: {
      seat: { isOpen: boolean }
      /** The host's own: which panels are folded and which one is opened. */
      view: { folded: string[]; opened: string | null }
      /** The host's own: the custom theme as resolved from `themeFile` at session start. */
      theme: SidebarTheme
    }
  }
}
