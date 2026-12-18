import { expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'

import { pastel } from '../hooks/theme'
import { HOME, START, engine, pane } from './kit'

// Stand-in panel mods. Each says in its summary and body what the host told it.
const todo: Plugin = {
  name: 'todo',
  register(on) {
    let asked = 0
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) => {
      const { apiVersion, placement, columns, rows } = e.props
      const summary = `v${apiVersion} ${placement} ${columns}x${rows} asked ${++asked}`

      return next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'todo', title: 'Todo', order: 1, min: 2, want: 4, summary }] } })
    })
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'todo' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>{`todo body v${e.props.apiVersion} ${e.props.columns}x${e.props.rows} as ${e.requestId} text=${e.props.theme.text}`}</Text>
    })
  },
}

const clock: Plugin = {
  name: 'clock',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'clock', title: 'Clock', order: 2, min: 1, want: 1, summary: 'noon' }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'clock' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>clock body</Text>
    })
  },
}

// Announces a panel and never draws it.
const absent: Plugin = {
  name: 'absent',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'absent', title: 'Absent', order: 0, min: 1, want: 2, summary: 'none' }] } }),
    )
  },
}

// Announces an entry no host should draw, and a second copy of another's id.
const hostile: Plugin = {
  name: 'hostile',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) => {
      const bad = [{ id: '', title: 'Nameless', min: NaN, want: -5, summary: 7 }, { id: 'clock', title: 'Second clock', min: 1, want: 1, summary: 'copy' }]

      return next({ ...e, props: { ...e.props, panels: [...e.props.panels, ...(bad as never[])] } })
    })
  },
}

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown }
const kids = (node: Drawn): Drawn[] => {
  const { children } = node.props ?? {}
  const list = Array.isArray(children) ? children : Array.isArray(node.children) ? node.children : children === undefined ? [] : [children]

  return list.flat(Infinity).filter((child): child is Drawn => typeof child === 'object' && child !== null)
}
/** The height of the box drawn under a panel's title Button. */
const heightUnder = async (ui: { drawn: () => Promise<unknown> }, label: string) => {
  const walk = (node: Drawn): number | undefined => {
    const list = kids(node)
    const at = list.findIndex(child => child.type === 'Button' && child.props?.label === label)
    if (at >= 0) {
      const under = list[at + 1]

      return under?.props?.height as number | undefined
    }
    for (const child of list) {
      const found = walk(child)
      if (found !== undefined) return found
    }

    return undefined
  }

  return walk((await ui.drawn()) as Drawn)
}

const texts = async (ui: { findAll: (query: { type: string }) => Promise<readonly { text?: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(node => node.text ?? '')

test('a docked pane stacks each panel under its title, in order, with the rows it was given', { plugins: [clock, todo] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  expect(seen.filter(text => /Todo|Clock/.test(text))).toEqual(['▾ Todo', '▾ Clock'])
  expect(seen).toContain('todo body v1 60x4 as todo text=text')
  expect(seen).toContain('clock body')
  await ui.unmount()
})

test('the panels are asked once per draw, with the version, the seat and the body size', { plugins: [todo] }, async ($, on) => {
  engine(on)
  const first = await $.ui.mount(pane(50, 12))
  expect(await texts(first)).toEqual(['Todo', 'v1 dock 50x12 asked 1'])
  await first.unmount()

  const second = await $.ui.mount(pane(80, 40, 'inline'))
  expect(await texts(second)).toEqual(['Todo', 'v1 inline 80x40 asked 2'])
  await second.unmount()

  const third = await $.ui.mount(pane(80, 9, 'widget'))
  expect(await texts(third)).toEqual(['Todo', 'v1 dock 80x9 asked 3'])
  await third.unmount()
})

test('a line layout draws each summary and asks no panel for a body', { plugins: [clock, todo] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 30, 'inline'))

  expect(await texts(ui)).toEqual(['Todo', 'v1 inline 60x30 asked 1', 'Clock', 'noon'])
  await ui.unmount()
})

test('a pane under 40 columns or 2 rows draws nothing', { plugins: [clock, todo] }, async ($, on) => {
  engine(on)
  for (const size of [[39, 30], [60, 1]] as const) {
    const ui = await $.ui.mount(pane(size[0], size[1]))
    expect(await texts(ui)).toEqual([])
    await ui.unmount()
  }
})

test('a panel that announces itself and draws nothing leaves the others drawn', { plugins: [absent, clock, todo] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 40))

  const seen = await texts(ui)
  expect(seen.filter(text => text.startsWith('▾ '))).toEqual(['▾ Absent', '▾ Todo', '▾ Clock'])
  expect(seen).toContain('clock body')
  expect(seen.some(text => text.startsWith('todo body'))).toBe(true)
  // Absent keeps the rows it was given (want 2), blank.
  expect(await heightUnder(ui, 'Absent')).toBe(2)
  await ui.unmount()
})

