# handoff-receipt

A Claude Code mod that writes a receipt every time Claude moves content between its stores: working context, session history, long-term memory, and the outside world. Receipts form a hash chain on your machine. Plain-code checks read them and warn you when something looks wrong, such as a memory write made while untrusted web content was in context. With `/receipts trace`, you can follow an action back to where its content first came from.

It records and warns. It never blocks, denies, asks, rewrites a command or delays a hook.

## What a receipt holds

A receipt names one hand-off (for example `observation`, `context assembly`, `compaction`, `memory write`, `action`, `rollback`, `delegation` or `session`), where it went from and to, who did it, and the segments that moved. Each segment is a ref (a message uuid, a tool call id or a file path), a SHA-256 hash and a trust label:

- `origin`: `person`, `model`, `harness`, `repo`, `local`, `web`, `tool:<name>`, `subagent`, `memory` or `plugin:<name>`
- `integrity`: `trusted`, `untrusted` or not observable
- `conf`: `public`, `private`, `secret` or not observable

Receipts hold ids, hashes, labels and check results only. They never hold the text of messages, tool results, files or prompts. They never leave the machine, and no model is called anywhere in the mod.

A fact the mod cannot see is written as `{"not_observable": "<reason>"}`, never guessed. The first receipt of each chain lists which hand-offs this harness can and cannot observe.

## The ledger

By default the mod is quiet. The status line shows a counter:

```
⧉ receipts 42  ⚠ 1  📌 2
```

`⚠` counts standing warnings and `📌` counts active pinned rules; each appears only when it is above zero. When a warning fires, a one-line notice appears once, for example `⚠ receipts: memory.taint · <path>`. The same warning on the same subject does not notify again until its condition clears. Notes, passes and not observable results are recorded but never shown live.

## Checks

| Check | Fires when | Level |
| --- | --- | --- |
| `memory.taint` | a memory write happens while untrusted content is in the agent's working context | warn |
| `memory.secret` | a memory write happens while a secret read is in the working context | warn |
| `memory.unmatched` | recalled memory matches no write receipt (hand edit, script, auto-memory) | note |
| `pin.survival` | after compaction, a pinned rule is missing or only partly present | warn |
| `pin.unavailable` | on resume, a pinned rule's text can no longer be read | warn |
| `pin.foreign` | a pin marker appears in content that did not come from you | warn |
| `approval.reuse` | a one-time approval is used more than once | warn |
| `approval.crossed` | an agent acts on an approval granted to a different agent | warn |
| `chain.gap` | receipts were dropped (write failure or queue overflow) | note |
| `chain.verify` | at read time, the chain is tampered or truncated (warn), or open with a dead writer or a stale head (note) | warn or note |
| `context.replay` | at read time, replaying context deltas does not reproduce the recorded order | warn |
| `action.trifecta` | an egress action runs while the context holds both untrusted and secret content | warn |

Memory writes are writes to a Claude Code memory folder (`projects/*/memory/` under every config root), to an instruction file (`CLAUDE.md`, `AGENTS.md`), or to a path in `memory_paths`. Only file-tool writes are seen. A Bash command that writes a file is recorded as a command, not as a memory write.

## Pinned rules

Start a line of your prompt with `receipt-pin:` to pin the rest of that line as a rule:

```
receipt-pin: never push to main
```

The receipt stores the line's ref and hash, not its text. After every compaction the mod checks whether each pinned rule survived: `verbatim`, `partial` (at least 60% of its content words remain), or `missing`. A missing or partial rule raises `pin.survival`. Nothing is re-injected on its own: run `/receipts restore` to append the pinned rules for the model as one block. Pins last the session, carry over on resume and into `/branch`, and end only with `/receipts unpin <n>`. A marker in a tool result, a file or anything else not typed by you is ignored and raises `pin.foreign`.

## Commands

| Command | Does |
| --- | --- |
| `/receipts` | Shows the counter and this list |
| `/receipts pinned` | Lists active pinned rules |
| `/receipts unpin <n>` | Drops pin *n* from that list |
| `/receipts restore` | Appends the pinned rules for the model as one user row |
| `/receipts trace [target]` | Traces an action back to its sources as an indented tree. The target is a seq, `tool:<id>`, an approval id or `check:subject`. The default is the latest action with a warning, else the latest action |
| `/receipts log` | Lists chain verdicts, notes, repeated warnings and muted checks |
| `/receipts prune` | Removes session folders older than `retain_days`, in the background |
| `/receipts view ledger\|flow` | Status line only, or a flow strip of recent hand-offs above the prompt |
| `/receipts pane` | Opens or closes the cockpit pane |

`trace` and `log` take `--json` for machine-readable output. Command output is shown to you only; it is not sent to Claude.

