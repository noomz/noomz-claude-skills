import { expect, test } from 'claude-code/testing'

import { DEFAULT_MAIN, DEFAULT_TURN, DEFAULT_USAGE } from '../hooks/core'
import { STRIP_ORDER, stripLines } from '../hooks/strip'
import type { StripInput } from '../hooks/strip'
import { fitLine } from '../hooks/stats'
import type { Row, Seg } from '../hooks/stats'

const text = (segs: Seg[]) => segs.map(x => x.text).join('')
const line = (rows: Row[], key: string) => rows.find(r => r.key === key) as Extract<Row, { kind: 'line' }>
const presses = (rows: Row[]) => rows.flatMap(r => (r.kind === 'line' ? [...r.left, ...r.right] : [])).filter(x => x.press !== undefined)
const input = (o: Partial<StripInput> = {}): StripInput => ({
  main: { ...DEFAULT_MAIN, isRunning: true, steps: 3, model: 'claude-opus-5-5', effort: 'medium', mode: 'auto', version: '2.1.353' as never },
  usage: { ...DEFAULT_USAGE, pct: 38, limits: [{ kind: 'seven_day', pct: 18 }, { kind: 'five_hour', pct: 42 }] },
  turn: DEFAULT_TURN,
  receipt: null,
  masked: 0,
  now: 200_000,
  sessionId: '7f3a91c2-aaaa-bbbb',
  attention: null,
  model: 'claude-opus-5-5',
  viewed: null,
  todos: { done: 2, total: 5, active: 'redesign the workers section' },
  workers: [],
  idle: 0,
  stale: 0,
  gate: { denied: 2, pending: 0, approvable: 0 },
  use: { skills: 3, servers: 4 },
  isLogShown: true,
  logLine: 'gate denied shell git push',
  ...o,
})

test('V3: the strip is at most five rows; fewer rows drop GATE · USE · LOG, then TODO + WORKERS, then the stats', () => {
  for (let n = 2; n <= 8; n++) expect(stripLines(input(), 100, n).map(r => r.key), `${n}`).toEqual([...(STRIP_ORDER[Math.min(5, n) - 2] ?? [])])
  expect(stripLines(input(), 100, 1).map(r => r.key)).toEqual(['strip-status'])
  expect(stripLines(input(), 100, 0)).toEqual([])
})

test('the status row: state, turn, steps, model, effort and mode; then the masked count, the version and the session id to copy', () => {
  const rows = stripLines(input({ masked: 2 }), 100, 5)
  expect(text(line(rows, 'strip-status').left)).toBe('● working · TURN — · 3 steps · Opus 5.5 · medium · auto')
  expect(text(line(rows, 'strip-status').right)).toBe('2 masked · v2.1.353  7f3a91c2 ⧉')
  expect(presses(rows).map(p => p.press)).toEqual(['copy-id'])
  expect(text(line(stripLines(input({ sessionId: null }), 100, 5), 'strip-status').right)).toBe('v2.1.353  —')
})

test('V23: TURN in the status row: a clock and edits while working, the last result and duration when idle, a dash with neither; edits drop first and the clock stays', () => {
  const main = { ...input().main, version: '2.1.353' as never }
  const receipt = { durationMs: 252_000, agents: 2, edits: 6, errors: 0, costDelta: 0.12, reason: 'answer' }
  const running = input({ main, turn: { ...DEFAULT_TURN, startedAt: 116_000, edits: 6 }, receipt })
  const at = (d: StripInput, W: number) => {
    const r = line(stripLines(d, W, 5), 'strip-status')
    const f = fitLine(r.left, r.right, W)
    // Cells by hand: every character this row draws is one cell.
    expect([...text(f.left)].length + 1 + [...text(f.right)].length, `${W}`).toBeLessThanOrEqual(W)
    expect(text(f.right), `${W}`).toContain('7f3a91c2 ⧉')
    return f
  }
  expect(text(at(running, 120).left)).toBe('● working · TURN 1:24 · 6 edits · 3 steps · Opus 5.5 · medium · auto')
  expect(at(running, 120).left.find(s => s.since !== undefined)?.since).toBe(116_000)
  expect(text(at(running, 80).left)).toBe('● working · TURN 1:24 · 3 steps · Opus 5.5 · medium · auto')
  const idle = { ...running, main: { ...main, isRunning: false } }
  expect(text(at(idle, 120).left)).toBe('○ idle · TURN ✓ 4m12s · 3 steps · Opus 5.5 · medium · auto')
  expect(text(at({ ...idle, receipt: { ...receipt, reason: 'aborted' } }, 120).left)).toContain('TURN ✗ 4m12s')
  expect(text(at({ ...idle, receipt: null }, 120).left)).toContain('TURN —')
  for (let W = 40; W <= 120; W++) {
    const [a, b] = [text(at(running, W).left), text(at({ ...running, masked: 1234, turn: { ...running.turn, edits: 1234 } }, W).left)]
    for (const t of [a, b]) expect(t, `${W}`).toContain('1:24')
    expect(text(at(idle, W).left), `${W}`).toContain('✓ 4m12s')
  }
})

