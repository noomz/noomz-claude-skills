import { describe, expect, test } from 'claude-code/testing'

import type { Trace } from '../core/reader'
import { flowItem, flowLine, flowText, noticeText, pinLines, show, statusText, traceTree } from '../core/render'

const H = 'a'.repeat(64)

describe('ledger text (I.ui)', () => {
  test('status line: counter always, warns and pins only when non-zero', () => {
    expect(statusText({ receipts: 0, warns: 0, pins: 0 })).toBe('⧉ receipts 0')
    expect(statusText({ receipts: 12, warns: 1, pins: 2 })).toBe('⧉ receipts 12  ⚠ 1  📌 2')
    expect(statusText({ receipts: 3, warns: 0, pins: 1 })).toBe('⧉ receipts 3  📌 1')
  })
  test('notice: check name and subject, hashes cut to 8', () => {
    expect(noticeText({ name: 'approval.reuse', subject: H })).toBe('⚠ receipts: approval.reuse · aaaaaaaa')
    expect(show({ not_observable: 'hosted API' })).toBe('n/o(hosted API)')
  })
  test('flow item keeps ids and names only; warns by name (V2)', () => {
    const f = flowItem({ seq: 4, handoff: 'memory write', from: 'working context', to: 'long-term memory', actor: 'model', out: [{ ref: 'file:/x', hash: H }], checks: [{ name: 'memory.taint', result: 'warn' }, { name: 'memory.secret', result: 'pass' }] })
    expect(f).toEqual({ seq: 4, handoff: 'memory write', from: 'working context', to: 'long-term memory', actor: 'model', warns: ['memory.taint'] })
    expect(flowLine(f)).toBe('#4 memory write  working context → long-term memory (model)  ⚠ memory.taint')
  })
  test('flow strip: newest last, cut from the left to the width', () => {
    const items = ['session', 'observation', 'context assembly', 'action', 'observation'].map((h, i) => flowItem({ seq: i, handoff: h, checks: h === 'action' ? [{ name: 'action.trifecta', result: 'warn' }] : [] }))
    expect(flowText(items, 200)).toBe('⧉ ses › obs › ctx › act⚠ › obs')
    const cut = flowText(items, 20)
    expect(cut.startsWith('⧉ … ')).toBe(true)
    expect(cut.endsWith('act⚠ › obs')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(20)
    expect(flowText([], 40)).toBe('⧉ no hand-offs yet')
  })
  test('pins list numbers from 1 and names unreadable text', () => {
    expect(pinLines([{ text: 'never push' }, { text: { not_observable: 'pin text unavailable' } }])).toEqual(['1. never push', '2. (pin text unavailable)'])
    expect(pinLines([])[0]).toContain('no pinned rules')
  })
})

describe('trace tree (I.ui, I.trace)', () => {
  const label = (origin: string, integrity: unknown = 'trusted') => ({ origin, integrity, conf: 'private' })
  const step = (o: Partial<Trace['steps'][number]>) => ({ seq: 0, chain: 'c', handoff: 'observation', from: 'environment', to: 'working context', actor: 'harness', ref: 'x', hash: H, label: label('web', 'untrusted'), checks: [], parent: -1, in: 'x', rewrite: false, rolledBack: false, ...o })
  test('action on top, sources indented, ends as leaves', () => {
    const t: Trace = {
      target: { chain: 'c', seq: 9, handoff: 'action', from: 'working context', to: 'environment', actor: 'model', checks: [{ name: 'action.trifecta', result: 'warn', subject: 'tool:t1|tool:t2' }] },
      steps: [
        step({ seq: 8, handoff: 'context assembly', actor: 'model', ref: 'msg:r1', in: 'tool:t9', label: label('model'), parent: -1 }),
        step({ seq: 3, ref: 'tool:t1', in: 'tool:t1', parent: 0 }),
      ],
      ends: [
        { reason: 'origin', parent: 1, ref: 'tool:t1' },
        { reason: 'not observable', parent: 0, ref: { not_observable: 'bad segment' } },
      ],
    }
    expect(traceTree(t)).toEqual([
      '#9 action  working context → environment  (model)  ⚠ action.trifecta tool:t1|tool:t2',
      '└─ tool:t9 ⊂ msg:r1  ← #8 context assembly (model)  model trusted private',
      '   ├─ tool:t1  ← #3 observation (harness)  web untrusted private',
      '   │  └─ ◦ origin',
      '   └─ ◦ not observable: n/o(bad segment)',
    ])
  })
  test('a rewrite names its actor; a step in another chain names it', () => {
    const t: Trace = {
      target: { chain: 'c', seq: 2, handoff: 'action', from: 'working context', to: 'environment', actor: 'model', checks: [] },
      steps: [step({ seq: 1, chain: 'd'.repeat(32), ref: 'tool:t', in: 'tool:t', rewrite: true, actor: { not_observable: 'actor not seen' }, rolledBack: true })],
      ends: [{ reason: 'child chain not linked', parent: 0, ref: 'tool:t' }],
    }
    const out = traceTree(t)
    expect(out[1]).toContain('[rewrite by n/o(actor not seen), rolled back, chain dddddddd]')
    expect(out[2]).toBe('   └─ ◦ child chain not linked: tool:t')
  })
  test('nothing to trace', () => {
    expect(traceTree({ target: { not_observable: 'no action receipt' }, steps: [], ends: [] })).toEqual(['trace: n/o(no action receipt)'])
  })
})
