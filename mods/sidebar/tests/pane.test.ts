import { expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'

import { DEFAULT_THEME_FILE, narrow } from '../hooks/options'
import { HOME, START, engine, pane, typed } from './kit'

test('a session start registers /sidebar before it opens the pane', async ($, on) => {
  const host = engine(on)

  await $.session.start(START)

  expect(host.calls).toEqual(['command.register', 'ui.open'])
  expect(host.seat()).toEqual({ isOpen: true })
})

test('with openOnStart off the pane stays closed and /sidebar is still there', { options: { openOnStart: false } }, async ($, on) => {
  const host = engine(on)

  await $.session.start(START)

  expect(host.calls).toEqual(['command.register'])
  expect(host.seat()).toEqual({ isOpen: false })
})

test('a pane the engine does not place at start is not an error, and /sidebar places it', async ($, on) => {
  const place = { isPlaced: false }
  const host = engine(on, place)

  await $.session.start(START)
  expect(host.seat()).toEqual({ isOpen: true })

  // A typed command is asked, and the engine places an asked pane at any width.
  place.isPlaced = true
  expect((await $.command.run(typed())).text).toBe('Sidebar opened.')
  expect(host.seat()).toEqual({ isOpen: true })
})

// Refuses every open of the sidebar's pane, as a hook beneath the host may.
const refuser: Plugin = {
  name: 'refuser',
  register(on) {
    on('ui.open', { id: 'sidebar' }, () => ({ deny: 'no room' }))
  },
}

test('a refused open leaves the seat closed and says why', { plugins: [refuser], options: { openOnStart: false } }, async ($, on) => {
  const host = engine(on)
  await $.session.start(START)

  expect((await $.command.run(typed('open'))).text).toMatch(/^Sidebar did not open: .*no room$/)
  expect(host.seat()).toEqual({ isOpen: false })
})

test('/sidebar closes a drawn pane and opens it again', { options: { openOnStart: false } }, async ($, on) => {
  const host = engine(on)
  await $.session.start(START)

  expect((await $.command.run(typed())).text).toBe('Sidebar opened.')
  expect(host.seat()).toEqual({ isOpen: true })

  expect((await $.command.run(typed())).text).toBe('Sidebar closed.')
  expect(host.seat()).toEqual({ isOpen: false })

  expect((await $.command.run(typed('close'))).text).toBe('Sidebar closed.')
  expect((await $.command.run(typed('open'))).text).toBe('Sidebar opened.')
  expect(host.seat()).toEqual({ isOpen: true })
  expect((await $.command.run(typed('left'))).text).toBe('Usage: /sidebar [open|close]')
})

test('a repeated open writes the seat once', async ($, on) => {
  const host = engine(on)
  await $.session.start(START)
  const writes = host.writes()

  await $.command.run(typed('open'))

  expect(host.writes()).toBe(writes)
  expect(host.seat()).toEqual({ isOpen: true })
})

test('a reload finds the pane the engine still holds', { options: { openOnStart: false } }, async ($, on) => {
  const host = engine(on)
  host.hold('sidebar')

  await $.session.start(START)

  expect(host.calls).toEqual(['command.register'])
  expect(host.seat()).toEqual({ isOpen: true })
})

test('each option is narrowed to its type', () => {
  expect(narrow({})).toEqual({ openOnStart: true, panels: [], theme: 'terminal', themeFile: DEFAULT_THEME_FILE })
  expect(narrow({ openOnStart: 'no', panels: 7, theme: 'neon', themeFile: '  ' })).toEqual({
    openOnStart: true,
    panels: [],
    theme: 'terminal',
    themeFile: DEFAULT_THEME_FILE,
  })
  expect(narrow({ openOnStart: false, panels: ' todo, clock,,todo ,', theme: 'custom', themeFile: ' /tmp/t.json ' })).toEqual({
    openOnStart: false,
    panels: ['todo', 'clock'],
    theme: 'custom',
    themeFile: '/tmp/t.json',
  })
  // Unknown ids are dropped later, against the panels that exist, so none is cut here.
  expect(narrow({ panels: Array.from({ length: 40 }, (_, i) => 'p' + i).join(',') }).panels.length).toBe(40)
})

const CUSTOM = { options: { theme: 'custom', themeFile: '~/.claude/sidebar/theme.json' } } as const
const FILE = `${HOME}/.claude/sidebar/theme.json`

test('a custom theme file is read once, at session start, from under the home folder', CUSTOM, async ($, on) => {
  const host = engine(on, undefined, { [FILE]: JSON.stringify({ extends: 'pastel', accent: '#ff8800' }) })

  await $.session.start(START)
  for (const size of [30, 20]) {
    const ui = await $.ui.mount(pane(60, size))
    await ui.unmount()
  }

  expect(host.reads).toEqual([FILE])
  expect(host.logs).toEqual([])
  expect(host.calls).toEqual(['command.register', 'ui.open'])
})

test('with HOME and USERPROFILE unset a theme path under ~ is not read, and one line says why', CUSTOM, async ($, on) => {
  const host = engine(on, undefined, { [FILE]: '{}' }, {})

  await $.session.start(START)

  expect(host.reads).toEqual([])
  expect(host.logs).toEqual(['theme: themeFile ~/.claude/sidebar/theme.json could not be read: neither HOME nor USERPROFILE is set'])
  expect(host.seat()).toEqual({ isOpen: true })
})

test('with HOME unset, as on Windows, ~ expands from USERPROFILE', CUSTOM, async ($, on) => {
  // A POSIX stand-in: the kit's engine reads a Windows path as relative to the working directory.
  const profile = '/profile/me'
  const file = `${profile}/.claude/sidebar/theme.json`
  const host = engine(on, undefined, { [file]: JSON.stringify({ extends: 'pastel' }) }, { USERPROFILE: profile })

  await $.session.start(START)

  expect(host.reads).toEqual([file])
  expect(host.logs).toEqual([])
})

test('a bad theme file logs one line per problem', CUSTOM, async ($, on) => {
  const host = engine(on, undefined, { [FILE]: JSON.stringify({ text: '#ff000080', glow: 'x', bgOpacity: 2 }) })

  await $.session.start(START)

  expect(host.logs).toEqual([
    'theme: text must be a Claude Code theme key, #rrggbb or none',
    'theme: Unknown theme key "glow"',
    'theme: bgOpacity must be a number from 0 to 1',
  ])
  expect(host.seat()).toEqual({ isOpen: true })
})

test('a missing theme file logs one line naming it and the pane still opens', CUSTOM, async ($, on) => {
  const host = engine(on)

  await $.session.start(START)

  expect(host.logs.length).toBe(1)
  expect(host.logs[0]).toMatch(/^theme: themeFile ~\/\.claude\/sidebar\/theme\.json could not be read/)
  expect(host.seat()).toEqual({ isOpen: true })
})

test('a built-in theme reads no file', { options: { theme: 'pastel' } }, async ($, on) => {
  const host = engine(on)

  await $.session.start(START)

  expect(host.reads).toEqual([])
  expect(host.logs).toEqual([])
})
