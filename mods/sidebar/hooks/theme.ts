import type { ThemeKey } from 'claude-code'
import type { SidebarBorderStyle, SidebarRole, SidebarTheme } from '../types'

/** Terminal colors follow the user's Claude Code theme. */
export const terminal: SidebarTheme = Object.freeze({
  text: 'text', dim: 'subtle', title: 'text', accent: 'claude',
  good: 'success', warn: 'warning', bad: 'error', info: 'suggestion',
  border: 'subtle', shadow: 'none', bg: 'none', borderStyle: 'none',
} satisfies Record<SidebarRole, ThemeKey | 'none'> & { borderStyle: SidebarBorderStyle })

/** A fixed palette with an opaque dark background. */
export const pastel: SidebarTheme = Object.freeze({
  text: '#e5e7eb', dim: '#6b7280', title: '#f3f4f6', accent: '#7dd3fc',
  good: '#86efac', warn: '#fcd34d', bad: '#fca5a5', info: '#c4b5fd',
  border: '#4b5563', shadow: 'none', bg: '#171c24', borderStyle: 'none',
})

/** Complete display values and one log line per configuration problem. */
export type ThemeResult = { theme: SidebarTheme; problems: string[] }

const keys = new Set<string>([
  'text', 'inverseText', 'inactive', 'subtle', 'suggestion', 'remember', 'success',
  'error', 'warning', 'merged', 'claude', 'permission', 'planMode', 'autoAccept',
  'promptBorder', 'bashBorder', 'ide', 'diffAdded', 'diffRemoved', 'diffAddedDimmed',
  'diffRemovedDimmed', 'diffAddedWord', 'diffRemovedWord',
] satisfies ThemeKey[])

const styles: readonly SidebarBorderStyle[] = ['none', 'single', 'round', 'double', 'bold']

function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

function blend(color: string, base: string, opacity: number): string {
  let result = '#'
  for (const start of [1, 3, 5]) {
    const from = Number.parseInt(base.slice(start, start + 2), 16)
    const to = Number.parseInt(color.slice(start, start + 2), 16)
    const channel = Math.round(from + (to - from) * opacity)
    result += channel.toString(16).padStart(2, '0')
  }
  return result
}

function oneLine(value: string): string {
  return value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ')
}

/**
 * Resolve file contents without I/O. Opacity requires a hex base and a hex role.
 * For theme keys or none, keep the color unchanged and report the unusable opacity.
 */
export function parseTheme(text: string | undefined, why?: string): ThemeResult {
  if (typeof text !== 'string') {
    const reason = typeof why === 'string' && why ? oneLine(why) : 'missing or unreadable'
    return { theme: terminal, problems: ['themeFile ' + reason] }
  }
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch {
    return { theme: terminal, problems: ['themeFile contains invalid JSON'] }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { theme: terminal, problems: ['themeFile must contain a JSON object'] }
  }

  const fields = input as Record<string, unknown>
  const problems: string[] = []
  const theme = { ...(fields.extends === 'pastel' ? pastel : terminal) }
  if (fields.extends !== undefined && fields.extends !== 'terminal' && fields.extends !== 'pastel') {
    problems.push('extends must name terminal or pastel')
  }

  for (const [key, value] of Object.entries(fields)) {
    if (key === 'extends' || key === 'base' || key === 'bgOpacity' || key === 'shadowOpacity') continue
    if (key === 'borderStyle') {
      const style = styles.find(style => style === value)
      if (style) theme.borderStyle = style
      else problems.push('borderStyle must be none, single, round, double or bold')
    } else if (!Object.hasOwn(terminal, key)) {
      problems.push('Unknown theme key ' + JSON.stringify(oneLine(key)))
    } else if (typeof value === 'string' && (keys.has(value) || value === 'none' || isHex(value))) {
      theme[key as SidebarRole] = value
    } else {
      problems.push(key + ' must be a Claude Code theme key, #rrggbb or none')
    }
  }

  const base = fields.base
  if (base !== undefined && !isHex(base)) problems.push('base must be #rrggbb')
  for (const role of ['bg', 'shadow'] as const) {
    const key = role + 'Opacity'
    const opacity = fields[key]
    if (opacity === undefined) continue
    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      problems.push(key + ' must be a number from 0 to 1')
      continue
    }
    // An invalid role must retain its inherited color, even if that color is hex.
    if (fields[role] !== undefined && fields[role] !== theme[role]) continue
    if (!isHex(theme[role])) problems.push(key + ' requires a #rrggbb ' + role + ' color')
    else if (base === undefined) problems.push(key + ' requires a #rrggbb base')
    else if (isHex(base)) theme[role] = blend(theme[role], base, opacity)
  }
  return { theme, problems }
}

/** Only the custom choice consumes file contents. Unknown choices use terminal. */
export function resolveTheme(choice: unknown, fileText?: string, why?: string): ThemeResult {
  if (choice === 'custom') return parseTheme(fileText, why)
  return { theme: choice === 'pastel' ? pastel : terminal, problems: [] }
}
