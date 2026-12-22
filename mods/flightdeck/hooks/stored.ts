// Text read back from state. State is not trusted (V17): another tool or an older build may have written it, so
// every normalizer masks and caps text again here before the pane or the model gets it.
import { scrub } from './hygiene'
import type { SafeText } from './hygiene'

// Every draw reads all of state, and masking it all took a busy deck past its draw budget (V21). So a text that
// scrub() left as it was is remembered as clean. Only such a text is: one that was masked or cut never enters, so
// no secret is held here. More than the state's caps allow at once, so a draw never clears what it just read.
const CLEAN_MAX = 2048
const clean = new Set<string>()

/** A stored text masked and capped as it would be when kept. The masks are not tallied: a draw reads state many times. */
export const storedText = (raw: unknown, cap: number): SafeText => {
  if (typeof raw === 'string' && raw.length <= cap && clean.has(raw)) return raw as SafeText
  const s = scrub(raw, cap)
  if (s.masked === 0 && s.text === raw) {
    if (clean.size >= CLEAN_MAX) clean.clear()
    clean.add(s.text)
  }
  return s.text
}

/** Forgets the clean texts, so a session reset leaves none of the session's text in module memory. */
export const forgetStoredText = () => clean.clear()