test('the stats row: context, speed and cache, then QUOTA 5h before 7d; a dash for each unknown', () => {
  const rows = stripLines(input(), 100, 5)
  expect(text(line(rows, 'strip-stats').left)).toMatch(/^CTX ████░░░░░░ 38% {3}SPEED — {3}CACHE —$/)
  expect(text(line(rows, 'strip-stats').right)).toBe('QUOTA 5h 42% · 7d 18%')
  const known = stripLines(input({ main: { ...input().main, speedHistory: [20, 61.4], cachePct: 94 } }), 100, 5)
  expect(text(line(known, 'strip-stats').left)).toMatch(/SPEED .+ 61\.4 tok\/s {3}CACHE 94%$/)
})

test('the attention row is always drawn: empty, or the notice with review; main view takes its place while a transcript is viewed', () => {
  expect(text(line(stripLines(input(), 100, 5), 'strip-attention').left)).toBe('')
  const ask = stripLines(input({ attention: { text: '! 1 pending', tone: 'amber', review: true } }), 100, 2)
  expect(text(line(ask, 'strip-attention').left)).toBe('! 1 pending')
  expect(presses(ask).find(p => p.press === 'gate-review')?.text).toBe('review ▸')
  const viewed = stripLines(input({ viewed: 'a1', attention: { text: '! 1 pending', tone: 'amber', review: true } }), 100, 2)
  expect(presses(viewed).find(p => p.press === 'view-main')).toMatchObject({ text: 'main view', hotkey: 'm' })
  expect(presses(viewed).some(p => p.press === 'gate-review')).toBe(false)
})

test('TODO shows done of total and the active one; WORKERS names live workers in half the row, then +N, and counts stale ones', () => {
  const workers = Array.from({ length: 5 }, (_, i) => ({ name: `worker number ${i}`, tone: 'good' as const, since: 100_000 + i }))
  const rows = stripLines(input({ workers, stale: 1, idle: 1 }), 80, 5)
  expect(text(line(rows, 'strip-work').left)).toBe('TODO 2/5 ▶ redesign the workers section')
  const right = line(rows, 'strip-work').right
  expect(text(right).length).toBeLessThanOrEqual(40 + '  1 stale'.length)
  expect(text(right)).toMatch(/^WORKERS ● worker number… 1:4\d(  ● worker number… 1:4\d)*  \+\d  1 stale$/)
  expect(right.filter(s => s.since !== undefined).length).toBeGreaterThanOrEqual(1)
  expect(text(line(stripLines(input({ idle: 3 }), 80, 5), 'strip-work').right)).toBe('WORKERS 3 done')
  expect(text(line(stripLines(input({ todos: { done: 0, total: 0, active: null } }), 80, 5), 'strip-work').left)).toBe('TODO —')
})

test('GATE says what waits before what was denied, and is left out when hidden; USE and LOG follow', () => {
  expect(text(line(stripLines(input(), 100, 5), 'strip-more').left)).toBe('GATE 2 denied   USE 3 skills · 4 mcp   LOG gate denied shell git push')
  expect(text(line(stripLines(input({ gate: { denied: 2, pending: 1, approvable: 1 } }), 100, 5), 'strip-more').left)).toMatch(/^GATE 1 pending · 1 approvable {3}/)
  expect(text(line(stripLines(input({ gate: null, use: { skills: 0, servers: null }, logLine: null }), 100, 5), 'strip-more').left)).toBe('USE 0 skills · — mcp   LOG —')
})

test('under 80 columns the status and stats rows fit the width: fewer words, every part still named', () => {
  const d = input({ masked: 2, main: { ...input().main, speedHistory: [20, 61.4], cachePct: 94 } })
  const width = (segs: Seg[]) => [...text(segs)].length
  for (const W of [40, 52, 79]) {
    const rows = stripLines(d, W, 5)
    for (const key of ['strip-status', 'strip-stats']) {
      const raw = line(rows, key)
      const r = fitLine(raw.left, raw.right, W)
      expect(width(r.left) + 1 + width(r.right), `${W} ${key}`).toBeLessThanOrEqual(W)
    }
    expect(text(line(rows, 'strip-stats').left)).toMatch(/CTX 38% · SPEED 61\.4 · CACHE 94%/)
    expect(text(line(rows, 'strip-status').right)).toBe('2× · 7f3a91c2 ⧉')
  }
  expect(text(line(stripLines(d, 52, 5), 'strip-stats').right)).toBe('5h 42% · 7d 18%')
  expect(text(line(stripLines(d, 40, 5), 'strip-stats').right)).toBe('5h 42%')
})
