import { expect, test } from 'claude-code/testing'

import { modeMemory } from '../hooks/mode'

// V32 (B36, B57): which news of the permission mode counts. The kit raises no engine event, so the order of events is
// tested on the memory itself.

test('V32: nothing heard is no mode; a load names one, and an event replaces it', () => {
  const m = modeMemory()
  expect(m.mode()).toBeNull()
  m.loaded('default', m.now())
  expect(m.mode()).toBe('default')
  m.changed('plan')
  expect(m.mode()).toBe('plan')
})

test("V32 (B57): a load after an event takes the new conversation's mode", () => {
  const m = modeMemory()
  m.changed('acceptEdits')
  m.loaded('plan', m.now())
  expect(m.mode()).toBe('plan')
})

test('V32: an event raised while a load runs wins over what the load read', () => {
  const m = modeMemory()
  const since = m.now()
  m.changed('plan')
  m.loaded('default', since)
  expect(m.mode()).toBe('plan')
})

test('V32 (B36): a guess counts only while the engine has named no mode', () => {
  const m = modeMemory()
  expect(m.guessed('acceptEdits')).toBe(true)
  expect(m.mode()).toBe('acceptEdits')
  m.loaded('default', m.now())
  expect(m.guessed('plan')).toBe(false)
  expect(m.mode()).toBe('default')
})
