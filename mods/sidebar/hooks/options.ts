import type { PluginOptions } from 'claude-code'

import type { CleanPanel } from './layout'

export type ThemeChoice = 'terminal' | 'pastel' | 'custom'

export type Settings = {
  openOnStart: boolean
  /** Panel ids to show, in order; empty shows every panel in its own order. */
  panels: string[]
  theme: ThemeChoice
  themeFile: string
}

export const DEFAULT_THEME_FILE = '~/.claude/sidebar/theme.json'

/**
 * Narrows each `userConfig` value to its type; a value of another type reads
 * as its default.
 */
export function narrow(options: PluginOptions): Settings {
  const { openOnStart, panels, theme, themeFile } = options
  const ids = typeof panels === 'string' ? panels.split(',').map(id => id.trim()).filter(id => id !== '') : []

  return {
    openOnStart: typeof openOnStart === 'boolean' ? openOnStart : true,
    panels: [...new Set(ids)],
    theme: theme === 'pastel' || theme === 'custom' ? theme : 'terminal',
    themeFile: typeof themeFile === 'string' && themeFile.trim() !== '' ? themeFile.trim() : DEFAULT_THEME_FILE,
  }
}

/**
 * Applies the `panels` option to cleaned panels: an empty list keeps them all;
 * otherwise only the listed ids stay, ordered as listed, and unknown ids are ignored.
 */
export function pick(panels: readonly CleanPanel[], ids: readonly string[]): CleanPanel[] {
  if (ids.length === 0) return [...panels]
  const byId = new Map(panels.map(panel => [panel.id, panel]))

  return ids.flatMap((id, order) => {
    const panel = byId.get(id)

    return panel ? [{ ...panel, order }] : []
  })
}