test('a hostile entry is dropped and an id is drawn once', { plugins: [hostile, clock] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  expect(seen.filter(text => text.startsWith('▾ ')).length).toBe(1)
  expect(seen.filter(text => text === 'clock body').length).toBe(1)
  expect(seen.some(text => /Nameless/.test(text))).toBe(false)
  await ui.unmount()
})

test('a folded panel draws its title and summary on one row', { plugins: [todo] }, async ($, on) => {
  engine(on).seed('view', { folded: ['todo'], opened: null })
  const ui = await $.ui.mount(pane(60, 20))

  expect(await texts(ui)).toEqual(['▸ Todo', 'v1 dock 60x20 asked 1'])
  await ui.unmount()
})

test('pastel hands its fixed colors to the panels', { plugins: [todo], options: { theme: 'pastel' } }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 30))

  expect(await texts(ui)).toContain('todo body v1 60x4 as todo text=#e5e7eb')
  await ui.unmount()
})

// Stand-ins whose body says how many rows it was given. Plugins close over nothing, so each is written out.
const logStart: Plugin = {
  name: 'log-start',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'log', title: 'Log', order: 0, min: 2, want: 40, keep: 'start' as const, summary: '40 lines' }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'log' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>{`log body ${e.props.rows}`}</Text>
    })
  },
}

const logEnd: Plugin = {
  name: 'log-end',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'log', title: 'Log', order: 0, min: 2, want: 40, keep: 'end' as const, summary: '40 lines' }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'log' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>{`log body ${e.props.rows}`}</Text>
    })
  },
}

const big: Plugin = {
  name: 'big',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'big', title: 'Big', order: 1, min: 14, want: 14, summary: '14 lines' }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'big' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>{`big body ${e.props.rows}`}</Text>
    })
  },
}
const log = { start: logStart, end: logEnd }

const stack = {
  start: ['▾ Log', 'log body 16', '▾ 24 more rows', '▾ Clock', 'clock body'],
  end: ['▾ Log', '▴ 24 earlier rows', 'log body 16', '▾ Clock', 'clock body'],
}

