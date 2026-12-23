import { expect, test } from 'claude-code/testing'

import { MIN_COLUMNS, MIN_ROWS, NARROW_BELOW_COLUMNS, STRIP_BELOW_ROWS, STRIP_ROWS, OPEN_MIN_ROWS, TABS_MIN_ROWS, layoutOption, pickSize, savedLayout, stripRows } from '../hooks/layout'
import type { LayoutOption, Seat } from '../hooks/layout'
import { DEFAULT_MAIN, DEFAULT_TURN, DEFAULT_USAGE } from '../hooks/core'
import { topRows } from '../hooks/stats'

const TOP = { main: DEFAULT_MAIN, usage: DEFAULT_USAGE, turn: DEFAULT_TURN, receipt: null, masked: 0, now: 0, sessionId: null, attention: null }

const dock = (columns: number, rows: number, tallRows = 10): Seat => ({ placement: 'dock', columns, rows, tallRows })
const OPTIONS: LayoutOption[] = ['auto', 'open', 'tabs', 'strip']

test('the bounds are the ones V3 names', () => {
  expect([MIN_COLUMNS, MIN_ROWS, STRIP_BELOW_ROWS, STRIP_ROWS, NARROW_BELOW_COLUMNS]).toEqual([40, 2, 16, 5, 52])
})

test('hidden under 40 columns or 2 rows, and no forced option overrides it', () => {
  for (const option of OPTIONS) {
    expect([pickSize(dock(39, 50), option), pickSize(dock(120, 1), option), pickSize(dock(0, 0), option)], option).toEqual(['hidden', 'hidden', 'hidden'])
    expect(pickSize(dock(40, 2), option), option).not.toBe('hidden')
  }
})

test('the strip when inline, or under 16 rows', () => {
  expect(pickSize({ placement: 'inline', columns: 200, rows: 60, tallRows: 10 })).toBe('strip')
  expect(pickSize(dock(120, 15))).toBe('strip')
  expect(pickSize(dock(120, 16))).toBe('tall')
  expect(pickSize(dock(45, 15))).toBe('strip')
})

test('narrow under 52 columns, from 16 rows', () => {
  expect([pickSize(dock(51, 40)), pickSize(dock(40, 16)), pickSize(dock(52, 40))]).toEqual(['narrow', 'narrow', 'tall'])
  expect(pickSize(dock(51, 40, 999))).toBe('narrow')
})

test('tall when every shown section fits open, short when one row more is needed', () => {
  expect([pickSize(dock(66, 30, 30)), pickSize(dock(66, 30, 31)), pickSize(dock(66, 30, 0))]).toEqual(['tall', 'short', 'tall'])
})

test('a forced option wins over the inline placement, narrow and the fit on a seat that holds it', () => {
  // A seat under 16 rows would be the strip by itself; a forced size there steps down (B6), tested below.
  const seats: Seat[] = [{ placement: 'inline', columns: 120, rows: 40, tallRows: 10 }, dock(45, 40), dock(66, 30, 99), dock(66, 30, 5)]
  for (const seat of seats) {
    expect([pickSize(seat, 'open'), pickSize(seat, 'tabs'), pickSize(seat, 'strip')], JSON.stringify(seat)).toEqual(['tall', 'short', 'strip'])
  }
})

test('pickSize is total: odd numbers read as none, an unknown need does not fit', () => {
  expect([pickSize(dock(Number.NaN, 40)), pickSize(dock(120, Number.POSITIVE_INFINITY)), pickSize(dock(-5, 40))]).toEqual(['hidden', 'hidden', 'hidden'])
  expect([pickSize(dock(66.9, 16.9, 16)), pickSize(dock(66, 30, Number.NaN)), pickSize(dock(66, 30, -3))]).toEqual(['tall', 'short', 'tall'])
})

test('the strip takes at most 5 rows', () => {
  expect([stripRows(2), stripRows(5), stripRows(15), stripRows(Number.NaN)]).toEqual([2, 5, 5, 0])
})

test('the layout option keeps its four values and reads retired ones as their replacement', () => {
  expect(OPTIONS.map(layoutOption)).toEqual(OPTIONS)
  expect([layoutOption('compact'), layoutOption('wide'), layoutOption('mini'), layoutOption(undefined), layoutOption('OPEN'), layoutOption(3)]).toEqual(['auto', 'auto', 'strip', 'auto', 'auto', 'auto'])
})

test('V17: a saved view layout of compact or wide reads as auto, mini as strip, and none stays none', () => {
  expect([savedLayout('compact'), savedLayout('wide'), savedLayout('mini'), savedLayout('tabs'), savedLayout(null), savedLayout(undefined), savedLayout(7)]).toEqual(['auto', 'auto', 'strip', 'tabs', null, null, 'auto'])
})

test('V3, B6: a forced size that cannot hold its fixed rows steps down: open to tabs, tabs to the strip', () => {
  // The bounds are the fixed rows: the tall stats and one row; the one-row stats, the tab row and a 4-row section.
  expect(OPEN_MIN_ROWS).toBe(topRows('tall', 66, TOP).length + 1)
  expect(TABS_MIN_ROWS).toBe(topRows('narrow', 66, TOP).length + 1 + 4)
  expect([pickSize(dock(66, 22), 'open'), pickSize(dock(66, 21), 'open'), pickSize(dock(66, 17), 'open'), pickSize(dock(66, 16), 'open')]).toEqual(['tall', 'short', 'short', 'strip'])
  expect([pickSize(dock(66, 17), 'tabs'), pickSize(dock(66, 16), 'tabs'), pickSize(dock(66, 2), 'tabs'), pickSize(dock(66, 1), 'tabs')]).toEqual(['short', 'strip', 'strip', 'hidden'])
  expect(pickSize(dock(66, 3), 'strip')).toBe('strip')
})
