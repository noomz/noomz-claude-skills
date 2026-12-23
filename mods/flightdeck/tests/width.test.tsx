import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_GATE, normalizeCard, shorten } from '../hooks/core'
import type { DenialRow } from '../hooks/grants'
import type { SafeText } from '../hooks/hygiene'
import { LOG_ROWS, gateRows, logRowsOf, todoRows, workerColumns, workerRows } from '../hooks/sections'
import type { GateInput } from '../hooks/sections'
import { fitLine, rowsHeight } from '../hooks/stats'
import type { Row, Seg } from '../hooks/stats'
import { stripLines } from '../hooks/strip'
import type { StripInput } from '../hooks/strip'
import { clipCells, cutCells, padCells, textCells, wrapRows } from '../hooks/width'
import type { AgentCard, Check, LogLine } from '../types'
import { stateStoreWithoutRedraw } from './store'

// V33: every measure counts terminal cells. The cells of each character below are stated by hand and added
// up here, never by the code under test, so a wrong rule cannot agree with itself.

const at = String.fromCodePoint
const FAMILY = at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)
const HEART = at(0x2764, 0xfe0f)
const THUMB = at(0x1f44d, 0x1f3fd)
const FLAG = at(0x1f1f9, 0x1f1ed)
const KEYCAP = at(0x31, 0xfe0f, 0x20e3)
/** No composed form exists, so masking's NFKC keeps the mark apart. */
const MARKED = 'q' + at(0x301)
const THAI = at(0x0e17, 0x0e35, 0x0e48)
/** A Hindi vowel sign: Unicode calls it a spacing mark, yet it takes no cell of its own. */
const HINDI = at(0x0915, 0x093f)
const CELLS: [string, number][] = [
  [FAMILY, 2], [HEART, 2], [THUMB, 2], [FLAG, 2], [KEYCAP, 2], [MARKED, 1], [THAI, 1], [HINDI, 1],
  ['界', 2], ['각', 2], ['Ａ', 2], ['ｱ', 1], ['😀', 2], ['✅', 2],
]
/** Marks the pane draws itself, one cell each, though Unicode lists some of them as emoji. */
const OWN_MARKS = '●■█░·—…▶▸▾✓✗○◐⧉⟲×├│└━▁'

/** The cells of a drawn string from the table; a character outside it is one cell, a torn piece of one fails. */
const cellsOf = (drawn: string) => {
  let rest = drawn
  let n = 0
  for (const [c, w] of CELLS) {
    n += (rest.split(c).length - 1) * w
    rest = rest.split(c).join('')
  }
  expect(rest, 'a character was cut apart').toMatch(/^[ -~●■█░·—…▶▸▾✓✗○◐⧉⟲×├│└━▁]*$/)
  return n + rest.length
}
const segCells = (x: Seg) => (x.since !== undefined && x.text === '' ? 5 : cellsOf(x.text)) + (x.press !== undefined && x.hotkey ? 3 : 0)
const sum = (segs: Seg[]) => segs.reduce((n, x) => n + segCells(x), 0)
const lineCells = (left: Seg[], right: Seg[]) => sum(left) + (right.length > 0 ? 1 + sum(right) : 0)

const s = (x: string) => x as SafeText
const text = (segs: Seg[]) => segs.map(x => x.text).join('')
const lines = (rows: Row[]) => rows.filter((r): r is Extract<Row, { kind: 'line' }> => r.kind === 'line')
const presses = (rows: Row[]) => lines(rows).flatMap(r => [...r.left, ...r.right]).map(x => x.press).filter(Boolean)

test('V33: a wide character or an emoji is two cells, a mark none, and the pane\'s own marks one', () => {
  for (const [c, w] of CELLS) expect(textCells(`a${c}${c}b`), c).toBe(2 + 2 * w)
  for (const c of OWN_MARKS) expect(textCells(c), c).toBe(1)
  expect(textCells('')).toBe(0)
  expect(textCells('plain text')).toBe(10)
})

