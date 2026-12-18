import { describe, expect, test } from 'claude-code/testing'
import { parseTheme, pastel, resolveTheme, terminal } from '../hooks/theme'

describe('resolveTheme', () => {
  test('terminal follows Claude Code colors and pastel uses fixed RGB colors', () => {
    expect(terminal).toEqual({
      text: 'text', dim: 'subtle', title: 'text', accent: 'claude',
      good: 'success', warn: 'warning', bad: 'error', info: 'suggestion',
      border: 'subtle', bg: 'none', shadow: 'none', borderStyle: 'none',
    })
    expect(pastel.borderStyle).toBe('none')
    expect(pastel.shadow).toBe('none')
    for (const [role, color] of Object.entries(pastel)) {
      if (role !== 'shadow' && role !== 'borderStyle') expect(color, role).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  test('only custom reads the supplied contents or reports a file error', () => {
    for (const choice of ['terminal', 'other', 'constructor', null, {}, 0]) {
      expect(resolveTheme(choice, '{')).toEqual({ theme: terminal, problems: [] })
    }
    expect(resolveTheme('pastel', undefined, 'denied')).toEqual({ theme: pastel, problems: [] })
    expect(resolveTheme('custom', '{"good":"merged"}')).toEqual({ theme: { ...terminal, good: 'merged' }, problems: [] })
    const missing = resolveTheme('custom', undefined, 'permission\ndenied')
    expect(missing.theme).toEqual(terminal)
    expect(missing.problems).toHaveLength(1)
    expect(missing.problems[0]).toMatch(/themeFile.*permission denied/)
  })
})

describe('parseTheme', () => {
  test('defaults to terminal and overlays only supplied roles and border style', () => {
    expect(parseTheme('{}')).toEqual({ theme: terminal, problems: [] })
    const colors = {
      text: 'inverseText', dim: 'inactive', title: 'planMode', accent: '#Aa11BB',
      good: 'diffAddedWord', bad: 'diffRemovedDimmed', warn: 'permission', info: 'ide',
      border: 'promptBorder', shadow: 'bashBorder', bg: 'none',
    }
    for (const borderStyle of ['none', 'single', 'round', 'double', 'bold']) {
      const input = JSON.stringify({ extends: 'pastel', ...colors, borderStyle })
      expect(parseTheme(input)).toEqual({ theme: { ...colors, borderStyle }, problems: [] })
    }
    expect(parseTheme('{"extends":"pastel","info":"remember"}')).toEqual({
      theme: { ...pastel, info: 'remember' }, problems: [],
    })
  })

  test('falls back to terminal with one reason for missing content, invalid JSON or a non-object', () => {
    for (const [text, problem] of [
      [undefined, /themeFile.*missing/], ['', /JSON/], ['{', /JSON/], ['[]', /object/],
      ['null', /object/], ['true', /object/], ['"pastel"', /object/],
    ] as const) {
      const result = parseTheme(text)
      expect(result.theme).toEqual(terminal)
      expect(result.problems).toHaveLength(1)
      expect(result.problems[0]).toMatch(problem)
    }
  })

  test('rejects unknown parents while preserving valid overrides', () => {
    const result = parseTheme('{"extends":"custom","warn":"#abcdef"}')
    expect(result.theme).toEqual({ ...terminal, warn: '#abcdef' })
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toContain('extends')
  })

  test('rejects unknown properties, including prototype names, with one line per name', () => {
    const result = parseTheme('{"extends":"pastel","weird\\nkey":true,"__proto__":{},"toString":"text","constructor":1}')
    expect(result.theme).toEqual(pastel)
    expect(result.problems).toHaveLength(4)
    for (const key of ['weird key', '__proto__', 'toString', 'constructor']) {
      expect(result.problems.filter(line => line.includes(key))).toHaveLength(1)
    }
  })

  test('keeps inherited values for bad colors and border styles', () => {
    for (const bad of ['#ffcc0080', 'rgba(1,2,3,0.3)', 'hsl(1,2%,3%)', 'blue', '#123', '#00zz00', 'text\n', 1, false, null, [], {}]) {
      const result = parseTheme(JSON.stringify({ extends: 'pastel', text: bad, borderStyle: 'dashed', accent: 'claude' }))
      expect(result.theme).toEqual({ ...pastel, accent: 'claude' })
      expect(result.problems).toHaveLength(2)
      expect(result.problems.some(line => line.includes('text'))).toBe(true)
      expect(result.problems.some(line => line.includes('borderStyle'))).toBe(true)
    }
  })

  test('blends both colors independently over the same base and rounds each RGB channel', () => {
    const result = parseTheme(JSON.stringify({
      extends: 'terminal', base: '#102030', bg: '#ffeE00', bgOpacity: 0.5,
      shadowOpacity: 0.25, shadow: '#000000',
    }))
    expect(result).toEqual({ theme: { ...terminal, bg: '#888718', shadow: '#0c1824' }, problems: [] })
    expect(parseTheme('{"extends":"pastel","base":"#ffffff","bgOpacity":0.5}')).toEqual({
      theme: { ...pastel, bg: '#8b8e92' }, problems: [],
    })
  })

  test('accepts zero and full opacity', () => {
    const result = parseTheme('{"base":"#987654","bg":"#010203","bgOpacity":0,"shadow":"#ff4400","shadowOpacity":1}')
    expect(result).toEqual({ theme: { ...terminal, bg: '#987654', shadow: '#ff4400' }, problems: [] })
  })

  test('reports unusable opacity and preserves theme keys or none', () => {
    const result = parseTheme('{"base":"#ffffff","bg":"subtle","bgOpacity":0.5,"shadowOpacity":0.3}')
    expect(result.theme).toEqual({ ...terminal, bg: 'subtle' })
    expect(result.problems).toHaveLength(2)
    expect(result.problems.some(line => line.includes('bgOpacity'))).toBe(true)
    expect(result.problems.some(line => line.includes('shadowOpacity'))).toBe(true)
  })

  test('falls back to opaque colors for bad opacity or a missing or invalid base', () => {
    for (const bad of [-0.1, 1.1, '0.3', null, {}, false]) {
      const result = parseTheme(JSON.stringify({ extends: 'pastel', base: '#000000', bgOpacity: bad }))
      expect(result.theme).toEqual(pastel)
      expect(result.problems).toHaveLength(1)
      expect(result.problems[0]).toContain('bgOpacity')
    }
    for (const base of [undefined, 'subtle', '#abcdef99', false, null]) {
      const result = parseTheme(JSON.stringify({ extends: 'pastel', base, bgOpacity: 0.5 }))
      expect(result.theme).toEqual(pastel)
      expect(result.problems).toHaveLength(1)
      expect(result.problems[0]).toContain('base')
    }
  })

  test('does not blend a fallback color after an invalid override', () => {
    const result = parseTheme('{"extends":"pastel","base":"#ffffff","bg":"#abcdefff","bgOpacity":0.4}')
    expect(result.theme).toEqual(pastel)
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toContain('bg')
  })
})
