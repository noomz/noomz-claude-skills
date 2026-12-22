import { expect, mock, test } from 'claude-code/testing'
import type { UiCopyResult } from 'claude-code'
import type { On } from './store'
import { DEFAULT_MAIN, DEFAULT_TURN, DEFAULT_USAGE } from '../hooks/core'
import { DASH, LABEL_COLUMNS, fitLine, narrowBarWidth, quotaSlots, rowKeys, topRows } from '../hooks/stats'
import type { Row, Seg, TopInput } from '../hooks/stats'

const EMPTY: TopInput = { main: DEFAULT_MAIN, usage: DEFAULT_USAGE, turn: DEFAULT_TURN, receipt: null, masked: 0, now: 10_000_000, sessionId: null, attention: null }
const FULL: TopInput = {
  main: { ...DEFAULT_MAIN, model: 'claude-opus-5-5', effort: 'medium', mode: 'auto', isRunning: true, steps: 12, version: '2.1.353' as never, speedHistory: [40, 97, 61.4], cachePct: 94, cache: { read: 1_200_000, fresh: 48_000 } },
  usage: { ...DEFAULT_USAGE, pct: 38, tokens: 76_000, window: 200_000, costUsd: 3.42, limits: [{ kind: 'seven_day', pct: 18, resetsAt: 10_000_000 + 4 * 86_400_000 }, { kind: 'five_hour', pct: 84, resetsAt: 10_000_000 + 130 * 60_000 }] },
  turn: { ...DEFAULT_TURN, startedAt: 9_916_000, edits: 6 },
  receipt: { durationMs: 252_000, agents: 2, edits: 6, errors: 0, costDelta: 0.41, reason: 'answer' },
  masked: 2,
  now: 10_000_000,
  sessionId: '7f3a91c2-0000-4000-8000-000000000000',
  attention: { text: '! 1 pending', tone: 'amber', review: true },
}
const SIZES = ['tall', 'short', 'narrow'] as const
const text = (segs: Seg[]) => segs.map(s => s.text).join('')
const byKey = (rows: Row[], key: string) => rows.find(r => r.key === key) as Extract<Row, { kind: 'line' }>

test('V1: every size draws the same rows in the same order whether values are known, unknown or something waits', () => {
  for (const size of SIZES) {
    for (const width of size === 'narrow' ? [40, 51] : [52, 66, 120]) {
      const keys = rowKeys(topRows(size, width, EMPTY))
      expect(rowKeys(topRows(size, width, FULL)), `${size} ${width}`).toEqual(keys)
      expect(rowKeys(topRows(size, width, { ...EMPTY, attention: FULL.attention })), `${size} ${width}`).toEqual(keys)
      expect(keys.slice(0, 4)).toEqual(['top-status', 'top-session', 'top-model', 'top-attention'])
      expect(keys.at(-1)).toBe('rule')
    }
  }
  expect(topRows('tall', 66, EMPTY).length).toBe(21)
  expect(topRows('narrow', 40, EMPTY).length).toBe(12)
})

test('V1, V8: an unknown value draws a dash in its place', () => {
  const rows = topRows('tall', 66, EMPTY)
  for (const key of ['top-session', 'top-model', 'stat-context']) expect(text(byKey(rows, key).right)).toBe(DASH)
  const narrow = topRows('narrow', 40, EMPTY)
  for (const key of ['stat-context', 'stat-speed', 'stat-cache', 'stat-quota-0', 'stat-quota-1']) expect(text(byKey(narrow, key).right), key).toBe(DASH)
  expect(byKey(rows, 'top-attention').left).toEqual([])
})

test('V5: in narrow every bar starts in the label column and has one width, known or not', () => {
  for (const width of [40, 45, 51]) {
    for (const d of [EMPTY, FULL]) {
      const rows = topRows('narrow', width, d)
      for (const key of ['stat-context', 'stat-speed', 'stat-cache', 'stat-quota-0', 'stat-quota-1']) {
        const [label, ...bar] = byKey(rows, key).left
        expect(label?.text.length, key).toBe(LABEL_COLUMNS)
        expect(text(bar).length, `${key} ${width}`).toBe(narrowBarWidth(width))
      }
    }
  }
})