test('V33: a cut lands between whole characters and never goes over; a pad fills to the cell', () => {
  for (const [c, w] of CELLS) {
    const long = c.repeat(30)
    for (let n = 1; n <= 12; n++) {
      expect(cellsOf(cutCells(long, n)), `${c} ${n}`).toBe(Math.floor(n / w) * w)
      expect(cellsOf(clipCells(long, n)), `${c} ${n}`).toBeLessThanOrEqual(n)
      expect(cellsOf(shorten(long, n)), `${c} ${n}`).toBeLessThanOrEqual(n)
    }
    expect(cellsOf(padCells(c, 9))).toBe(9)
  }
  expect(clipCells('界界', 4)).toBe('界界')
  expect(clipCells('abc', 0)).toBe('')
  // A cut that would fall inside a mask still drops the mark whole.
  expect(shorten('界界 [masked] tail', 9)).toBe('界界…')
})

test('V10, V33: a wrapped subject counts its indent, and a wide character never straddles the edge', () => {
  expect(wrapRows(`  ${'a'.repeat(38)}`, 40)).toBe(1)
  // From here to the emoji, counts read off a real terminal: 40 columns, Claude Code 2.1.354.
  expect(wrapRows(`  ${'a'.repeat(39)}`, 40)).toBe(2)
  expect(wrapRows(`  echo ${'界'.repeat(20)}`, 40)).toBe(2)
  expect(wrapRows(`  echo ${'界'.repeat(40)}`, 40)).toBe(3)
  for (const c of [HEART, THUMB, FLAG, '😀']) expect(wrapRows(`  ${c.repeat(41)}`, 40), c).toBe(3)
  expect(wrapRows(`  ${FAMILY.repeat(41)}`, 40)).toBe(3)
  // 41 columns hold 20 wide characters, not 20 and a half.
  expect(wrapRows('界'.repeat(41), 41)).toBe(3)
  expect(wrapRows(MARKED.repeat(40), 40)).toBe(1)
})

const refused = (id: string, detail: string): Check => ({ id, bucket: 'shell', detail: s(detail), agentId: null, at: 1, verdict: 'deny', by: 'refused', refuser: 'person', approvable: true, retriedAt: null }) as never
const gate = (subject: string): GateInput => ({
  gate: DEFAULT_GATE,
  rows: [{ check: refused('w', subject), grant: null, status: 'approvable' } as unknown as DenialRow],
  open: null, armed: null, intervention: true, liveGrants: 0, decider: 'you', gateLabel: 'GATE',
  lineOf: () => subject,
  agentOf: () => null,
})

test('V10, V33: approve is drawn only where the rows the wide subject really takes fit', () => {
  for (const [c, w] of CELLS) {
    const subject = `echo ${c.repeat(40 / w)}`
    for (const W of [40, 41]) {
      const rows = gateRows(gate(subject), W, false)
      const wrap = rows.find(r => r.kind === 'wrap') as Extract<Row, { kind: 'wrap' }>
      expect(wrap.text, c).toBe(`  ${subject}`)
      // Two cells of indent, "echo", then 40 cells that need a row of their own.
      expect(wrap.rows, `${c} ${W}`).toBe(2)
      expect(presses(rows), c).toContain('ok-w')
      const whole = rowsHeight(rows)
      expect(presses(gateRows(gate(subject), W, false, whole)), c).toContain('ok-w')
      // One row fewer and the subject would run past the pane: the refusal goes whole, approve with it.
      expect(presses(gateRows(gate(subject), W, false, whole - 1)), c).not.toContain('ok-w')
    }
  }
})

const card = (id: string, o: Partial<AgentCard> = {}): AgentCard => ({ ...normalizeCard({ id }), type: s('Explore'), spawnedAt: 1_000, ...o })

