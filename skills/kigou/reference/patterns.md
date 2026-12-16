# Kigou patterns and examples

Table of contents:
- [Nesting hierarchy](#nesting-hierarchy)
- [Example 1: Policy or news explainer (before vs after)](#example-1-policy-or-news-explainer-before-vs-after)
- [Example 2: Engineering debug summary (chat)](#example-2-engineering-debug-summary-chat)
- [Example 3: Tradeoff comparison](#example-3-tradeoff-comparison)
- [Example 4: Thai technical briefing](#example-4-thai-technical-briefing)
- [Failure modes](#failure-modes)

---

## Nesting hierarchy

Keep depth to at most three levels so the left margin stays clean on narrow terminals. Worked examples below are shown in fenced blocks so GitHub-flavored Markdown preserves exact line breaks and 2-space *jisage* indentation:

```markdown
◆ Top-level topic or verdict

■ Section heading
  → Atomic point with **bold anchor**
  → Second atomic point with **key outcome**
    ※ Indented caveat with **explicit condition**

■ Ordered sequence
  ① First step with **key target**
  ② Second step with **state change**
    ※ Precondition or edge case for **step ②**
  ③ Final step with **expected result**
```

Spacing rules:
- One blank line before each `■` section.
- Two spaces of *jisage* per nesting level (`■` at col 0, `→`/`①` at col 2, `※` at col 4).
- One space after every glyph (`◆ `, `■ `, `→ `, `※ `, `① `).
- In strict CommonMark/GFM renderers that fold single newlines and strip leading ASCII spaces: use two non-breaking spaces (`&nbsp;&nbsp;` or U+00A0) per indent level and end every non-final line inside a block with two trailing spaces so both indentation and rendered `**bold**` survive.

---

## Example 1: Policy or news explainer (before vs after)

### Before (dense default Markdown)

> The new API rate-limit tier rolls out at the start of the next billing cycle for all workspace plans.
>
> **How limits work**
> - Free workspaces get 60 requests per minute with a burst ceiling of 100, and exceeding the cap returns HTTP 429 with a `Retry-After` header.
> - Pro workspaces get 600 requests per minute per API key, though legacy keys created under the prior plan stay on the old 300 req/min cap until rotated.

### After (*kigou* layout)

```markdown
◆ New API rate-limit tier

■ Rollout
  → Applies to **all workspace plans**
    ※ Takes effect at the start of the **next billing cycle**

■ Free workspaces
  → Base limit: **60 req/min**
  → Burst ceiling: **100 req/min**
  → Over-limit response: **HTTP 429** with a `Retry-After` header

■ Pro workspaces
  → Base limit: **600 req/min** per API key
    ※ Legacy keys from the prior plan stay at **300 req/min** until rotated
```

---

## Example 2: Engineering debug summary (chat)

Keep the root-cause and fix narrative in `kigou`. When reporting full measured test-suite metrics or latencies alongside an explanation, place a Markdown table beneath the prose summary (reserve `readout` blocks for non-explanatory operational result requests):

```markdown
◆ Fixed `auth_token` refresh race in `src/auth/session.ts`

■ Root cause
  → Concurrent **401 responses** each triggered a separate `/refresh` request
  → The second call **invalidated the first token** before callers retried
    ※ Reproduced only under **parallel tab refreshes**

■ Fix
  ① Added an in-flight **`refreshPromise` mutex** in `src/auth/session.ts`
  ② Cleared the mutex in **`finally`**
    ※ Allows later expirations to **refresh normally**
  ③ Added a **concurrent-401 regression test** in `src/auth/session.test.ts`

■ Outcome
  → Parallel tabs **share one refresh**
  → Queued requests **retry cleanly**
```

---

## Example 3: Tradeoff comparison

```markdown
◆ Where to place the formatting rule

■ Option A: Scoped section in `CLAUDE.md`
  → Active **by default** across every session
  → Adds **baseline context tokens** on every turn
    ※ Requires **explicit exclusions** so checklists and repo docs stay untouched

■ Option B: Shareable Agent Skill (`skills/kigou/`)
  → Loads body instructions **only when triggered**
  → Portable across **three harnesses**: Claude Code, Codex, Pi
  → One-command install in **Claude Code** via `/plugin install kigou@noomz-claude-skills`
    ※ Requires the marketplace **already registered**

■ Recommendation
  → Start with **Option B** when sharing across tools or teammates
```

---

## Example 4: Thai technical briefing

*Kigou* is especially effective in Thai, where sentences lack word spaces and dense paragraphs slow scanning down:

```markdown
◆ สรุปการย้ายระบบยืนยันตัวตนไป OAuth 2.1

■ สิ่งที่เปลี่ยน
  → ยกเลิก **Implicit Grant** ทั้งหมด
  → บังคับใช้ **PKCE** กับทุก public client
    ※ ครอบคลุม **web และ mobile**

■ ขั้นตอนการย้าย
  ① เปิดรับ **PKCE** บน authorization server ก่อน
  ② อัปเดต client ทั้งหมดให้ส่ง **`code_challenge`**
  ③ ตรวจสอบ log จนไม่พบ **traffic ค้าง**
  ④ ปิด **legacy flow**
    ※ เผื่อหน้าต่าง rollback อย่างน้อย **48 ชั่วโมง**
```

---

## Failure modes

- **Packing multiple facts onto one `→` line:** defeats the whole format. If a line has two clauses joined by "and", "while", or a semicolon, split it into two `→` lines or move the qualifier to an indented `※`.
- **Bolding whole sentences:** turns *futoji* into visual noise. Bold only the 1–4 word anchor (a number, status, flag, or decision).
- **Ceremony on trivial replies:** wrapping a 1-line yes/no or short command reply in `◆` and `■` adds friction instead of clarity. Skip *kigou* for 1–3 line answers unless explicitly invoked.
- **Mixing `-` bullets and `→` arrows:** keep one symbol grammar per block; reserve `- [ ]` strictly for checklists.
- **Leaking *kigou* into repo files or code:** `README.md`, PR descriptions, commit messages, and code/diffs expect standard Markdown or plain code unless the user explicitly asks for *kigou* in a prose doc (never inside executable code or diffs).
- **Using `kigou` for numeric tables or incident telemetry:** multi-column comparisons belong in Markdown tables, and measured operational telemetry belongs in `readout`.

---

Adapted from [Thai Pangsakulyanont's prompt](https://www.facebook.com/share/p/198183SyWS/).