test('V7: the model row names the engine version, shorter in narrow, a dash when unknown', () => {
  expect(text(byKey(topRows('tall', 66, FULL), 'top-model').right)).toBe('Claude Code 2.1.353')
  expect(text(byKey(topRows('narrow', 40, FULL), 'top-model').right)).toBe('v2.1.353')
  expect(text(byKey(topRows('tall', 66, FULL), 'top-model').left)).toBe('Opus 5.5 · medium · last: auto')
})

test('V8: SPEED shows the last rate, average and peak; CACHE the hit percent with read and new counts', () => {
  const flat = JSON.stringify(topRows('tall', 66, FULL))
  for (const s of ['"61.4"', '"avg 66.1"', '"peak 97.0"', '"94%"', '"read 1.2M"', '"new 48k"']) expect(flat.includes(s), s).toBe(true)
})

test('V9: QUOTA keeps 5h then 7d in two slots, marks extra limits, and warns from 80 percent', () => {
  const extra = { kind: 'seven_day_opus', pct: 5, resetsAt: null }
  const { slots, more } = quotaSlots([extra, ...FULL.usage.limits])
  expect([slots[0]?.kind, slots[1]?.kind, more]).toEqual(['five_hour', 'seven_day', 1])
  expect(quotaSlots([]).slots).toEqual([null, null])
  const rows = topRows('narrow', 40, { ...FULL, usage: { ...FULL.usage, limits: [...FULL.usage.limits, extra] } })
  expect(byKey(rows, 'stat-quota-0').left.find(s => s.text.includes('█'))?.tone).toBe('warn')
  expect(byKey(rows, 'stat-quota-1').left.find(s => s.text.includes('█'))?.tone).toBe('accent')
  expect(text(byKey(rows, 'stat-quota-1').right)).toBe('18% 4d0h +1')
  expect(JSON.stringify(topRows('tall', 66, FULL)).includes('"$3.42"')).toBe(true)
})

test('V23: TURN is two rows in tall and short and one in narrow, a ticking clock while running and a dash when idle with no receipt', () => {
  for (const size of ['tall', 'short'] as const) {
    const rows = topRows(size, 66, FULL)
    expect(byKey(rows, 'stat-turn').left.find(s => s.since !== undefined)?.since).toBe(FULL.turn.startedAt)
    expect(text(byKey(rows, 'stat-turn-last').left)).toBe('last ✓ 4m12s · 2 agents · 6 edits · 0 errors')
    expect(text(byKey(topRows(size, 66, EMPTY), 'stat-turn').left)).toBe(`TURN ${DASH}`)
  }
  const narrow = topRows('narrow', 40, FULL)
  expect(rowKeys(narrow).filter(k => k.startsWith('stat-turn'))).toEqual(['stat-turn'])
  // A finished turn drops whole parts: agents first, then the cost, the edits, the errors; never its result.
  const idle = { ...FULL, main: { ...FULL.main, isRunning: false } }
  const last = (W: number, receipt = FULL.receipt) => {
    const r = byKey(topRows('narrow', W, { ...idle, receipt }), 'stat-turn')
    const f = fitLine(r.left, r.right, W)
    return `${text(f.left)}|${text(f.right)}`
  }
  expect(last(51)).toMatch(/^TURN {5}✓ 4m12s · 6 edits · 0 errors\|\+\$/)
  expect(last(40)).toBe('TURN     ✓ 4m12s · 6 edits · 0 errors|')
  expect(last(40, { ...FULL.receipt!, edits: 12_345, errors: 6_789 })).toBe('TURN     ✓ 4m12s · 6789 errors|')
})

// ---------------------------------------------------------------- the pane

const engine = (on: On, id = 'sess-1234') => {
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: id }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('agent.list', () => ({ value: [] }) as never)
}
const pane = (bodyColumns: number) => ({
  plugin: 'flightdeck',
  component: 'Pane' as const,
  requestId: 'flightdeck',
  surface: 'terminal' as const,
  props: { title: 'Flightdeck', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 70 }, view: {} },
})
const topKeys = (tree: unknown): string[] => {
  const find = (n: unknown): { children?: unknown[] } | null => {
    if (!n || typeof n !== 'object') return null
    const el = n as { key?: string; props?: { key?: string }; children?: unknown[] }
    if (el.props?.key === 'top') return el
    for (const c of el.children ?? []) {
      const hit = find(c)
      if (hit) return hit
    }
    return null
  }
  return (find(tree)?.children ?? []).map(c => (c as { props?: { key?: string } }).props?.key ?? '')
}

