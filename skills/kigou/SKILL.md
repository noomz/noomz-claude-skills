---
name: kigou
description: 'Formats prose explanations, summaries, plans, and briefings for vertical scanning using Japanese typographic symbols (kigou: hishigata ◆, shikaku ■, yajirushi →, komejirushi ※), indentation (jisage), circled numbers (marusuuji ①②③), and bold anchors (futoji), keeping one atomic point per line. Use when asked for "kigou", "easy scanning", "scannable format", "make this easier to scan", or "one point per line", or when rewriting dense prose or delivering multi-part explanations, document summaries, policy breakdowns, or option comparisons for readability.'
---

# Kigou

Format prose for fast vertical scanning instead of dense paragraphs or packed bullet lists, using Japanese **kigou** (typographic symbols), **jisage** (indentation), **marusuuji** (circled numbers), and **futoji** (bold anchors).

Adapted from [Thai Pangsakulyanont's prompt](https://www.facebook.com/share/p/198183SyWS/):

> Format your writing for easy scanning. Use kigou (e.g. hishigata, shikaku, yajirushi, komejirushi), jisage, marusuuji and futoji. Don't pack multiple things in one line just to save vertical space.

**Read [`reference/patterns.md`](reference/patterns.md) for the nesting hierarchy, worked before/after examples (English, engineering, tradeoffs, and Thai), and failure modes.** This file defines the symbol grammar, scope boundaries, and self-check.

## Symbol grammar

| Element | Japanese | Role |
|---|---|---|
| `◆` | *hishigata* (菱形) | Top-level topic, title, or headline verdict |
| `■` | *shikaku* (四角) | Section heading grouping related points |
| `→` | *yajirushi* (矢印) | One atomic fact, action, or takeaway per line |
| `※` | *komejirushi* (米印) | Caveat, exception, or footnote indented under the line it qualifies |
| `① ② ③` | *marusuuji* (丸数字) | Ordered steps, phases, or sequences (switch to `1. 2. 3.` past ⑩) |

Three layout rules bind every block:

- **Jisage (字下げ — indentation):** indent child lines by 2 spaces under their parent (`■` → `→`/`①` → `※`).
- **Futoji (太字 — bold anchors):** bold the key value, term, or decision inside every `→` and `①` line (and on `※` caveats when a concrete condition or limit stands out) so the eye lands on the point immediately. Bold only the anchor, leaving surrounding words plain.
- **One atomic point per line:** put each distinct fact, condition, or consequence on its own line. Split multi-clause sentences into separate `→` lines rather than packing them to save vertical space.

## When to use

- Explaining a concept, architecture, mechanism, or policy
- Summarizing a document, article, thread, or meeting discussion
- Comparing options, tradeoffs, or migration plans
- Summarizing a debugging root cause, code change, or design proposal in chat
- Rewriting dense paragraphs or multi-sentence bullet lists for readability

## Scope boundaries (step aside for these)

**Precedence:** the exclusions below override `When to use`. Explicit invocation (`/kigou`, `$kigou`, `/skill:kigou`) overrides only the short-answer and prose-document exclusions; checklist, executable code, config, diff, and security-warning protections always hold.

- **Measured operational readouts** (counts, costs, latency tables, test-suite telemetry, alarm stacks, timestamped timelines): defer to `readout` when available and the user did not ask for an explanation, or use a Markdown table for multi-column comparisons. When an explanation also cites measured results, keep the explanation in `kigou` and place a Markdown table beneath it (never emit a `readout` block on an explanation request, matching `readout`'s own exclusion).
- **Task checklists and progress lines:** keep Markdown checklists (`1. [ ]` / `- [ ]`) and 1-line between-step narrations untouched.
- **Files written to disk and external artifacts:** keep standard Markdown or plain text for repo docs (`README.md`, specs), commit messages, PR descriptions, and code/diffs. Even when the user explicitly requests *kigou* inside a prose document, never apply it to executable code, config syntax, or diffs.
- **Short 1–3 line answers:** reply directly without `◆ / ■` ceremony unless explicitly invoked.
- **Security warnings and irreversible-action confirmations:** write clear full sentences that cannot be skimmed past.

## Terminal and rendering hygiene

- Place one space after every symbol (`◆ Topic`, `■ Section`, `→ Point`, `※ Note`).
- In strict CommonMark or GFM renderers (which fold single newlines and strip leading ASCII spaces on continuation lines): preserve both *jisage* indentation and rendered `**bold**` by using two non-breaking spaces (`&nbsp;&nbsp;` or U+00A0) per indent level and two trailing spaces at the end of every non-final line inside a block (never leave a trailing break on the block's last line). Use a fenced code block only for plain-text copy where rendered bold is not needed.
- In terminals or chat hosts that preserve single newlines and leading spaces: plain 2-space indentation works directly.
- Never space-pad columns by hand (`◆`, `■`, `※`, and `①` are East Asian Ambiguous Width glyphs whose cell width varies across monospace fonts).
- Keep one list grammar per prose block: use `→` / `①` / `※` inside a *kigou* block rather than mixing `-` bullets at the same level.

## Modes

| Invocation | Effect |
|---|---|
| *(auto)* | Applies when the user asks for scannable formatting, a readability rewrite, or a multi-part explanation, summary, policy breakdown, or option comparison (subject to Scope boundaries) |
| `/kigou` (Claude Code), `$kigou` (Codex), `/skill:kigou` (Pi) | Force *kigou* layout on the next prose response or requested prose document (overrides short-answer and prose-document exclusions only; never touches checklists, code, config, diffs, or security warnings) |

## Check yourself

Before sending, verify all four:

1. Every `→` or `①` line carries a single atomic point (no packed multi-sentence bullets).
2. Caveats, effective dates, and exceptions sit on indented `※` lines instead of long parentheticals.
3. Every `→` and `①` line has a concise `**bold**` anchor (1–4 words; never whole-sentence bold).
4. Scope boundaries hold (`readout` owns non-explanatory measured operational data; checklists, executable code, config, diffs, tables, and unrequested repo files stay in their native format).

## Composition with other skills

- **`readout`:** `readout` owns measured numeric and operational blocks when the user wants measured results rather than an explanation; `kigou` owns prose explanations, summaries, and qualitative breakdowns.
- **`thai-natural-voice`:** `thai-natural-voice` governs tone and phrasing; `kigou` governs vertical layout and symbol hierarchy.
- **`domain-gloss`:** glosses stay inline beside the English term or on an indented `※` line.

## Reference

- [Patterns, before/after examples, and failure modes](reference/patterns.md)

## Credit

- Idea and original prompt by **Thai Pangsakulyanont**: <https://www.facebook.com/share/p/198183SyWS/>
