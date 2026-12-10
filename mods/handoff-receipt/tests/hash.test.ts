import { describe, expect, test } from 'claude-code/testing'

import { canonicalize } from '../core/jcs'
import { GENESIS_PREV, orderHash, receiptHash, segmentHash, seal } from '../core/hash'

const cp = (...c: number[]) => String.fromCodePoint(...c)
const BS = cp(92)
const HELLO = '9612bb798d0bb1892bda11db25eae732f900cd0b9f1ad71ed92f534d601ec334'
const GENESIS = {
  at: '2026-12-11T00:00:00Z',
  chain: 'c0ffee00c0ffee00c0ffee00c0ffee00',
  handoff: 'session',
  harness: 'pi',
  prev: '0'.repeat(64),
  seq: 0,
  session: 's1',
  v: 1,
}
const GENESIS_HASH = 'dbdfd605377bfdb4a1db6210e8d0ae7dbe06a814695dffcc26e409ae0727b58c'
const SECOND_HASH = '1af525b43998d451c7cf61f59f9b708785c5b8b7ce0f00cef61143aa62a5fc37'

describe('canonicalize (RFC 8785 subset)', () => {
  test('sorts keys, no whitespace', () => {
    expect(canonicalize({ b: 1, a: [true, 'x'] })).toBe('{"a":[true,"x"],"b":1}')
  })
  test('sorts keys by UTF-16 code unit, not code point', () => {
    // U+10000 is a surrogate pair (D800 DC00), U+FF5E a single unit: pair sorts first.
    const astral = cp(0x10000)
    const bmp = cp(0xff5e)
    expect(canonicalize({ [bmp]: 1, [astral]: 2 })).toBe('{"' + astral + '":2,"' + bmp + '":1}')
  })
  test('rejects floats, null, undefined, NaN, unsafe integers, non-plain objects', () => {
    for (const bad of [1.5, null, undefined, NaN, Infinity, 2 ** 53, new Date(0), () => 1, 1n]) {
      expect(() => canonicalize({ x: bad })).toThrow()
    }
  })
  test('integers at the safe boundary are kept', () => {
    expect(canonicalize([2 ** 53 - 1, -(2 ** 53 - 1), 0])).toBe('[9007199254740991,-9007199254740991,0]')
  })
  test('escapes quote, newline and control characters like JSON', () => {
    const expected = '"a' + BS + '"b' + BS + 'n' + BS + 'u0001"'
    expect(canonicalize('a"b\n' + cp(1))).toBe(expected)
  })
})

describe('segmentHash', () => {
  test('I.segment vector: hello', async () => {
    expect(canonicalize([{ t: 'text', s: 'hello' }])).toBe('[{"s":"hello","t":"text"}]')
    expect(await segmentHash([{ t: 'text', s: 'hello' }])).toBe(HELLO)
  })
  test('I.segment vector: precomposed e-acute, no normalization', async () => {
    const pre = await segmentHash([{ t: 'text', s: 'a' + cp(0xe9) + 'b' }])
    expect(pre).toBe('89138f4f7399f414c960e1de5aac49e8cca8ac26c44b146b04713354d28bc7cb')
    expect(await segmentHash([{ t: 'text', s: 'ae' + cp(0x301) + 'b' }])).not.toBe(pre)
  })
  test('same text at two events hashes the same; part order matters', async () => {
    const a = await segmentHash([{ t: 'text', s: 'x' }])
    expect(await segmentHash([{ t: 'text', s: 'x' }])).toBe(a)
    const img = { t: 'image' as const, sha256: 'a'.repeat(64) }
    const t = { t: 'text' as const, s: 'x' }
    expect(await segmentHash([t, img])).not.toBe(await segmentHash([img, t]))
  })
  test('rejects malformed parts', async () => {
    for (const bad of [{ t: 'text' }, { t: 'image', sha256: 'zz' }, { t: 'video', s: 'x' }, { t: 'text', s: 'x', extra: 1 }]) {
      let threw = false
      try { await segmentHash([bad as never]) } catch { threw = true }
      expect(threw).toBe(true)
    }
  })
})

describe('receipt chain hashing', () => {
  test('I.chain vector: genesis and second receipt', async () => {
    expect(await receiptHash(GENESIS)).toBe(GENESIS_HASH)
    const second = { ...GENESIS, handoff: 'observation', seq: 1, at: '2026-12-11T00:00:01Z', prev: GENESIS_HASH }
    expect(await receiptHash(second)).toBe(SECOND_HASH)
  })
  test('seal sets seq and prev and hashes them in', async () => {
    const { v, chain, session, harness, handoff, at } = GENESIS
    const base = { v, chain, session, harness, handoff, at }
    const g = await seal(base, 0)
    expect(g.receipt.prev).toBe(GENESIS_PREV)
    expect(g.hash).toBe(GENESIS_HASH)
    const s = await seal({ ...base, handoff: 'observation', at: '2026-12-11T00:00:01Z' }, 1, g.hash)
    expect(s.hash).toBe(SECOND_HASH)
  })
  test('hash is key-order independent and prev is inside the hashed bytes', async () => {
    const reordered = Object.fromEntries(Object.entries(GENESIS).reverse())
    expect(await receiptHash(reordered)).toBe(GENESIS_HASH)
    expect(await receiptHash({ ...GENESIS, prev: 'f'.repeat(64) })).not.toBe(GENESIS_HASH)
  })
  test('seal rejects a malformed prev', async () => {
    let threw = false
    try { await seal(GENESIS, 1, 'nope') } catch { threw = true }
    expect(threw).toBe(true)
  })
  test('I.chain vector: order hash', async () => {
    expect(await orderHash([['msg:1', HELLO]])).toBe('e4f908c6178e98f2f9aa87976b04aa41a8f153e464384b49e83f9622b7a33121')
  })
})