test('V30, V31, V33: every row fits and every lane shares one column with wide, emoji and combining text, from 40 columns', () => {
  for (const [c] of CELLS) {
    const long = c.repeat(30)
    const native = [card('n1', { description: s(long) }), card('n2', { parentId: 'n1', description: s(`x${long}`) }), card('n3', { description: s(c) }), card('st', { description: s(long), status: 'stale' })]
    const log: LogLine[] = Array.from({ length: LOG_ROWS }, () => ({ at: 0, who: s(long), text: s(long), agentId: null, kind: 'info' }))
    for (const W of [40, 41, 51, 52, 80]) {
      const workers = lines(workerRows({ native, external: [], managed: [], live: 3, review: 1, completed: 0, completedOpen: false, viewed: null, expanded: null, viewDeny: null, cards: native, loops: [], now: 2_000 }, W, true))
      const logs = lines(logRowsOf(log, LOG_ROWS, true, null))
      const rows = [
        ...workers,
        ...logs,
        ...lines(gateRows(gate(`echo ${long}`), W, false)),
        ...lines(todoRows([{ id: 't1', text: s(long), isDone: false, isActive: true }, { id: 't2', text: s(`x${long}`), isDone: true }], W, true, 9, true)),
      ]
      for (const r of rows) {
        const f = fitLine(r.left, r.right, W)
        expect(lineCells(f.left, f.right), `${c} ${W} ${r.key}`).toBeLessThanOrEqual(W)
      }
      const col = workerColumns(W)
      for (const r of workers.filter(x => x.key.startsWith('worker-'))) {
        const lane = r.left.findIndex(x => /^[·█]+$/.test(x.text))
        expect(sum(r.left.slice(0, lane)), `${c} ${W} ${r.key}`).toBe(col.num + col.name + 1)
      }
      // LOG's text starts in one column whatever the name before it: "--:-- ", then nine cells.
      for (const r of logs.filter(x => /^log-\d/.test(x.key))) expect(sum(r.left.slice(0, 2)), `${c} ${r.key}`).toBe(15)
    }
  }
})

test('V33: the strip keeps WORKERS to half the row by cells', () => {
  for (const [c] of CELLS) {
    const d = {
      main: { model: '', effort: '', mode: '', steps: 0, isRunning: false, speed: null, cachePct: null, version: null, speedHistory: [], cache: null },
      usage: { pct: null, tokens: null, window: 0, costUsd: null, limits: [], compactions: 0, lastCompactAt: null },
      turn: { edits: 0, errorStreak: 0, errors: 0, startedAt: 0, costAtStart: null },
      receipt: null, masked: 0, now: 2_000, sessionId: null, attention: null, model: '', viewed: null,
      todos: { done: 0, total: 0, active: null }, idle: 0, stale: 0, gate: null, use: { skills: 0, servers: null }, isLogShown: true, logLine: null,
      workers: Array.from({ length: 4 }, () => ({ name: c.repeat(30), tone: 'good', since: null })),
    } as unknown as StripInput
    const work = lines(stripLines(d, 100, 5)).find(r => r.key === 'strip-work')!
    expect(sum(work.right), c).toBeLessThanOrEqual(50)
    expect(text(work.right), c).toContain(c)
  }
})

test('V10, V33: the narrow pane draws a refused CJK and emoji command whole, with its approve', async ($, on) => {
  stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }) as never)
  on('tool.check', () => ({ decision: 'ask' }))
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }) as never)
  const no = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
  on('tool.call', () => ({ result: `Error: ${no}`, text: no, isError: true }) as never)
  // Masking drops joiners before a subject is kept, so a joined emoji is drawn, and measured, as its parts.
  const words = `${'界'.repeat(20)} ${THUMB.repeat(3)} ${MARKED}`
  await $.tool.call({ tool: 'Bash', command: `touch ${words}`, tool_use_id: 'wide' } as never)
  const ui = await $.ui.mount({
    plugin: 'flightdeck', component: 'Pane', requestId: 'flightdeck', surface: 'terminal',
    props: { title: 'Flightdeck', isFocused: true, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  } as never)
  expect(await ui.find({ key: 'ok-wide' })).toBeDefined()
  expect(JSON.stringify(await ui.drawn())).toContain(words)
  await ui.unmount()
})
