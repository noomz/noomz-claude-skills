import { expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'

import { register } from '../examples/hello-panel/hooks/register'
import { engine, pane } from './kit'

// The example panel exactly as it ships, beside the real host.
const hello: Plugin = { name: 'hello-panel', register }

// Takes 12 rows above the example, so the example gets fewer rows than it wants.
const filler: Plugin = {
  name: 'filler',
  register(on) {
    on('ui.render', { plugin: 'sidebar', component: 'panels' }, ($, e, next) =>
      next({ ...e, props: { ...e.props, panels: [...e.props.panels, { id: 'filler', title: 'Filler', order: 0, min: 12, want: 12, summary: 'full' }] } }),
    )
    on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'filler' } }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>filler body</Text>
    })
  },
}

const texts = async (ui: { findAll: (query: { type: string }) => Promise<readonly { text?: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(node => node.text ?? '')

test('the example panel draws all its lines when it has the rows', { plugins: [hello] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 20))

  expect(await texts(ui)).toEqual([
    '▾ Hello',
    '1. Session started',
    '2. Sidebar ready',
    '3. Hello panel loaded',
    '4. Theme applied',
    '5. Waiting for work',
    '6. All clear',
  ])
  await ui.unmount()
})

test('the example panel keeps its newest line under an earlier-rows notice when cut', { plugins: [filler, hello] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 17))

  // Hello gets min 2 body rows under its notice (V20).
  expect(await texts(ui)).toEqual(['▾ Filler', 'filler body', '▾ Hello', '▴ 4 earlier rows', '5. Waiting for work', '6. All clear'])
  await ui.unmount()
})

test('the example panel shows its last line as its summary in a line layout', { plugins: [hello] }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane(60, 20, 'inline'))

  expect(await texts(ui)).toEqual(['Hello', '6. All clear'])
  await ui.unmount()
})
