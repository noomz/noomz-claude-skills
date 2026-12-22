// Terminal cells (V33): what a string takes when drawn, which is neither its length nor its code points.
// The engine gives a mod no measure of its own, so these rules follow the one its runtime uses.

/** First and last code points of the runs two cells wide, East Asian wide and fullwidth, that are not emoji. */
const WIDE_RUNS = [
  0x1100, 0x115f, 0x2329, 0x232a, 0x2630, 0x2637, 0x268a, 0x268f, 0x2e80, 0x2e99, 0x2e9b, 0x2ef3,
  0x2f00, 0x2fd5, 0x2ff0, 0x3029, 0x302e, 0x303e, 0x3041, 0x3096, 0x309b, 0x30ff, 0x3105, 0x312f,
  0x3131, 0x318e, 0x3190, 0x31e5, 0x31ef, 0x321e, 0x3220, 0x3247, 0x3250, 0xa48c, 0xa490, 0xa4c6,
  0xa960, 0xa97c, 0xac00, 0xd7a3, 0xf900, 0xfaff, 0xfe10, 0xfe19, 0xfe30, 0xfe52, 0xfe54, 0xfe66,
  0xfe68, 0xfe6b, 0xff01, 0xff60, 0xffe0, 0xffe6, 0x16fe0, 0x16fe3, 0x16ff0, 0x16ff6, 0x17000, 0x18cd5,
  0x18cff, 0x18d1e, 0x18d80, 0x18df2, 0x1aff0, 0x1aff3, 0x1aff5, 0x1affb, 0x1affd, 0x1affe, 0x1b000, 0x1b122,
  0x1b132, 0x1b132, 0x1b150, 0x1b152, 0x1b155, 0x1b155, 0x1b164, 0x1b167, 0x1b170, 0x1b2fb, 0x1d300, 0x1d356,
  0x1d360, 0x1d376, 0x1f200, 0x1f200, 0x1f202, 0x1f202, 0x1f210, 0x1f219, 0x1f21b, 0x1f22e, 0x1f230, 0x1f231,
  0x1f237, 0x1f237, 0x1f23b, 0x1f23b, 0x1f240, 0x1f248, 0x1f260, 0x1f265, 0x20000, 0x2fffd, 0x30000, 0x3fffd,
]
/** First and last code points of the runs with no cell of their own that no mark category covers: most Indic vowel signs, and the vowels and finals of a composed Hangul syllable. */
const ZERO_RUNS = [
  0x93b, 0x93b, 0x93e, 0x940, 0x949, 0x94c, 0x980, 0x980, 0x982, 0x982, 0x9ba, 0x9bb,
  0x9be, 0x9c0, 0x9c5, 0x9cc, 0x9d1, 0x9d7, 0xa00, 0xa00, 0xa3a, 0xa3b, 0xa3e, 0xa40,
  0xa43, 0xa46, 0xa49, 0xa4a, 0xa52, 0xa57, 0xa62, 0xa63, 0xa80, 0xa80, 0xaba, 0xabb,
  0xabe, 0xac0, 0xac6, 0xac6, 0xac9, 0xacc, 0xad1, 0xad7, 0xb00, 0xb00, 0xb02, 0xb02,
  0xb3a, 0xb3b, 0xb3e, 0xb3e, 0xb40, 0xb40, 0xb45, 0xb4c, 0xb51, 0xb54, 0xb57, 0xb57,
  0xb80, 0xb81, 0xbba, 0xbbc, 0xbbe, 0xbbf, 0xbc1, 0xbcc, 0xbd1, 0xbd7, 0xbe2, 0xbe3,
  0xc01, 0xc02, 0xc3a, 0xc3b, 0xc41, 0xc45, 0xc49, 0xc49, 0xc51, 0xc54, 0xc57, 0xc57,
  0xc80, 0xc80, 0xc82, 0xc82, 0xcba, 0xcbb, 0xcbe, 0xcbe, 0xcc0, 0xcc5, 0xcc7, 0xccb,
  0xcd1, 0xcd7, 0xd02, 0xd02, 0xd3a, 0xd3a, 0xd3e, 0xd40, 0xd45, 0xd4c, 0x1160, 0x11ff,
  0x1ade, 0x1adf, 0x1aec, 0x1aff, 0x2065, 0x2065, 0x20f1, 0x20ff, 0xd7b0, 0xd7ff, 0xe0000, 0xe0000,
  0xe0002, 0xe001f,
]
const hex = (n: number) => `\\u{${n.toString(16)}}`
const runs = (list: readonly number[]) => list.map((n, i) => (i % 2 === 0 ? hex(n) : `-${hex(n)}`)).join('')
const WIDE_CLASS = `\\p{Emoji_Presentation}${runs(WIDE_RUNS)}`
// Marks, format characters and controls take no cell.
const ZERO_CLASS = `\\p{Mn}\\p{Me}\\p{Cf}\\p{Cc}${runs(ZERO_RUNS)}`
const WIDE = new RegExp(`[${WIDE_CLASS}]`, 'u')
const ZERO = new RegExp(`[${ZERO_CLASS}]`, 'u')
/** Without one of these, every code point is one cell and stands alone: the common row, measured fast. */
const UNEVEN = new RegExp(`[${WIDE_CLASS}${ZERO_CLASS}]`, 'u')
// One emoji of several code points: a flag, a keycap, or a pictograph with a skin tone, a joiner or the emoji selector.
const EMOJI_SEQUENCE = /^(?:\p{RI}{2}|[0-9#*]\u{fe0f}?\u{20e3}|\p{Extended_Pictographic}(?:.*[\u{fe0f}\u{200d}]|\p{Emoji_Modifier}).*)$/su
const LONE_FLAG_LETTER = /^\p{RI}$/u

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The characters a person sees: a base with its marks, or one whole emoji. A cut goes only between two. */
export const graphemes = (s: string): string[] => (UNEVEN.test(s) ? Array.from(SEGMENTER.segment(s), x => x.segment) : [...s])

const graphemeCells = (g: string): number => {
  if (EMOJI_SEQUENCE.test(g)) return 2
  if (LONE_FLAG_LETTER.test(g)) return 1
  let n = 0
  for (const c of g) n += ZERO.test(c) ? 0 : WIDE.test(c) ? 2 : 1
  return n
}

/** The terminal cells `s` takes. */
export const textCells = (s: string): number => (UNEVEN.test(s) ? graphemes(s).reduce((n, g) => n + graphemeCells(g), 0) : [...s].length)

/** The longest start of `s` that takes at most `n` cells: one short where a wide character would straddle the edge. */
export const cutCells = (s: string, n: number): string => {
  let used = 0
  let out = ''
  for (const g of graphemes(s)) {
    used += graphemeCells(g)
    if (used > n) break
    out += g
  }
  return out
}

/** `s` whole when it fits `n` cells, else its start and an ellipsis, never over `n`. */
export const clipCells = (s: string, n: number): string => (n <= 0 ? '' : textCells(s) <= n ? s : `${cutCells(s, n - 1)}…`)

/** `s` padded with spaces to `n` cells. */
export const padCells = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - textCells(s)))

/**
 * The rows a terminal takes to word-wrap `text` at `width` cells, a word longer than a row split between
 * characters. A space at a row's edge is counted, drawn or not, so a subject's height is never under (V10).
 */
export const wrapRows = (text: string, width: number): number => {
  const w = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1
  let rows = 1
  let used = 0
  const nextRow = () => {
    rows += 1
    used = 0
  }
  text.split(' ').forEach((word, i) => {
    // The space before a word is drawn too: an indent takes cells, and a full row passes it to the next.
    if (i > 0) {
      if (used >= w) nextRow()
      used += 1
    }
    const n = textCells(word)
    if (n <= w) {
      if (n > 0 && used > 0 && used + n > w) nextRow()
      used += n
      return
    }
    // Too long for any row: it starts on this one unless a fresh row would split it less.
    const splitsHere = 1 + Math.floor((n - (w - used) - 1) / w)
    if (Math.floor((n - 1) / w) < splitsHere) nextRow()
    for (const g of graphemes(word)) {
      const c = graphemeCells(g)
      if (used > 0 && used + c > w) nextRow()
      used += c
    }
  })
  return rows
}
