---
name: kigou
description: Formats prose explanations, summaries, plans, and briefings for vertical scanning using Japanese typographic symbols (kigou: hishigata ◆, shikaku ■, yajirushi →, komejirushi ※), indentation (jisage), circled numbers (marusuuji ①②③), and bold anchors (futoji), keeping one atomic point per line. Use when explaining concepts, summarizing documents or discussions, breaking down policies or options, rewriting dense walls of text for readability, or when asked for "kigou", "easy scanning", "scannable format", "make this easier to scan", or "one point per line".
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
- **Futoji (太字 — bold anchors):** bold the key value, name, or decision inside each line so the eye lands on the point immediately. Bold only the anchor, leaving surrounding words plain.
- **One atomic point per line:** put each distinct fact, condition, or consequence on its own line. Split multi-clause sentences into separate `→` lines rather than packing them to save vertical space.

## When to use

- Explaining a concept, architecture, mechanism, or policy
- Summarizing a document, article, thread, or meeting discussion
- Comparing options, tradeoffs, or migration plans
- Reporting a debugging finding, code change, or design proposal in chat
- Rewriting dense paragraphs or multi-sentence bullet lists for readability

## Scope boundaries (step aside for these)

- **Measured operational readouts** (counts, costs, latency tables, alarm stacks, timestamped timelines): defer to `readout` when available, or use a Markdown table for multi-column comparisons.
- **Task checklists and progress lines:** keep Markdown checklists (`1. [ ]` / `- [ ]`) and 1-line between-step narrations untouched.
- **Files written to disk and external artifacts:** keep standard Markdown or plain text for repo docs (`README.md`, specs), commit messages, PR descriptions, and code/diffs unless the user explicitly asks for *kigou* in that file.
- **Short 1–3 line answers:** reply directly without `◆ / ■` ceremony.
- **Security warnings and irreversible-action confirmations:** write clear full sentences that cannot be skimmed past.

## Terminal and rendering hygiene

- Place one space after every symbol (`◆ Topic`, `■ Section`, `→ Point`, `※ Note`).
- Use 2-space indentation only; never space-pad columns by hand (`◆`, `■`, `※`, and `①` are East Asian Ambiguous Width glyphs whose cell width varies across monospace fonts).
- Keep one list grammar per prose block: use `→` / `①` / `※` inside a *kigou* block rather than mixing `-` bullets at the same level.

## Modes

| Invocation | Effect |
|---|---|
| *(auto)* | Applies when the user asks for scannable output, a structured breakdown, or a readability rewrite |
| `/kigou` (Claude Code), `$kigou` (Codex), `/skill:kigou` (Pi) | Format the next response (or rewrite pasted text) in *kigou* layout |

## Check yourself

Before sending, verify all four:

1. Every `→` or `①` line carries a single atomic point (no packed multi-sentence bullets).
2. Caveats, dates, and exceptions sit on indented `※` lines instead of long parentheticals.
3. Bold (`**...**`) highlights only the key anchor in each line.
4. Scope boundaries hold (checklists, code blocks, tables, and repo files stay in their native format).

## Composition with other skills

- **`readout`:** `readout` owns measured numeric and operational blocks; `kigou` owns prose explanations, summaries, and qualitative breakdowns.
- **`thai-natural-voice`:** `thai-natural-voice` governs tone and phrasing; `kigou` governs vertical layout and symbol hierarchy.
- **`domain-gloss`:** glosses stay inline beside the English term or on an indented `※` line.

## Reference

- [Patterns, before/after examples, and failure modes](reference/patterns.md)

## Credit

- Idea and original prompt by **Thai Pangsakulyanont**: <https://www.facebook.com/share/p/198183SyWS/>