test('V1: an ask that comes and goes fills the reserved attention row and moves no other row', async ($, on) => {
  engine(on)
  on('tool.check', () => ({ decision: 'ask' }))
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  await $.turn.start({ text: 'go', turnId: 'A1' })
  const before = new Map<number, string[]>()
  for (const cols of [40, 66]) {
    const quiet = await $.ui.mount(pane(cols))
    before.set(cols, topKeys(await quiet.drawn()))
    expect(await quiet.find({ text: /pending/ })).toBeUndefined()
    await quiet.unmount()
    expect(before.get(cols)?.length, `cols=${cols}`).toBe(cols < 52 ? 12 : 21)
  }
  await $.tool.check({ tool: 'Read', input: { file_path: '/a' }, tool_use_id: 'k1' })
  for (const cols of [40, 66]) {
    const asking = await $.ui.mount(pane(cols))
    expect(topKeys(await asking.drawn()), `cols=${cols}`).toEqual(before.get(cols))
    expect(await asking.find({ type: 'Text', text: /^! 1 pending$/ })).toBeDefined()
    // GATE is drawn (open in tall, the tab that opens by itself in narrow), so no review press is offered.
    expect(await asking.find({ key: 'gate-denied' })).toBeDefined()
    expect(await asking.find({ key: 'gate-review' })).toBeUndefined()
    await asking.unmount()
  }
})

test('V6: the session id is a Button; a press copies it to the surface it came from and says so on the attention row', async ($, on) => {
  engine(on)
  const copies: { text: string; surface?: string }[] = []
  let refuse = false
  on('ui.copy', (_$, e) => {
    copies.push({ text: e.text, surface: e.surface })
    const value: UiCopyResult = refuse ? { isCopied: false, reason: 'no-clipboard' } : { isCopied: true }
    return { value }
  })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  let ui = await $.ui.mount(pane(66))
  const button = await ui.find({ key: 'copy-id' })
  expect(button?.props.label).toBe('sess-1234 ⧉')
  await ui.press({ key: 'copy-id' })
  expect(copies).toEqual([{ text: 'sess-1234', surface: 'terminal' }])
  await ui.unmount()
  ui = await $.ui.mount(pane(66))
  expect(await ui.find({ type: 'Text', text: /^session id copied$/ })).toBeDefined()
  refuse = true
  await ui.press({ key: 'copy-id' })
  await ui.unmount()
  ui = await $.ui.mount(pane(66))
  expect(await ui.find({ type: 'Text', text: /^could not copy the session id$/ })).toBeDefined()
  await ui.unmount()
})

test('V6: an ended session draws a dash and offers no copy, as /flightdeck id says unavailable', async ($, on) => {
  engine(on)
  on('ui.copy', () => ({ value: { isCopied: true as const } }))
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  await $.session.end({ reason: 'other', sessionId: 'sess-1234' } as never)
  const ui = await $.ui.mount(pane(66))
  expect(await ui.find({ key: 'copy-id' })).toBeUndefined()
  await ui.unmount()
  expect((await $.command.run({ command: 'flightdeck', args: 'id' } as never)).text).toBe('Flightdeck session id: unavailable')
})

test('V6: a long id shows its first 8 characters where it does not fit, and the press copies it whole', async ($, on) => {
  const long = 'abcdef12-3456-4789-8abc-def012345678'
  engine(on, long)
  const copies: string[] = []
  on('ui.copy', (_$, e) => {
    copies.push(e.text)
    return { value: { isCopied: true as const } }
  })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  const ui = await $.ui.mount(pane(40))
  expect((await ui.find({ key: 'copy-id' }))?.props.label).toBe('abcdef12 ⧉')
  await ui.press({ key: 'copy-id' })
  expect(copies).toEqual([long])
  await ui.unmount()
})
