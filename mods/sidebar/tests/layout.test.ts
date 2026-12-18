import { describe, expect, test } from 'claude-code/testing'
import { clean, frameCost, openScroll, plan } from '../hooks/layout'
import type { LayoutSeat } from '../hooks/layout'
import { terminal } from '../hooks/theme'

const panel = (id: string, min = 1, want = 20) => ({ id, title: id, min, want, summary: 'ready' })
const seat: LayoutSeat = {
  placement: 'dock', columns: 40, rows: 16,
  frame: { rows: 0, columns: 0 }, folded: new Set(), opened: null,
}

describe('clean', () => {
  test('accepts only panels with bounded, nonblank, control-free names', () => {
    for (const input of [null, undefined, 'panels', {}, 7]) expect(clean(input)).toEqual([])
    const bad = ['', '   ', null, 1, {}, [], 'x'.repeat(81), 'a\n', '\tX', 'x\x1b[31m', 'a\x7f', 'a\x9b', 'a\u2028b']
    expect(clean([false, null, undefined, [], 3, 'x', ...bad.flatMap(value => [
      { id: value, title: 'ok' }, { id: 'ok', title: value },
    ])])).toEqual([])
  })

  test('normalizes heights, order, summary, tone and keep without coercing objects', () => {
    const hostile = { valueOf() { throw new Error('called valueOf') } }
    const result = clean([
      { id: 'a', title: 'A', min: NaN, want: -2, order: Infinity, summary: [], tone: 'constructor', keep: false },
      { ...panel('b', 8.9, 3), order: -1.5, summary: 'ok\x00\t!\r\nhidden', tone: 'good', keep: 'end' },
      { ...panel('c', -5, 500), order: NaN, summary: 'x'.repeat(300) },
      { ...panel('d', 400, 1000) },
      { ...panel('e'), min: hostile, want: true, order: '5' },
      { ...panel('f'), min: '2.7', want: '8.1' },
    ])
    expect(result[0]).toEqual({ id: 'a', title: 'A', min: 1, want: 1, order: 0, summary: '', tone: 'title', keep: 'start' })
    expect(result[1]).toMatchObject({ min: 8, want: 8, order: -1.5, summary: 'ok!', tone: 'good', keep: 'end' })
    expect(result[2]).toMatchObject({ min: 1, want: 200, order: 0, summary: 'x'.repeat(200) })
    expect(result[3]).toMatchObject({ min: 200, want: 200 })
    expect(result[4]).toMatchObject({ min: 1, want: 1, order: 0 })
    expect(result[5]).toMatchObject({ min: 2, want: 8 })
  })

  test('keeps the first 32 distinct valid entries, including after a broken one', () => {
    const items = Array.from({ length: 40 }, (_, i) => panel(String(i)))
    const result = clean([{ get id() { throw new Error('bad field') } }, { id: '0', title: '' },
      panel('0'), { ...panel('0'), title: 'second' }, ...items])
    expect(result.map(p => p.id)).toEqual(items.slice(0, 32).map(p => p.id))
    expect(result[0]?.title).toBe('0')
  })
})