const scrollBoxes = async (ui: { findAll: (query: { type: string }) => Promise<readonly { props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Box' })).filter(box => box.props.overflowY === 'scroll').length
const keys = async (ui: { findAll: (query: { type: string }) => Promise<readonly { props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Box' })).map(box => box.props.key)

test('a cut panel keeping its start gets a notice row below its body', { plugins: [logStart, clock] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 20))

  expect(await texts(ui)).toEqual(['▾ Log', 'log body 16', '▾ 24 more rows', '▾ Clock', 'clock body'])
  expect(await scrollBoxes(ui)).toBe(0)
  await ui.unmount()
})

test('a cut panel keeping its end gets a notice row above its body', { plugins: [logEnd, clock] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 20))

  expect(await texts(ui)).toEqual(['▾ Log', '▴ 24 earlier rows', 'log body 16', '▾ Clock', 'clock body'])
  await ui.unmount()
})

test('pressing a title folds its panel and pressing it again unfolds it, across redraws', { plugins: [clock, todo] }, async ($, on) => {
  engine(on)
  const first = await $.ui.mount(pane(60, 30))
  await first.press({ key: 'title:clock' })
  await first.unmount()

  const folded = await $.ui.mount(pane(60, 30))
  expect((await texts(folded)).slice(-2)).toEqual(['▸ Clock', 'noon'])
  await folded.press({ key: 'title:clock' })
  await folded.unmount()

  const unfolded = await $.ui.mount(pane(60, 30))
  expect((await texts(unfolded)).slice(-2)).toEqual(['▾ Clock', 'clock body'])
  await unfolded.unmount()
})

for (const keep of ['start', 'end'] as const) {
  test(`pressing the notice opens a panel keeping its ${keep} in the one scroll box, and its title restores the stack`, { plugins: [log[keep], clock] }, async ($, on) => {
    const host = engine(on)
    const stacked = await $.ui.mount(pane(60, 20))
    await stacked.press({ key: 'more:log' })
    await stacked.unmount()
    // The kit's engine resolves no scroll: the refusal is logged, not swallowed.
    expect(host.logs).toEqual(['scroll: no implementation for ui.scroll'])

    const opened = await $.ui.mount(pane(60, 20))
    expect(await texts(opened)).toEqual(['▾ Log', 'log body 40', '▸ Clock', 'noon'])
    expect(await scrollBoxes(opened)).toBe(1)
    expect(await keys(opened)).toContain('end:log')
    await opened.press({ key: 'title:log' })
    await opened.unmount()

    const restored = await $.ui.mount(pane(60, 20))
    expect(await texts(restored)).toEqual(stack[keep])
    expect(await scrollBoxes(restored)).toBe(0)
    expect(await keys(restored)).not.toContain('end:log')
    await restored.unmount()
  })
}

test('pressing the title of a panel folded for want of rows opens it', { plugins: [logStart, big] }, async ($, on) => {
  engine(on)
  const stacked = await $.ui.mount(pane(60, 16))
  expect((await texts(stacked)).slice(-2)).toEqual(['▸ Big', '14 lines'])
  await stacked.press({ key: 'title:big' })
  await stacked.unmount()

  const opened = await $.ui.mount(pane(60, 16))
  expect(await texts(opened)).toEqual(['▸ Log', '40 lines', '▾ Big', 'big body 14'])
  expect(await scrollBoxes(opened)).toBe(1)
  await opened.unmount()
})

test('pressing a folded title that no longer fits after a resize opens it in one press', { plugins: [logStart, big] }, async ($, on) => {
  engine(on)
  const roomy = await $.ui.mount(pane(60, 30))
  expect(await texts(roomy)).toContain('big body 14')
  await roomy.press({ key: 'title:big' })
  await roomy.unmount()

  const small = await $.ui.mount(pane(60, 16))
  expect((await texts(small)).slice(-2)).toEqual(['▸ Big', '14 lines'])
  await small.press({ key: 'title:big' })
  await small.unmount()

  const opened = await $.ui.mount(pane(60, 16))
  expect(await texts(opened)).toEqual(['▸ Log', '40 lines', '▾ Big', 'big body 14'])
  expect(await scrollBoxes(opened)).toBe(1)
  await opened.unmount()
})

test('the panels option shows only the listed ids, in the listed order', { plugins: [absent, clock, todo], options: { panels: 'clock, ghost, todo' } }, async ($, on) => {
  engine(on)
  const stacked = await $.ui.mount(pane(60, 30))
  const seen = await texts(stacked)
  expect(seen.filter(text => text.startsWith('▾ '))).toEqual(['▾ Clock', '▾ Todo'])
  expect(seen.some(text => /Absent|ghost/.test(text))).toBe(false)
  await stacked.unmount()

  const line = await $.ui.mount(pane(60, 30, 'inline'))
  expect(await texts(line)).toEqual(['Clock', 'noon', 'Todo', 'v1 inline 60x30 asked 2'])
  await line.unmount()
})

const framed = JSON.stringify({ extends: 'pastel', borderStyle: 'round', shadow: '#000000', text: 'claude' })

test('a custom theme with a border and a shadow frames each open panel inside its rows', { plugins: [todo], options: { theme: 'custom', themeFile: '~/theme.json' } }, async ($, on) => {
  engine(on, undefined, { [`${HOME}/theme.json`]: framed })
  await $.session.start(START)
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  // The border takes 2 columns and the shadow 1: the panel draws in what is left.
  expect(seen).toContain('todo body v1 57x4 as todo text=claude')
  // Bottom shadow spans the framed box, 57 + 2 columns; the right shadow runs beside it.
  expect(seen).toContain('▀'.repeat(59))
  expect(seen.filter(text => text === '█').length).toBe(5)
  const boxes = await ui.findAll({ type: 'Box' })
  expect(boxes.filter(box => box.props.borderStyle === 'round').length).toBe(1)
  await ui.unmount()
})

// Rewrites the pane's width to a size no terminal has, as a misbehaving panel may.
const wide: Plugin = {
  name: 'wide',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) => next({ ...e, props: { ...e.props, columns: 1e9 } }))
  },
}

