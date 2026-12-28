import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_GATE, SPEED_HISTORY, cacheCountsOf, normalizeMain, pushSpeed, speedStats, textFields } from '../hooks/core'
import { flightdeck, stateStoreWithoutRedraw } from './store'

// ---------------------------------------------------------------- kept readings (T4: version, speed history, cache counts)

test('the speed history keeps only rates that are numbers, oldest dropped past the cap', () => {
  expect(pushSpeed([], 42)).toEqual([42])
  expect([pushSpeed([1], null), pushSpeed([1], Number.NaN), pushSpeed([1], -3), pushSpeed([1], Infinity)]).toEqual([[1], [1], [1], [1]])
  let h: number[] = []
  for (let i = 0; i < SPEED_HISTORY + 5; i++) h = pushSpeed(h, i)
  expect([h.length, h[0], h[h.length - 1]]).toEqual([SPEED_HISTORY, 5, SPEED_HISTORY + 4])
})

test('speed stats give the last, average and peak rate, or none for an empty history', () => {
  expect(speedStats([])).toBeNull()
  expect(speedStats([10, 40, 20])).toEqual({ last: 20, avg: 70 / 3, peak: 40 })
})

test('cache counts are read and new input tokens, and none when the engine gave neither', () => {
  expect(cacheCountsOf({ input_tokens: 8_000, cache_read_input_tokens: 92_000, cache_creation_input_tokens: 10, output_tokens: 5 })).toEqual({ read: 92_000, fresh: 8_000 })
  expect(cacheCountsOf({ input_tokens: 12 })).toEqual({ read: 0, fresh: 12 })
  expect([cacheCountsOf(null), cacheCountsOf(undefined), cacheCountsOf({ output_tokens: 5 }), cacheCountsOf({ input_tokens: -1, cache_read_input_tokens: Number.NaN })]).toEqual([null, null, null, null])
})

test('a stored main state reads its new fields only when they hold the right shape', () => {
  expect(normalizeMain({ model: 'claude-opus-5-5' })).toEqual({ ...normalizeMain(undefined), model: 'claude-opus-5-5' })
  expect([normalizeMain(undefined).version, normalizeMain(undefined).speedHistory, normalizeMain(undefined).cache]).toEqual([null, [], null])
  const odd = normalizeMain({ version: 2, speedHistory: [1, 'fast', -2, 3, Number.NaN], cache: { read: 'all', fresh: 1 } })
  expect([odd.version, odd.speedHistory, odd.cache]).toEqual([null, [1, 3], null])
  const long = normalizeMain({ version: 'v'.repeat(500), speedHistory: Array.from({ length: 90 }, (_, i) => i), cache: { read: 5, fresh: 6 } })
  expect([long.version?.length, long.speedHistory.length, long.cache]).toEqual([40, SPEED_HISTORY, { read: 5, fresh: 6 }])
  expect(normalizeMain({ speedHistory: 'x' }).speedHistory).toEqual([])
})

test('the audit lists the kept engine version by path and length', () => {
  const view = { expanded: null, viewDeny: null, gateOpen: null, layout: null, armed: null }
  const fields = textFields({ main: normalizeMain({ version: '2.1.353' }), log: [], agents: [], gate: DEFAULT_GATE, view })
  expect(fields).toEqual([{ path: 'main.version', length: 7 }])
  expect(textFields({ main: normalizeMain(undefined), log: [], agents: [], gate: DEFAULT_GATE, view })).toEqual([])
})

test('a session keeps the masked engine version, a capped speed history and cache counts; reset clears all but the version', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  let t = 1_000
  on('clock.now', () => ({ value: (t += 500) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.version', () => ({ value: { version: `2.1.353 password=hunter2 ${'x'.repeat(80)}` } }))
  let nextUsage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; model: string } | null = {
    input_tokens: 8_000,
    output_tokens: 100,
    cache_read_input_tokens: 92_000,
    cache_creation_input_tokens: 0,
    model: 'claude-opus-5-5',
  }
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text' as const, index: 0, text: 'hi' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: nextUsage }
    return { turnId: e.turnId, index: e.index, answer: 'hi', toolUses: [], stopReason: 'end_turn' as const, usage: nextUsage } as never
  })
  const runStep = async (index: number) => {
    const s = $.turn.step({ turnId: 'V1', index, model: 'claude-opus-5-5', messageCount: 1 })
    for await (const _ of s) void _
    await s.result
  }
  type Kept = { version: string | null; speedHistory: number[]; cache: { read: number; fresh: number } | null }
  const kept = () => flightdeck(values).main as Kept

  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  const version = kept().version ?? ''
  expect([version.startsWith('2.1.353 password=[masked]'), version.length <= 40, version.includes('hunter2')]).toEqual([true, true, false])

  for (let i = 0; i < SPEED_HISTORY + 2; i++) await runStep(i)
  // Each clock read is 500 ms on: sent, first piece, stop. 100 tokens over the whole 1,000 ms, not the last 500.
  expect([kept().speedHistory.length, new Set(kept().speedHistory)]).toEqual([SPEED_HISTORY, new Set([100])])
  expect(kept().cache).toEqual({ read: 92_000, fresh: 8_000 })

  nextUsage = null
  await runStep(99)
  expect([kept().speedHistory.length, kept().cache]).toEqual([SPEED_HISTORY, null])

  await $.command.run({ command: 'flightdeck', args: 'reset' } as never)
  expect([kept().version, kept().speedHistory, kept().cache]).toEqual([version, [], null])
})

test('a host that cannot give its version keeps none', async ($, on) => {
  const values = stateStoreWithoutRedraw(on)
  mock.clock(on)
  on('ui.status', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.version', () => {
    throw new Error('no version here')
  })
  await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
  expect((flightdeck(values).main as { version: unknown }).version).toBeNull()
})