describe('plan', () => {
  const panels = clean([panel('c'), panel('b'), { ...panel('z'), order: -1 }])

  test('hides narrow or short seats before considering placement', () => {
    for (const columns of [NaN, -5, 39.9, Infinity]) expect(plan({ ...seat, columns }, panels).kind).toBe('hidden')
    for (const rows of [NaN, -2, 1.9, Infinity]) expect(plan({ ...seat, placement: 'inline', rows }, panels).kind).toBe('hidden')
    expect(plan({ ...seat, get rows(): number { throw new Error('unavailable') } }, panels).kind).toBe('hidden')
  })

  test('orders summaries by order then id and reserves a line for overflow', () => {
    for (const variation of [{ rows: 15.9 }, { placement: 'inline' as const, rows: 40 }]) {
      const result = plan({ ...seat, ...variation }, panels)
      if (result.kind !== 'line') throw new Error('expected summaries')
      expect(result.lines.map(p => p.id)).toEqual(['z', 'b', 'c'])
      expect(result.more).toBe(0)
    }
    expect(plan({ ...seat, rows: 2 }, panels)).toEqual({ kind: 'line', lines: [panels[2]], more: 2 })
  })

  test('distributes spare rows in draw order, skipping satisfied panels', () => {
    const result = plan({ ...seat, placement: 'full' }, panels)
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.map(s => [s.panel.id, s.rows])).toEqual([['z', 5], ['b', 4], ['c', 4]])
    expect(panels.map(p => p.id)).toEqual(['c', 'b', 'z'])
    const capped = plan(seat, clean([panel('a', 1, 2), panel('b'), panel('c')]))
    if (capped.kind !== 'stack') throw new Error('expected a stack')
    expect(capped.slots.map(s => s.rows)).toEqual([2, 6, 5])
  })

  test('charges frames only on open panels and folds from the bottom until minima fit', () => {
    expect(frameCost(terminal)).toEqual({ rows: 0, columns: 0 })
    expect(frameCost({ ...terminal, shadow: 'text' })).toEqual({ rows: 1, columns: 1 })
    expect(frameCost({ ...terminal, borderStyle: 'round' })).toEqual({ rows: 2, columns: 2 })
    const frame = frameCost({ ...terminal, borderStyle: 'bold', shadow: '#123456' })
    expect(frame).toEqual({ rows: 3, columns: 3 })
    const result = plan({ ...seat, frame }, clean([panel('a', 4), panel('b', 4), panel('c')]))
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.map(s => [s.state, s.rows, s.columns])).toEqual([
      ['open', 10, 37], ['folded', 0, 0], ['folded', 0, 0],
    ])
  })

  test('respects explicit folds and gives the freed rows to the other panels', () => {
    const result = plan({ ...seat, folded: new Set(['b']) }, panels)
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.map(s => [s.state, s.rows])).toEqual([['open', 7], ['folded', 0], ['open', 6]])
    expect(result.slots[1]).toMatchObject({ cut: false, bodyRows: 0 })
  })

  test('reserves one notice row at either kept end, and folds a panel that would get only the notice', () => {
    for (const keep of ['start', 'end']) {
      const single = plan(seat, clean([{ ...panel('a'), keep }]))
      if (single.kind !== 'stack') throw new Error('expected a stack')
      expect(single.slots[0]).toMatchObject({ panel: { keep }, rows: 15, bodyRows: 14, cut: true })
      const result = plan(seat, clean([panel('a', 13, 13), { ...panel('b'), keep }]))
      if (result.kind !== 'stack') throw new Error('expected a stack')
      expect(result.slots[0]).toMatchObject({ rows: 13, bodyRows: 13, cut: false })
      // One row cannot hold min 1 body row and the notice, so it folds (V20).
      expect(result.slots[1]).toMatchObject({ panel: { keep }, state: 'folded', rows: 0, bodyRows: 0 })
    }
  })

  test('opens even a folded panel at full content height in a bounded viewport', () => {
    const result = plan({ ...seat, frame: { rows: 3, columns: 3 }, opened: 'b', folded: new Set(['b']) }, panels)
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.map(s => s.state)).toEqual(['folded', 'open', 'folded'])
    expect(result.slots[1]).toMatchObject({ rows: 10, bodyRows: 20, columns: 37, cut: false })
    expect(plan({ ...seat, opened: 'gone' }, panels)).toEqual(plan(seat, panels))
  })

  test('preserves the opened viewport when even the folded titles would overflow', () => {
    const many = clean(Array.from({ length: 32 }, (_, i) => panel(String(i), 100, 200)))
    const result = plan({ ...seat, opened: '9' }, many)
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.filter(s => s.state === 'open').map(s => [s.panel.id, s.rows, s.bodyRows])).toEqual([['9', 1, 200]])
    expect(result.slots.length).toBe(15)
  })

  test('normalizes fractional and non-finite frame costs and fills large seats only to want', () => {
    const fractional = plan({ ...seat, rows: 16.9, frame: { rows: 2.7, columns: -1 } }, [panel('a')])
    if (fractional.kind !== 'stack') throw new Error('expected a stack')
    expect(fractional.slots[0]).toMatchObject({ rows: 13, bodyRows: 12, columns: 40 })
    const result = plan({ ...seat, columns: 44.8, rows: Number.MAX_VALUE, frame: { rows: NaN, columns: 2.5 } }, panels)
    if (result.kind !== 'stack') throw new Error('expected a stack')
    expect(result.slots.map(s => [s.rows, s.columns, s.cut])).toEqual([[20, 42, false], [20, 42, false], [20, 42, false]])
  })

  test('keeps every viewport and notice inside the seat across seeded layouts', () => {
    const short: string[] = []
    let seed = 0x51deba7
    const draw = (limit: number) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return Math.floor(seed / 0x100000000 * limit)
    }
    for (let trial = 0; trial < 1000; trial++) {
      const entries = clean(Array.from({ length: draw(33) }, (_, i) => ({
        ...panel(String(i), draw(15) + 1, draw(240)), order: draw(4), keep: draw(2) ? 'start' : 'end',
      })))
      const cost = draw(4)
      const input: LayoutSeat = {
        placement: draw(8) === 0 ? 'inline' : draw(2) ? 'full' : 'dock',
        rows: draw(125) - 3 + 0.5, columns: draw(80) + 34,
        frame: { rows: cost, columns: cost },
        folded: new Set(entries.filter(() => draw(4) === 0).map(p => p.id)),
        opened: draw(3) === 0 ? entries[draw(entries.length)]?.id ?? null : null,
      }
      const result = plan(input, entries)
      const label = 'trial ' + trial
      if (input.rows < 2 || input.columns < 40) {
        expect(result.kind, label).toBe('hidden')
      } else if (input.placement === 'inline' || input.rows < 16) {
        if (result.kind !== 'line') throw new Error(label)
        expect(result.lines.length + Number(result.more > 0) <= input.rows, label).toBe(true)
      } else {
        if (result.kind !== 'stack') throw new Error(label)
        let used = result.slots.length
        let open = 0
        for (const slot of result.slots) {
          const { rows, bodyRows, columns, panel } = slot
          expect([rows, bodyRows, columns].every(n => Number.isInteger(n) && n >= 0), label).toBe(true)
          if (slot.state === 'folded') {
            expect(rows + bodyRows, label).toBe(0)
            continue
          }
          open++
          used += cost + rows
          expect(columns + cost, label).toBe(input.columns)
          if (input.opened !== null) {
            expect([panel.id, bodyRows, slot.cut], label).toEqual([input.opened, panel.want, false])
          } else {
            expect(rows >= panel.min && rows <= panel.want, label).toBe(true)
            // V20: a cut never leaves the body under min, so every open panel is drawn.
            if (bodyRows < panel.min) short.push(label)
            expect(slot.cut, label).toBe(rows < panel.want)
            expect(bodyRows + Number(slot.cut), label).toBe(rows)
          }
        }
        if (input.opened !== null) expect(open, label).toBe(1)
        if (open > 0) expect(used <= input.rows, label).toBe(true)
      }
    }
    expect(short).toEqual([])
  })
})

describe('openScroll', () => {
  test('keep start brings the title to the top; keep end brings the row after the body to the bottom', () => {
    expect(openScroll('sidebar', { id: 'log', keep: 'start' })).toEqual({ in: 'sidebar', to: { key: 'title:log' }, block: 'start' })
    expect(openScroll('sidebar', { id: 'log', keep: 'end' })).toEqual({ in: 'sidebar', to: { key: 'end:log' }, block: 'end' })
  })
})