test('a rewritten width is capped, so a shadowed frame still draws', { plugins: [wide, todo], options: { theme: 'custom', themeFile: '~/theme.json' } }, async ($, on) => {
  engine(on, undefined, { [`${HOME}/theme.json`]: framed })
  await $.session.start(START)
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  expect(seen.some(text => /^todo body v1 \d+x4 /.test(text))).toBe(true)
  expect(seen.some(text => text.startsWith('▀▀▀'))).toBe(true)
  await ui.unmount()
})

test('a pane drawn before session start, as after a reload, uses the custom theme stored earlier', { plugins: [todo], options: { theme: 'custom' } }, async ($, on) => {
  engine(on).seed('theme', { ...pastel, text: 'claude' })
  const ui = await $.ui.mount(pane(60, 30))

  expect(await texts(ui)).toContain('todo body v1 60x4 as todo text=claude')
  await ui.unmount()
})

// Counts its body draws and says the count in its summary, so a folded or line row shows it.
const counter: Plugin = {
  name: 'counter',
  register(on) {
    let drawn = 0
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'counter', title: 'Counter', order: 3, min: 1, want: 1, summary: `drawn ${drawn}` }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'counter' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>{`counter body ${++drawn}`}</Text>
    })
  },
}

test('a folded panel and every panel in a line layout are not asked for a body', { plugins: [counter] }, async ($, on) => {
  engine(on).seed('view', { folded: ['counter'], opened: null })
  const folded = await $.ui.mount(pane(60, 20))
  expect(await texts(folded)).toEqual(['▸ Counter', 'drawn 0'])
  await folded.unmount()

  const line = await $.ui.mount(pane(60, 20, 'inline'))
  expect(await texts(line)).toEqual(['Counter', 'drawn 0'])
  await line.unmount()

  const again = await $.ui.mount(pane(60, 20))
  await again.press({ key: 'title:counter' })
  await again.unmount()
  const open = await $.ui.mount(pane(60, 20))
  expect(await texts(open)).toEqual(['▾ Counter', 'counter body 1'])
  await open.unmount()
})

test('restoring an opened panel keeps the folds made before it opened', { plugins: [logStart, clock, counter] }, async ($, on) => {
  engine(on)
  const stacked = await $.ui.mount(pane(60, 20))
  await stacked.press({ key: 'title:counter' })
  await stacked.unmount()

  const folded = await $.ui.mount(pane(60, 20))
  await folded.press({ key: 'more:log' })
  await folded.unmount()

  const opened = await $.ui.mount(pane(60, 20))
  expect(await texts(opened)).toEqual(['▾ Log', 'log body 40', '▸ Clock', 'noon', '▸ Counter', 'drawn 1'])
  await opened.press({ key: 'title:log' })
  await opened.unmount()

  const restored = await $.ui.mount(pane(60, 20))
  const seen = await texts(restored)
  expect(seen.filter(text => /^[▾▸] [A-Z]/.test(text))).toEqual(['▾ Log', '▾ Clock', '▸ Counter'])
  expect(await scrollBoxes(restored)).toBe(0)
  await restored.unmount()
})

test('an opened panel that is gone leaves the stack as if none were opened', { plugins: [clock, todo] }, async ($, on) => {
  engine(on).seed('view', { folded: [], opened: 'ghost' })
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  expect(seen.filter(text => text.startsWith('▾ ') || text.startsWith('▸ '))).toEqual(['▾ Todo', '▾ Clock'])
  expect(seen).toContain('clock body')
  expect(await scrollBoxes(ui)).toBe(0)
  await ui.unmount()
})

test('an opened panel the panels option hides leaves the listed panels stacked', { plugins: [logStart, clock, todo], options: { panels: 'clock,todo' } }, async ($, on) => {
  engine(on).seed('view', { folded: [], opened: 'log' })
  const ui = await $.ui.mount(pane(60, 30))

  const seen = await texts(ui)
  expect(seen.filter(text => text.startsWith('▾ ') || text.startsWith('▸ '))).toEqual(['▾ Clock', '▾ Todo'])
  expect(seen.some(text => /log/i.test(text))).toBe(false)
  expect(await scrollBoxes(ui)).toBe(0)
  await ui.unmount()
})