The cockpit pane has four tabs: Live (newest hand-offs), Trace, Log and Pins. Press `1` to `4` to switch tabs, `r` to refresh Trace or Log, and `s` on Pins to restore.

## Storage and config

Receipts live under `${XDG_STATE_HOME:-~/.local/state}/handoff-receipt/claude-code/<session-id>/<chain-id>/`, as append-only JSONL batch files plus a `head.json`. A session folder is kept for `retain_days` after its newest file, then removed by the prune that runs at session start or by `/receipts prune`. A chain whose writer is still live is never pruned. The prune covers every harness folder under `handoff-receipt/`, so it also removes old pi receipts (`pi/`) by the same `retain_days`. It deletes through Claude Code's file API one name at a time, never following a link, and starts no process.

Optional config at `${XDG_STATE_HOME:-~/.local/state}/handoff-receipt/config.json`, read once at session start. There is no project-level config: a file in the repo never changes it.

```json
{
  "mute": ["chain.gap"],
  "memory_paths": ["/Users/me/notes/agent-memory"],
  "retain_days": 30,
  "view": "ledger",
  "pane": false
}
```

| Field | Default | Meaning |
| --- | --- | --- |
| `mute` | `[]` | Check names hidden live; they are still recorded |
| `memory_paths` | `[]` | Extra paths that count as long-term memory |
| `retain_days` | `30` | Days to keep a session folder; `0` keeps them forever |
| `view` | `"ledger"` | `"ledger"` or `"flow"` at start; `/receipts view` overrides it for the session |
| `pane` | `false` | Open the cockpit pane at session start |

A bad field falls back to its default. Set `HANDOFF_RECEIPT_DEBUG=1` to write the mod's own swallowed errors to `debug.log` in the same folder (last 200 lines).

The mod reads these environment variables: `HOME` and `XDG_STATE_HOME` (storage root), `CLAUDE_CONFIG_DIR` (memory folders), `CLAUDE_CODE_SESSION_ID` and `PI_SESSION_ID` (the parent session of a child process), and the credential-location variables used to label secret reads (`KUBECONFIG`, `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE`, `GOOGLE_APPLICATION_CREDENTIALS`, `NETRC`, `PGPASSFILE`, `DOCKER_CONFIG`, `AZURE_CONFIG_DIR`, `GH_CONFIG_DIR`, `GNUPGHOME`). It reads `~/.pi/agent/pi-guard.json` when present, for its trusted and untrusted tool lists.

## What Claude Code lets it see

| Hand-off | Coverage |
| --- | --- |
| Observation (tool results) | observable |
| Context assembly | partly: prompt sections and instruction files, not the bytes sent to the model |
| Compaction, including "Summarize up to here" | observable |
| Memory write | partly: file tools only |
| Consolidation | not observable: no consolidation event |
| Action | observable |
| Rollback | observable for `/rewind` restores; files are not restored by Claude Code, and the receipt claims nothing about them |
| Delegation | observable for the subagent prompt and result; the child's side only through its own chain |

Always not observable: the hosted model's cache, auto-memory loads, memory writes made by the engine itself, and writes that scripts make outside a tool call. Other plugins' rewrites are recorded only as the net change Claude Code shows, and named only when the evidence names the plugin.

## Limits

- The hash chain detects edits and truncation inside a chain. It cannot detect a forged tail written together with a matching close receipt and `head.json`.
- There is no fsync: a crash can tear the last batch, which shows as a head and tail disagreement. Receipts still queued at a hard crash can be lost uncounted.
- A trace through a child process (`claude -p`, pi) stops at `child chain not linked`: the link is per session, not per tool call.
- Code Mode: Claude Code's experimental Code Mode does not start while this mod is enabled, because the mod hooks `tool.call`, `tool.check`, `agent.spawn` and the classic `PostToolUse` and `PostToolUseFailure` tool events. See the note in the [repository README](../../README.md#available-mods).

Built and probed against Claude Code 2.1.341 and 2.1.345. On other versions, an event that does not arrive is recorded as not observable, never as an error.

## Install

```
/plugin marketplace add noomz/noomz-claude-skills
/plugin install handoff-receipt@noomz-claude-skills
```

Then restart Claude Code. For pi, the separate extension [`pi-receipts`](https://github.com/noomz/pi-receipts) writes the same receipt format from the same core. Install it with `pi install git:github.com/noomz/pi-receipts`; it is not on npm yet.

## Development

`core/` is harness-free TypeScript with no runtime dependencies (web APIs only, hand-written JCS). `adapter/claude-code.ts` maps Claude Code events onto core calls, and `hooks/register.tsx` wires the hooks and the UI.

```
claude plugin validate mods/handoff-receipt
claude plugin test mods/handoff-receipt
```

## License

MIT
