import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

type T$ = Parameters<TestBody>[0]

const HOME = '/home/p'
const SURFACES = ['terminal', 'desktop'] as const

/** $.fs, $.process and session ids beneath the plugin, served from a map. */
function engine(on: On) {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const statuses: string[] = []
  const appended: unknown[] = []
  const v = (value: unknown) => ({ value }) as never
  on('fs.write', (_$, e) => (files.set(e.path, e.text), v(undefined)))
  on('fs.read', (_$, e) => { const t = files.get(e.path); return t === undefined ? ({ deny: 'ENOENT' }) as never : v(t) })
  on('fs.exists', (_$, e) => v(files.has(e.path) || [...files.keys()].some(k => k.startsWith(e.path + '/'))))
  on('fs.list', (_$, e) => {
    const pre = e.path.replace(/\/+$/, '') + '/'
    const names = [...new Set([...files.keys()].filter(k => k.startsWith(pre)).map(k => k.slice(pre.length).split('/')[0]!))]
    return names.length ? v(names.map(name => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false }))) : ({ deny: 'ENOENT' }) as never
  })
  on('process.run', () => v({ exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }))
  on('session.id', () => v('S1'))
  on('session.root', () => v('/ws'))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('command.register', (_$, e) => v({ command: e.name }))
  on('ui.toast', (_$, e) => (toasts.push((e as { text: string }).text), v(undefined)))
  on('ui.status', (_$, e) => (statuses.push((e as { text?: string }).text ?? ''), v(undefined)))
  on('ui.open', () => v({ isPlaced: true }))
  on('ui.panes', () => v([]))
  on('session.append', (_$, e, next) => (appended.push(e), next(e)))
  return { files, toasts, statuses, appended }
}

const wait = async (f: () => boolean) => {
  for (let i = 0; i < 3000 && !f(); i++) await new Promise(r => (globalThis as unknown as { setTimeout: (f: (v: unknown) => void, ms: number) => void }).setTimeout(r, 1))
  return f()
}

async function boot($: T$, on: On) {
  mock.env(on, { HOME })
  mock.clock(on, { now: Date.parse('2026-12-11T00:00:00Z') })
  const e = engine(on)
  on('tool.call', (_$, x) => ({ result: (x as { tool: string }).tool === 'WebFetch' ? 'page' : 'ok' }) as never)
  await $.session.start({ cwd: '/ws', surface: 'terminal', isInteractive: true })
  await $.classic.SessionStart({ source: 'startup', session_id: 'S1' })
  return e
}

const run = async ($: T$, args: string) => ((await $.command.run({ command: 'receipts', args } as never)) as { text?: string }).text ?? ''

describe('ledger: status line and warn notice (I.ui, V27, V39)', () => {
  test('the status line counts receipts; a warn toasts once; a plain tool call raises none', async ($, on) => {
    const e = await boot($, on)
    await $.session.append({ message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'hi' }] }, door: 'prompt', origin: { kind: 'composer' }, uuid: 'u1' } as never)
    await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' } as never)
    expect(await wait(() => e.statuses.some(s => /^⧉ receipts [1-9]/.test(s)))).toBe(true)
    expect(e.toasts).toEqual([])
    await $.tool.call({ tool: 'WebFetch', url: 'https://e.test', prompt: 'p', tool_use_id: 'w1' } as never)
    const path = HOME + '/.claude/projects/-ws/memory/note.md'
    await $.tool.call({ tool: 'Write', file_path: path, content: 'one', tool_use_id: 'm1' } as never)
    await $.tool.call({ tool: 'Write', file_path: path, content: 'two', tool_use_id: 'm2' } as never)
    expect(await wait(() => e.toasts.length > 0)).toBe(true)
    expect(await wait(() => e.statuses.some(s => s.includes('⚠ 1')))).toBe(true)
    expect(e.toasts.filter(t => t.includes('memory.taint'))).toEqual(['⚠ receipts: memory.taint · ' + path])
  })
})

describe('/receipts (I.command)', () => {
  test('help, pinned, unpin, restore, trace (tree and --json), log, view', async ($, on) => {
    const e = await boot($, on)
    await $.session.append({ message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'go\nreceipt-pin: never push to main' }] }, door: 'prompt', origin: { kind: 'composer' }, uuid: 'u1' } as never)
    await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' } as never)
    expect(await run($, '')).toContain('/receipts trace [target]')
    expect(await wait(() => true)).toBe(true)
    expect(await run($, 'pinned')).toBe('1. never push to main')
    const restored = await run($, 'restore')
    expect(restored).toBe('restored 1 pinned rule for the model')
    expect(JSON.stringify(e.appended)).toContain('Pinned rules (restored by handoff-receipt):\\nnever push to main')
    const tree = await run($, 'trace')
    expect(tree.split('\n')[0]).toMatch(/^#\d+ action  working context → environment/)
    const json = JSON.parse(await run($, 'trace --json'))
    expect(json.target.handoff).toBe('action')
    expect(await run($, 'log')).toMatch(/^chain [0-9a-f]{8}  \d+ receipts  intact  open-live/)
    expect(JSON.parse(await run($, 'log --json')).chains.length).toBe(1)
    expect(await run($, 'unpin 1')).toBe('unpinned 1: never push to main')
    expect(await run($, 'pinned')).toContain('no pinned rules')
    expect(await run($, 'unpin x')).toContain('usage')
    expect(await run($, 'view sideways')).toContain('usage')
    expect(await run($, 'nope')).toContain('unknown subcommand: nope')
    expect(await run($, 'prune')).toContain('prune started')
  })
})

const band = (surface: (typeof SURFACES)[number], hasSurvey = false) => ({
  plugin: 'handoff-receipt', surface, component: 'AbovePrompt' as const,
  props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
})
const pane = (surface: (typeof SURFACES)[number]) => ({
  plugin: 'handoff-receipt', surface, component: 'Pane' as const, requestId: 'receipts',
  props: { title: 'Receipts', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
})

describe('flow strip and cockpit pane (I.ui, V39)', () => {
  test('ledger view leaves the band to the engine; flow view draws the strip; a survey wins', async ($, on) => {
    on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
    await boot($, on)
    await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' } as never)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount(band(surface) as never)
      expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
      await ui.unmount()
    }
    expect(await run($, 'view flow')).toBe('receipts view: flow')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount(band(surface) as never)
      const t = (await ui.find({ type: 'Text' }))?.text ?? ''
      expect(t.startsWith('⧉ ')).toBe(true)
      expect(t).toContain('act')
      expect(t).toMatch(/  receipts \d+/)
      await ui.unmount()
      const s = await $.ui.mount(band(surface, true) as never)
      expect((await s.find({ type: 'Text' }))?.text).toBe('engine')
      await s.unmount()
    }
  })

  test('the pane shows four tabs and the live hand-offs; the Trace tab draws the tree', async ($, on) => {
    await boot($, on)
    await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' } as never)
    expect(await run($, 'pane')).toBe('receipts pane opened')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount(pane(surface) as never)
      const labels = (await ui.findAll({ type: 'Button' })).map(b => (b as { props?: { label?: string } }).props?.label)
      expect(labels.slice(0, 4)).toEqual(['▸ live', 'trace', 'log', 'pins'])
      const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
      expect(texts.some(t => /^#\d+ action/.test(t ?? ''))).toBe(true)
      await ui.unmount()
    }
    await run($, 'trace')
    const ui = await $.ui.mount(pane('terminal') as never)
    await ui.press({ key: 'tab-trace' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(texts.some(t => /^#\d+ action/.test(t ?? ''))).toBe(true)
    await ui.unmount()
  })
})
