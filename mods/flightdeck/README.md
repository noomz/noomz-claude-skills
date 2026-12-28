# Flightdeck

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code 2.1.353](https://img.shields.io/badge/Claude%20Code-2.1.353%20mod-d97757.svg)](https://claude.com/blog/claude-code-mods)

**A Claude Code mod that puts a steady, live dashboard beside your session.** Big stats for context, speed, cache, quota and the turn. A permission gate where you can approve and retry a call you refused. Workers as a tree on one timeline. The skills and MCP servers in use, a todo list the model keeps, and a session log. Its numbers come from session events. In passive use Flightdeck sends nothing over the network, and the one text it gives the model is the todo list.

This is a hardened port of [scasella/claude-flightdeck](https://github.com/scasella/claude-flightdeck) v0.3.2, with the main box and session log changes from upstream v0.4.0. Version 0.14.0 redraws the whole pane. One rule holds throughout: session text reaches state, the pane or the model only through `scrub()` in [`hooks/hygiene.ts`](hooks/hygiene.ts), and a canary test feeds secrets through each place flightdeck reads text. It keeps derived fields, never prompts, tool arguments or answers.

**Advisor support has ended.** Claude Code deprecated its advisor and turns it off, so 0.14.0 removes Flightdeck's advisor panel, its four options, and the consult history, roster and log lines it kept. A reviewer or architect subagent is now an ordinary worker row under its own type name.

![flightdeck demo: the pane tracks vitals, permission checks and a subagent card while Claude works](../../docs/media/flightdeck.gif)

The recording shows the pane as it was before 0.14.0.

## Install

Uninstall the upstream plugin first, if you have it. Two plugins named `flightdeck` would both draw a pane.

Inside Claude Code (tested on 2.1.353):

```
/plugin marketplace add noomz/noomz-claude-skills
/plugin install flightdeck@noomz-claude-skills
/reload-plugins
/flightdeck
```

To update later, run `claude plugin marketplace update noomz-claude-skills` and then `claude plugin update flightdeck@noomz-claude-skills` in a terminal, and restart Claude Code. A marketplace update or `/reload-plugins` alone keeps the version you have installed.

The installer may say config options aren't set; the defaults are fine, and [`/config`](#configure) changes them.

Mods are an early-access Claude Code feature and their API can change between releases. If something breaks, see [Troubleshooting](#troubleshooting).

## What you see

The pane is one design, drawn in [four sizes](#sizes). From the top:

- **Top block.** Four rows that are always drawn:
  - The status row: `● working` or `○ idle`, the step count, and `<n> masked` once masking has happened.
  - The session row: the masked session id as a Button. Press `⧉` to copy the id, and the attention row says it was copied. After `/clear` or a resume it shows the new session's id.
  - The model row: the model, effort, the last permission mode seen (`last: <mode>`) and the Claude Code version.
  - The attention row: empty when nothing waits, and a notice with a `review ▸` Button when a refused call or a permission ask waits for you.
- **Stats.** CONTEXT (percent, tokens and compactions `⟲`, with a bar), SPEED (the last output rate in tokens per second, a bar history, average and peak), CACHE (hit percent, read and new tokens), QUOTA (two slots, 5h then 7d, each a bar with its percent and time to reset, `+N` when there are more limits, and the session cost), and TURN (the running turn with its clock, edits and errors, and the last finished turn with its duration, agents, edits, errors and cost).
- **Sections**, below one rule:

| Section | Shows | From |
| --- | --- | --- |
| **TODO** | the session's todo list: `▶` the active todo, `○` open, `✓` done, with `<done> of <total> done`. The model keeps it through its `todo` tool. You add and tick todos only with [`todoEdits`](#configure) on | the `todo` tool, `/flightdeck todo` |
| **GATE** | permission checks by family (`file`, `shell`, `other`; press `f`, `s` or `o` for the last 5 of one) and the [denied calls](#denied-calls) (`d`), each refusal one row with its verdict and, where allowed, **approve** and **retry** on that row | `tool.check`, settled by the `tool.call` around it or by its loop's `turn.complete` |
| **WORKERS** | native subagents, external launches and managed runs as rows on one time axis: number, state mark, name, a lane from start to end, and elapsed time. A child sits under its parent with a branch mark. One detail row names the selected worker's type, model, context and tool count. Done workers fold behind `h`, rows past the cap fold into `+N more`, and the last row counts other model loops that match no worker | `agent.spawn`, `turn.step`, `tool.call`, `turn.complete` |
| **USE** | skills by name and run count, then MCP servers with their state (connected, needs sign-in, failed) and call counts, used servers first | the Skill tool's `tool.call`, `mcp__server__tool` calls, the engine's server list |
| **LOG** | each turn you type as `you · new turn · <n> chars`, a turn the engine started as `engine` and a fixed label, spawns, wakeups, completions, edits, errors and denials; only the viewed agent's lines while you view one | all of the above |

Every row of the top block and the stats is drawn in every state, and a dash stands in for a value nobody has reported yet, so nothing jumps when an ask comes and goes.

Run `/flightdeck id` to view the current session ID from `$.session.id()`, scrubbed and capped at 64 characters. After a clear or resume, it reports `unavailable` until the host provides an ID other than the one that ended, and the session row draws a dash with nothing to copy. The ended ID is kept scrubbed in module memory for that comparison and only its length appears in `/flightdeck audit`.

External rows recognize Bash launches using `codex exec`, Pi print mode (`-p` or `--print`), `hermes chat --oneshot`, or Grok headless mode (`-p`, `--single`, `--prompt-file`, or `--prompt-json`). Flightdeck reads each command in a chain (`;`, `&&`, `||`, `|`, `&`, or a new line) and ignores redirects, heredoc bodies, and the contents of `$(...)` substitutions, so `codex exec "$(cat brief.md)" > out.log 2>&1; echo $?` shows a codex row. The first command that launches an agent names the row. Leading `VAR=value` assignments and a path to the binary are allowed. A launch inside `sh -c`, `env`, or another wrapper is not detected, and a line with an unterminated quote, substitution, or heredoc is not read at all. A background task ID and a matching task notification may update the row, but notifications are not guaranteed to arrive. `handed off` means Flightdeck cannot establish the agent's outcome; a successful shell exit does not prove detached work succeeded. External rows have no transcript hotkey, model, token counts, or retry action. Flightdeck retains bounded, scrubbed call and task IDs, provider and status labels, and timestamps, not the external command, prompt, or output.

Managed activity is off until `/flightdeck managed on`. A prompt then starts one new `pi-bolt --mode json --no-session --no-tools --offline` session, up to two at a time. The row shows `live`, `completed`, or `unavailable`, plus the event type, and has no transcript. A missing session header or a failed start stays `unavailable`; a cancel reads `cancel requested` until the process ends. Flightdeck discards the prompt, answer, paths, and raw events after processing, and drops any partial event line longer than 8 KiB rather than holding it. The prompt is passed as a process argument and may be visible to other local processes. The child inherits the host environment and can send the prompt to its configured model provider; Claude's native tool permission checks do not wrap the child. Do not enter secrets. Turning managed activity off, resetting, clearing, or resuming aborts the children, drops the rows, and reports the aborted run unavailable. This does not resume an existing session. Codex, Hermes, and Grok managed launches are unavailable.

A direct run of the Pi command returned a session header and lifecycle events. Managed launching and pane rendering are covered by simulated plugin tests, but have not been verified together in a live Claude session on terminal, desktop, VS Code, or mobile. No external transcript navigation is available.

### Sizes

The `layout` option (or `/flightdeck layout`) picks one of four sizes. `auto`, the default, picks by the seat Claude Code gives the pane:

| Size | When (`auto`) | Draws |
| --- | --- | --- |
| **strip** | inline above the prompt, or fewer than 16 body rows | at most 5 rows: status with TURN in it (the clock and edits while working, else the last turn's result and duration), a one-row stats summary, the attention row, todos and workers, then gate, use and the newest log line (gate and log only while shown). A lower seat drops the gate, use and log row first, then todos and workers, then the stats |
| **narrow** | under 52 columns | the top block, each stat as one row with every bar in one column, a row of tabs, and one section |
| **tall** | every shown section fits open | the top block, the full stats, and every shown section open, stacked |
| **short** | the sections do not all fit open | the top block, the full stats, a row of tabs with counts (`t` TODO, `g` GATE, `w` WORKERS, `u` USE, `l` LOG), and one section. A seat too low for the full stats draws the one-row stats of `narrow` |

Under tabs, GATE opens by itself when a refusal you can approve or a permission ask is newer than your last tab press, and stays open while an approved call waits for its retry. It then lists the refusals, even if you left a `file`, `shell` or `other` list open; a list you open after that stays until something newer waits. In **tall**, where GATE is always open, a list you left open gives way only to a newer refusal you can approve, or an approval waiting for its retry; a permission ask alone leaves it open. WORKERS opens by itself when a worker starts after your last tab press. Otherwise your pick holds. In auto mode, a call the classifier is checking waits on nobody, so it is not counted as pending and opens nothing. If Claude Code asks you about such a call after all, because the classifier gave no verdict, another plugin's hook on it asks, or Claude Code keeps that kind of call for you (such as reading a network path), the dialog shows as usual, but GATE does not count it. The mode is the main conversation's: a worker set to auto mode under a main conversation that is not in it still opens GATE while its calls are checked.

`open` forces `tall`, `tabs` forces `short` and `strip` forces the strip. The tabs take short labels (`WORK` for WORKERS) under 52 columns, forced or not, and wherever the long row does not fit. A forced size the pane cannot hold steps down, so nothing is drawn past the body: `open` below 22 rows becomes `tabs`, and `tabs` below 17 rows becomes the strip. A forced `open` too low for every section cuts them from the bottom and counts the rows left out; while an approval acts, the sections above GATE give up rows so its **retry** and `forget all` stay drawn, at 22 rows in place of the count. On the terminal, below 40 columns or 2 rows, Flightdeck draws an empty body, whatever is set (other surfaces draw at least 40 columns); it does not close the pane, so its content returns with enough room.

## Use

| Command | Does |
| --- | --- |
| `/flightdeck` | open the pane |
| `/flightdeck close` | close it |
| `/flightdeck id` | print the current scrubbed session ID (or `unavailable` right after a clear or resume) |
| `/flightdeck todo` | print the todo list |
| `/flightdeck todo <text>` | add a todo, with [`todoEdits`](#configure) on. Off, it changes nothing and says how to turn edits on |
| `/flightdeck reset` | clear workers, checks and their totals, the log, the turn, todos, skill and MCP counts, the speed history and the masked count (the model, mode, Claude Code version, server list, cost, rate limits and compactions stay) |
| `/flightdeck audit` | list retained text field paths and lengths, plus the masked count and the ended session ID's length. It prints no values |
| `/flightdeck layout auto\|open\|tabs\|strip` | override the layout for this session |
| `/flightdeck gate show\|hide` | show or hide GATE without changing permissions or intervention. `show` adds GATE as the last section and tab, before an added LOG, when `panels` leaves it out |
| `/flightdeck log show\|hide` | show or hide LOG, the strip's newest log line included, without stopping bounded log collection. `show` adds LOG as the last section and tab when `panels` leaves it out |
| `/flightdeck intervention on\|off` | enable or disable Flightdeck approval and retry. Turning it off forgets all Flightdeck grants. Claude Code's native permissions remain in force |
| `/flightdeck managed on\|off` | enable or disable managed pi-bolt sessions. Turning it off aborts every session Flightdeck started and drops its rows |
| `/flightdeck managed <prompt>` | start one new pi-bolt session with that one-line prompt, while managed activity is on |
| `/flightdeck managed cancel` | ask the running managed sessions to stop. The row stays unavailable until the process ends |

Focus the pane with `ctrl+x tab`, then press a Button's key, or click the Button:

| Key | Does |
| --- | --- |
| `t` `g` `w` `u` `l` | under tabs: show TODO, GATE, WORKERS, USE or LOG |
| `1`–`8` | show that native subagent's conversation in the main view; press it again to return |
| `m` | return the main view to the main conversation (shown while you view an agent) |
| `h` | show or hide done workers |
| `f` `s` `o` | in GATE: the last 5 file, shell or other checks |
| `d` | in GATE: the denied calls |
| `a` `r` `x` | in the denied calls: arm or confirm the newest approvable refusal drawn, retry the newest approved one, forget every approval |

With [`todoEdits`](#configure) on, TODO also draws an **add** Button and each todo is a Button that ticks it.

`/clear` and a resume reset the pane along with the conversation. What Claude Code knows is read again at once: its version, the permission mode, the MCP servers, the cost and the rate limits. What you switched with `/flightdeck gate`, `log` or `intervention` stays as you left it, also when you switch it while the new conversation is still loading. The model shows after the next request.

### Inspect a subagent

If Flightdeck still tracks a subagent as running but Claude Code no longer lists it or reports that it ended, Flightdeck marks it `stale` when the next event arrives. Click **stale ×** to remove the row from Flightdeck. If Claude Code's list of agents cannot be read at that moment, the row stays. This does not stop the agent or delete its transcript. External and managed agent rows are unchanged.

Press a worker's number (`1` to `8`) to open that agent's conversation in the main view, as the tasks list does. Your next Enter goes to that agent. Press the number again, or `m`, to return to the main conversation. Claude Code draws the conversation; flightdeck stores none of it. While you view an agent, the detail row names it, and LOG shows only its lines.

Claude Code cannot show every agent, for example a workflow agent, or a finished agent with no saved transcript. Then the detail row says why, masked: `not shown: <reason>`.

### Denied calls

In GATE, press `d` (the `denied` Button) to list the refusals: every one you can still approve or retry, the one refused last first, then the latest others, up to 4 rows in all when fewer than 4 wait for you. Under a tab the list takes every row left in the pane. When rows run short, the row you armed is kept first, then **retry**; `forget all` stays, a refusal too tall for the rows left is passed over for one that fits, and `+N more` counts the refusals left out. Each row says what refused the call:

| Label | Meaning | Can you approve it here? |
| --- | --- | --- |
| `rule <rule>` | a deny rule in your settings | No. Edit the settings. |
| `hook <hook>` | a hook refused it | No. |
| `policy` | the mode, the tool's own check, or your organization | No. |
| `refused · you` | it was asked and you pressed No | Yes, when no settings rule, hook, setting, plugin or organization ceiling was behind the ask, and Claude Code did not approve it for you. |
| `refused · dontAsk` | it was asked and nobody could be asked, as in `dontAsk` mode or a background agent | Yes, on the same terms. |
| `refused · hook` | it was asked, then a hook denied it as the call was made | No. |
| `refused` | it was asked and still open when its loop's turn ended, so flightdeck cannot tell who refused it | Yes, on the same terms. |

A call counts as refused in three cases:

- You pressed No on its permission dialog. Claude Code answers that call with its own sentence, `The user doesn't want to proceed with this tool use` in the main loop and `Permission for this tool use was denied. The tool use was rejected` in a subagent, and flightdeck matches it. A call a Code Mode script made carries the same sentence inside Claude Code's error wrapper, and flightdeck reads it there too. As a backstop, an ask still open when that loop's turn ends counts as refused too, since a turn cannot end while a dialog is open or a tool runs.
- Nobody could be asked, as in `dontAsk` mode or a background agent. Claude Code answers with its own sentence, `Permission to use <tool> has been denied`, and flightdeck matches that sentence only when `<tool>` is the call's own tool, so a tool's error text that names another tool is not a refusal.
- A hook denied the call after it was asked. That row is blocked: approving would only meet the hook again.

A call that ran and failed is not refused: its row is cleared, never in this list. If a later Claude Code words its refusal differently, such a call reads as cleared too, never as approvable.

The row a press would act on gets a second, full-width line showing what an approval would match: the tool, a 4-character mark of the exact call, so two calls read apart even past the cut, and the masked head of the command, path, search, URL or input. It has an **approve** button, which takes two presses on the same row. The first press arms the row and its button reads **confirm**; the second approves it. `a` presses the armed row, or the newest approvable row drawn when none is armed, and a refusal that arrives after you armed a row neither moves the key nor takes the row off screen. A press on a row you did not arm only arms that row. Approving allows **that exact call** for the rest of this session: the same shell command character for character with every other field the same (only its description, timeout and background flag may differ, so the same command with the sandbox turned off is asked again), the same tool on the same file path, the same search path and pattern, the same URL, or for any other tool the same input, its description included. Approving `npm publish` does not allow `npm publish --force`, and `a && b` approved allows only `a && b`. Flightdeck's `tool.check` then answers `allow` when core would ask about that call with nothing configured behind the ask. The row reads `approved · not used yet` until that happens, then `approved · used <n>×`. If it stays at `not used yet` after the call ran again, something above flightdeck answered first.

An approved row has a **retry** button. Retry tells the loop that was refused to try again, with one fixed message that names the call by its masked subject line, quoted as data, so the retries of two different calls read apart: the main conversation gets a prompt that runs when the session is idle, and a subagent gets a message (a finished subagent resumes, as when you message it). Each approval retries once: forget it and approve the call again, and **retry** is back. An approved call keeps its row and its retry until you forget the approval, however many checks follow. A retry sends nothing once the approval is forgotten. A retry that is not delivered, because the prompt queue refused it or the subagent is gone, logs `retry not delivered, press again` and the row offers retry again. Approve and retry are two presses on purpose: a retry costs a turn.

`x` forgets every approval. Approvals are also forgotten by `/flightdeck reset`, when the session ends for any reason, clears or resumes, and when flightdeck reloads. A row from before that reads `expired` and has nothing to press.

## What it can reach

Flightdeck watches, with two exceptions: a call you approved in the [denied calls](#denied-calls), which you start, and the todo list, which the model keeps through Flightdeck's own `todo` tool. Its other hooks hand on what the next handler returns, so it does not deny or rewrite a tool call, a prompt or a subagent; a test pins this for `tool.call`, `turn.start`, `turn.complete` and `agent.spawn`.

Its `tool.check` hook answers `allow` in place of core's verdict only when all of these hold, and the claims tests pin each one. It looks at your approval, the approval switch and plan mode again right before it answers, so forgetting approvals, switching them off, a reset or plan mode also reaches a check already running; that call is asked as usual, with no use counted and no approval logged. Plan mode counts from the moment Claude Code reports it, even before the pane shows it. Only an approval you gave before the check began counts for it, so approving the same call again after `forget all` or a reset allows the next check, not one already running. `forget all`, a reset and `intervention off` also end an approval you pressed just before and that is still being saved, and none of them takes one you give after it off GATE:

- You pressed approve on a refusal of that exact call in this session, and flightdeck has not reloaded since.
- Core's verdict is `ask` with no settings rule, hook, setting, plugin or organization ceiling behind it, and the ask was not one Claude Code itself approved. A deny of any origin never changes, and neither does any other verdict.
- The tool is not `AskUserQuestion`, `ExitPlanMode`, `Agent`, `Task` or `SendMessage`.
- The session is not in plan mode, as far as flightdeck knows. In plan mode Claude Code itself ignores a hook's `allow` for any call that is not read-only. Flightdeck also holds back when it knows the mode is plan. It reads the mode from Claude Code's own state (`engine` `mode`) when it loads and on each change. Only while that has named no mode does it go by Claude's `EnterPlanMode` and `ExitPlanMode` calls, or by the mode a subagent started with. A mode that arrives late never replaces a newer one.

Claude Code still asks you for tools that need you, and still blocks writes in plan mode, whatever a hook answers. Retry sends one prompt (`$.prompt.submit`) or message (`$.session.send`), a fixed sentence around the call's masked subject line, and only when you press it. A worker's number asks Claude Code to show an agent's transcript in the main view (`$.ui.view`); that changes what you see, not what any agent does. A press on the session id copies it with `$.ui.copy`.

| It sees | Through |
| --- | --- |
| each tool call's name and input, and whether it failed | `tool.call` |
| each permission verdict | `tool.check` |
| subagent spawns, their model requests and token usage, and their final answers | `agent.spawn`, `turn.step`, `turn.complete` |
| your prompts | `turn.start` |
| where each prompt came from: the engine's origin kind, and the text, which flightdeck hashes and does not keep | `prompt.submit` |
| which agents exist and whether each is running, to route a retry | `$.agent.list()` |
| context, cost and rate-limit readings, and compactions | `session.measure`, `$.session.usage()`, `session.compact` |
| the permission mode and the MCP server list, each name with its state | `state.set` on `engine` `mode` and `servers`, and `$.state.get` at load |
| the Claude Code version | `$.session.version()`, once per session start |
| the todo tool's input, and the requests for its description | `tool.call`, `tool.describe` |

Passive Flightdeck makes no network requests, runs no processes, reads and writes no files, stores nothing across sessions, and calls no model. It gives the model one text: the todo list, masked and quoted as data, inside the `todo` tool's description. Each change to the list asks Claude Code for the description again and breaks the prompt cache once, so the next request holds the list as it stands. Opt-in managed activity starts the Pi child described above, which can contact its configured model provider. `claude plugin validate .` prints what the plugin hooks and calls.

## What it keeps

Seeing is not keeping. Each row below is a claim a test in [`tests/`](tests) checks.

| Session text | Kept as | Test |
| --- | --- | --- |
| A prompt you type, or send through the SDK | its length alone: `you · new turn · <n> chars`, whatever it opens with. The text is not read | `a typed prompt that opens with a tag, or holds from="…", is still its length alone`, `a typed prompt shaped as a live subagent's hand-back is still its length alone` |
| A turn the engine started: a delivered message or a scheduled task | `engine` and a fixed label by the `prompt.submit` origin: `message delivered` for a task notification, a peer or coordinator message, a relayed or channel message, or an observer report, and `scheduled task` for a scheduled trigger or `/loop`. An origin this list does not name (your own Enter, Remote Control, the SDK, a plugin, an unclassified turn) logs as typed, and its text is not read. The origin is the one `prompt.submit` carried with the turn's own text. Flightdeck holds a hash of that text, never the text, and a text once submitted with a typed origin reads as typed for as long as flightdeck stays loaded, through `/clear` and `/resume`, so an engine delivery into a running turn or a later one with the same text never labels a typed prompt | `a turn the engine started is logged as a fixed label for its source, never its text`, `a source named after an object property is a typed prompt`, `a prompt typed while a turn runs stays typed when the engine delivers a message into that turn`, `a prompt submitted from two sources with the same text is typed`, `a prompt once typed stays typed after 32 other submits and an engine delivery of the same text`, `once 4096 typed texts fill its memory, every later turn reads as typed` |
| A subagent's answer | nothing; its row keeps the status and the duration | `a finished card keeps its status and duration, never its answer` |
| An agent's description | masked, at most 80 characters | `an agent description is masked and cut to 80 characters, its name to 40` |
| An agent's name, or its type when it has no name | masked, at most 40 characters | `the names flightdeck keeps are masked and cut to 40 characters` (three tests), `every stored text field stays inside its cap` |
| The id of the subagent that started a subagent | as it is, when it is only ASCII letters, digits, `_` and `-` and at most 64 characters; else nothing, and the child is drawn with no parent | `V11, V17: a parent id is kept only as a plain id of at most 64 characters, and the audit lists its length` |
| A tool call's input | the tool name and one part of the input, masked, at most 64 characters. For a command, the word it opens with: after any leading spaces, tabs or line breaks, a word of ASCII letters, digits, `_`, `.`, `/` and `-` that does not start with `-` (so `héllo x` shows the tool name alone), followed by a space, a tab, a carriage return, a line feed or the end. The word is masked, then its last path segment taken and masked again when that changed it, so `/usr/local/bin/psql postgres://bob:hunter2@db/x` reads `Bash → psql`. Only the opening is checked, so `echo ok; pwd` reads `Bash → echo`. A command that opens any other way shows the tool name alone. That includes an assignment, so `PGPASSWORD=hunter2 psql -h db` and `H=Authorization:Bearer dummytok123456 curl x` read `Bash` and `$env:PGPASSWORD='hunter2'; psql` reads `PowerShell`, and a quote, `$`, `\`, a bracket or any other character at the start. For a file path, its last two segments, the path masked whole first when it holds `://`, a `=`, `:`, quote, space or `--` (a drive letter aside): `/repo/postgres://u:pw@h/db` reads `Grep → u:[masked]@h/db`. For a URL, its parsed host as the URL spells it, when the URL holds no tab or line break, the user name and password hold no percent-encoded character and the host has the DNS or IP shape; otherwise the tool name alone. A tool whose name reads as a key that the part would be the value of, once the line `name → part` is masked again, shows its name alone, so `mcp__vault__setPassword` with the command `hunter2xyz` reads `mcp__vault__setPassword`. Patterns, queries, descriptions and a URL's user, password, query and fragment are never shown | `a Bash or PowerShell detail shows the plain word a command opens with`, `…shows the tool name alone for a command that does not open with a plain word`, `a command that opens with an assignment, or with …, shows the tool name alone`, `a file tool detail…`, `a URL tool detail keeps the host alone`, `a tool named after a key shows its name alone, not the value passed as its command`, `a denied PowerShell call that sets a variable never keeps the value` |
| A call you can approve, and one you approved | in module memory alone, as the exact call it matches on, until the session ends or flightdeck reloads. State keeps only the refusal's masked tool detail, who refused it, the loop it ran in, and for an approval its time and use count. While the refusal can be approved or retried, the denied list draws its subject line from module memory: the tool, a 4-character mark of the exact call, and the masked head of the command, path, search, URL or input, at most 120 characters. When the tool's name reads as a key the head would be the value of, as with `mcp__vault__setPassword`, the subject line stops after the mark. A retry sends that line to the loop that was refused. The command, path or input is never stored | `a denied command approved and retried does not reach state, and the retry text holds only its masked subject line`, `after session.start no grant is left, in state or in memory`, `after session.end (…) no grant is left, in state or in memory` (five tests) |
| A deny's settings rule or hook name | masked, at most 40 characters | `every stored text field stays inside its cap` |
| Claude Code's reason for not showing an agent | masked, at most 64 characters | `every stored text field stays inside its cap`, `a card Claude Code cannot show opens its summary with the reason, masked; a second press closes it` |
| A retry's text | a fixed sentence holding only the call's masked subject line, quoted, at most 120 characters before quoting | `V28 (B44): the text quotes the masked subject line as data and holds nothing else from the session`, `a denied command approved and retried does not reach state, and the retry text holds only its masked subject line` |
| A todo's text, from the model's `todo` tool or `/flightdeck todo` | masked, at most 200 characters; at most 50 todos. The model reads it back quoted as data. Beside the list one number is kept, the highest todo id given out, so a removed todo's id is never used again until a reset | `todo text is masked and capped, and the masks are counted`, `the list holds at most the cap`, `V15: only a reset starts the ids over`, `V15: the todo tool description holds no canary secret and no ESC or bidi character` |
| A skill's name, from the Skill tool's input; an MCP server's name, from a tool name `mcp__server__tool` or the engine's server list | masked, at most 40 characters (a server's scope 16), with counts. No arguments, prompts or results | `a session counts each skill and each MCP server that ran, by name only`, `the server list is masked and capped, an unknown state is left out, and none served reads as null` |
| The Claude Code version | masked, at most 40 characters | `a session keeps the masked engine version, a capped speed history and cache counts; reset clears all but the version` |
| Each text above | with ESC, other control characters, bidi overrides and zero-width characters removed, and whitespace folded to one line | `controls, ESC, bidi overrides and zero-width characters are stripped`, `a newline cannot start a second line` |

The canary tests in [`tests/canary.test.tsx`](tests/canary.test.tsx) feed secrets and session words through each place the port's audit found flightdeck reading text: typed prompts, an agent's description, name and type, a shell command, a file path, a URL, a fetch prompt, a search pattern, a tool name, a subagent's answer, a deny's rule, Claude Code's reason for not showing an agent, a skill name, an MCP server's name and scope, the Claude Code version, todo texts from the model, and denied commands that are approved and retried, one of them left unanswered as a No is and settled by its loop's end. The retry texts and the `todo` tool's description are read too. They read each stored string and each drawn string in the four `layout` settings, docked and inline, on the terminal and desktop surfaces. None of the canary's secrets, prompt or answer words, ESC or bidi characters shows up, and each field the canary lists stays inside its cap. The one exception is the subject line, in the denied list and in the retry texts, which shows the masked command on purpose: the canary checks that it is there, holds no secret, and stays inside 120 characters, and that the command's words show up nowhere else.

`scrub()` replaces each secret with `[masked]` and keeps the key name. Compatibility characters read as the plain characters they show, so a fullwidth `＝` is `=`. Each rule below names the forms the tests pin. Other spellings can slip through, and the ones found so far are listed under **What it does not catch**. In the tested forms a secret is one mask and counts once; the exceptions are the two-mask cases listed with the over-masks. A `[masked]` the text already holds as a whole value, such as `password=[masked]`, stays and is not counted, and scrubbing a scrubbed text changes nothing. [`tests/hygiene.test.ts`](tests/hygiene.test.ts) and [`tests/claims.test.ts`](tests/claims.test.ts) hold the cases. The rules cover:

- every character upstream `redact()` hides. Its pattern table, from [scasella/claude-flightdeck](https://github.com/scasella/claude-flightdeck) at `f31daca`, runs inside `scrub()` in its own order, on the text as received and again on the cleaned line, so a compatibility reading or a removed invisible character does not move a secret out of its reach in the 20,000 random mixes the suite checks. Its URL pattern is rewritten to run in linear time with the same matches. Some things it hides stay visible and are not counted: a final `…`, which reads as a cut mark, an input `•` or `[masked]` it would hide in some places, such as a URL password in `https://u:•@h`, and in a tool detail the host after a credential it hides along with the host, so `https://--secret:@api.x.com/v1` reads `WebFetch → api.x.com`. After a key name or flag, an input `•` is masked and counted like any value, as in `password=•`, `--token=•` and `API_KEY=•`.
- a value after `password`, `passwd`, `pwd`, `passphrase`, `token` or `secret` and `=` or `:`, such as `password = hunter2` and `token: abc`. After `=` or `:` a value is the text up to the next space, symbols included. A run with no letter or digit, or the word `is`, carries on to the next run, so `password: => hunter2` masks `=> hunter2`. Markdown marks, closing quotes and brackets, or a closing HTML tag between the key and the separator are skipped, and so is a closing tag right after the separator, so `**Password**: hunter2`, `<b>password</b>: hunter2xyz` and `<b>Password:</b> hunter2xyz` are caught.
- a value after a key name such as `api_key`, `access_token` or `client_secret` and a separator, after the `--token`, `--password`, `--api-key` and `--secret` flags, and after `Authorization:` or `Authorization=`. With `Authorization: token`, the word `token` and the value are one mask.
- a value after `=` or `:` and a name whose last `_` or `-` part is `PASS` or `PAT` in upper, lower or mixed case, such as `DB_PASS: hunter2`, `"DB_PASS": "hunter2"`, `db_pass=hunter2`, `Db_Pass=hunter2` and `GH_PAT: abc123`, unless the value starts `-----BEGIN` or `-----END`
- a value after another separator (`->`, `-`, `–`, `→`), after `is`, `was` or `to`, after `for` and at most three words and then one of those, or, for `password`, `passwd` and `passphrase` only, after a space, such as `password -> hunter2`, `my password is hunter2`, `set the DB password to hunter2`, `password for admin is hunter2` and `passwd abc123def456`, when the value holds a letter or digit and also a digit, a symbol or 20 characters. The same holds for a value after `api key`, `access key`, `secret key` or `private key` and `:`, `=`, `->` or `is`, such as `API key is abc123def456` and `secret key -> abc123def456`, and after a bare `pass` and `=` or `:`. The signs `.`, `,`, `;`, `:`, `!`, `?`, `'`, `"`, `(`, `)`, `[` and `]` count as a symbol only between two letters, as in `Sun!shine`, and a final `!` after a letter counts too, as in `Sunshine!`. So `add password validation`, `password -> strength meter` and `Should we enforce password rotation?` stay as written.
- quoted values, short or long, closed or not: straight, doubled and tripled quotes and backticks, escaped quotes such as `\"`, and `“”`, `‘’`, `„“`, `‚‘`, `«»`, `‹›`, `「」` and `『』`. The text inside is masked and the quotes stay unless `redact()` hides them too, so JSON `"password":"hunter2"` reads `"password":"[masked]"` and `password="hunter2"` reads `password=[masked]`.
- AWS secret keys and `AKIA` key ids
- JWTs, and PEM and PGP private key blocks, encrypted ones included
- GitHub, Slack and `sk-`/`pk-`/`rk-` style tokens
- bearer tokens: 8 or more ASCII letters, digits, `.`, `_`, `~`, `+`, `/` or `-` after `Bearer`, such as `Bearer abcdefgh`, or a shorter value with a digit or a symbol, such as `Bearer abc1` and `Bearer ab!`
- passwords in URLs, an empty user name included, such as `redis://:p4ssw0rd@cache:6379`, up to the last `@` before the path, so `https://app:p@ssw0rd9@db` is caught and `https://u:p@host/path@x` keeps its host and path, and secret query values (`key`, `sig`, `signature`, `token`, `X-Amz-Signature`, `code`, session ids)
- Slack and Discord webhook URLs in upper, lower or mixed case, with `www.` or a trailing dot on the host
- the password in `curl -u user:pass` and `--user`, bare or quoted, with the pair quoted or the user quoted before the colon, such as `curl -u admin:"s3cr3t"`, `curl -u 'admin:pass'` and `curl -u "admin":"hunter2"` (not a numeric `-u 1000:1000`)
- the password after `-p` in a `sshpass` or `login` command, such as `docker login -u admin -p Pa55w0rd!`, and glued to `-p` in a `mysql` or `mariadb` command, such as `mysql -u root -phunter2`
- environment variables whose names end in `KEY`, `TOKEN`, `SECRET` or `PASSWORD`, or hold one of those or `PAT` or `PASS` as an `_`-separated part, so `KEYBOARD=us` stays as written

A blank filler such as `ㅤ` (U+3164) is read both as a space and as nothing, and the rules above run on both readings, so `passwordㅤhunter2` and `passㅤword=s3cret` are both caught. A zero-width joiner reads like any other format character, both as nothing and as a space, so `password` U+200D `hunter2xyz9` is caught; between two pictographs it joins an emoji and reads as nothing.

Each field is cut to its cap at the longest start that does not end inside a mask or show part of a secret, so on the inputs the suite cuts at each cap a longer cap shows no less. A final `…` reads as a cut mark and stays outside any mask.

**What it does not catch.** Masking works by pattern. A secret it misses stays in the fields that keep text: an agent's description, name and type, a todo, a skill or server name, and a tool detail. It also shows in the denied list's subject line while that refusal can be approved, so `echo the creds are hunter2` refused there reads in full. The tests pin these misses:

- a secret with no key name or known shape, such as `the creds are hunter2`
- a value after `>` or `>>`, which reads as a shell redirect, such as `password >> hunter2`
- a letters-only password whose only sign is a final `.`, `,`, `;`, `:` or `?`, such as `password -> Hunter?` and `my password is Sunshine.`, since prose reads the same
- a short letters-only password after a space or `is`, such as `my password is sunshine` and `The **password** is x`, since prose reads the same. A value with a digit or a symbol is masked, as in `The **password** is hunter2`.
- a `for` clause of more than six words before `is`, such as `the password for the very old shared staging admin account is hunter2`
- a key name spelled with look-alike letters from another script, such as a Cyrillic `р` in `password`
- an input `•` or `[masked]` in some places where `redact()` would hide a value, which stays as the same glyph, so `https://u:•@h then password=x` reads `https://u:•@h then password=[masked]`
- a value after a symbol that reads as letters, such as `password: ⒜ hunter2`: compatibility reading turns `⒜` into `(a)`, which is masked as the value. The same reading catches key names spelled in such letters, such as `ⓟⓐⓢⓢⓦⓞⓡⓓ=hunter2`.
- a URL password with a space, such as `https://app:correct horse9@db`. Upstream `redact()` leaves it visible too.
- a bold label that is not a key word, such as `**Credentials**: admin:hunter2xyz`, which stays as written. Upstream `redact()` does not mask it either.
- the words after a doubled quote in a value, so `passphrase='correct'' horse9'` shows ` horse9'`
- a passphrase of plain words in a table column that describes a field, such as `| password | letmein please now |` under `| k | description |`, since a column named `description`, `notes`, `purpose` or the like holds prose about the key. A word in it that looks secret masks the cell, as in `| password | use hunter2! here |`.
- a key split by a quote inside a path segment, such as `/a/"pass"word=hunter2`, since a path's quotes stay as written

Some text is masked that holds no secret. `scrub()` masks what upstream `redact()` hides, with the exceptions above, so a word after `token:`, `secret:`, `Authorization:`, `Bearer` or a secret flag is masked, as in `Add --token flag`, `Add Bearer authentication`, `Return 401 when Authorization: header is missing`, `Document the token: field` and `secret: none here`. The same parity masks a separator typed after `=` or `:` together with its value (`password == hunter2` reads `password =[masked]`), a key word that follows `password:` along with its own value (`password: secret: hunter2` shows two masks and counts 2), the word `Basic` behind a blank filler or zero-width character after `Authorization =` (`Authorization =` U+2800 `Basic abc` reads `Authorization =[masked] [masked]` and counts 2), the rest of a query after `token=` (`?token=abc&state=xyz` reads `?token=[masked]`), the port and path before a later `@` in a URL (`https://example.com:8443/package/@scope/pkg` reads `https://example.com:[masked]@scope/pkg`), and an `-----END` armor glued to a token-shaped run. An empty quoted value carries on to the next word, so `password: "" (none)` masks `(none)`. A query key typed as prose masks the next word, so `Deprecate the ?api_key= query param` masks `query`, and `docs;key=value` masks `value`. A final `!` after a word reads as a password sign, so `Rotate the password now!` masks `now!`. The rules that close the gaps of issues #19 and #20 mask on the safe side too: a word with a digit or a symbol after `token`, `secret`, `pwd`, `api key` or a table cell named after a key, so `pwd /tmp` masks `/tmp` and `token limit_exceeded` masks `limit_exceeded`, though right after `token`, `secret` or `pwd`, with only a space, a glued dash run or a table bar between, a value needs a digit and is not a plain number, size or version, so `token 4096`, `token 128k`, `secret v2`, `per token 0.5`, `check the token max_tokens setting`, `token--refresh_interval` and `| token | 4096 |` read as written while `the OTP token is 482913` and `secret: 482913` are masked; a path after a key stays, so `pwd /Users/me/project` reads as written, and a table cell named `pass` is not read as a key; a table cell named after a key runs to the next `|`, and is masked whole when it holds more than one word, unless it sits in the header row right above its own table's delimiter row (`|---|`), or in a column named `description`, `notes`, `purpose` or the like, where only a word that looks secret masks it, so `| password | correct horse battery |` is caught, `| API key | Where to find it |` above `|---|---|` and `| password | The user login password |` under `| field | description |` read as written, and a lone `| API key | Where to find it |` or `| token | per request |` is masked; a value after two or more dashes after a key, so `password--x9` masks `x9`; every word after a `-----BEGIN` header that no `-----END` header follows; a value in brackets or `$( )` after a key and `=` or `:`, whole, so `password: (see vault)` masks `(see vault)`, while after a bare key the brackets are masked only when a word inside looks secret, and an unclosed `(` is plain text; and the credential after an `Authorization: ApiKey`, `Digest`, `Negotiate` or `NTLM` scheme word, which shows two masks, since upstream `redact()` hides the scheme word. Other over-masks are `?code=python`, `PASSWORD_MIN_LENGTH=12`, `docker run -u $(id -u):$(id -g)`, a variable whose name only ends in `KEY` such as `MONKEY=banana`, and a name that starts like a token such as `sk-learn-pipeline` or `pk_live_handler_name`. `/flightdeck audit` shows how much text flightdeck holds.

State lives in `$.state` for the session. `/flightdeck reset`, `/clear` and a resume empty the text fields under `log`, `agents`, `external`, `gate`, `view`, `use`, `todos` and `main` (all but the Claude Code version) and set the masked count to 0; `/flightdeck audit` then lists only the Claude Code version and the MCP server names and scopes, which describe the host, not the session. A tool call, retry, press or todo change that began before the reset and ends after it writes no text, count or todo: an edit that finishes late adds no log line, and a late todo add is refused. [`tests/late.test.tsx`](tests/late.test.tsx) holds each of these across a reset. A session start, and a swap to another session, resets state unless its `meta` names this schema version: upstream flightdeck stored no `meta` at all, an older port stored a lower version, and a reload after an install can meet either, so a missing, malformed, older or newer `meta` empties the state, the model, mode, cost and rate limits included, because none of it went through `scrub()`. The one exception is schema 7, the version before 0.14.0: a start on it drops the advisor's consults, roster and log lines and keeps the rest, which went through `scrub()` already.

State is not trusted on the way back either, since another tool or an older build may have written it: each text field `/flightdeck audit` lists is masked and cut again each time flightdeck reads it, before the pane or the model gets it, and an external run whose stored id is not one flightdeck would keep is left out. These masks are not added to the masked count. To keep drawing fast, texts that `scrub()` leaves unchanged are remembered in module memory, at most 2048 of them, until a reset, `/clear`, a resume or a reload; a text it masked or cut is never remembered. [`tests/stored.test.tsx`](tests/stored.test.tsx) writes secrets straight into each of these state keys and reads the pane, the audit and the `todo` tool's description.

Nor is its shape: each read, and each change made to what is stored, builds the value field by field, so nothing stored can stop the pane drawing or the schema 7 migration finishing. A list entry that is not an object, or lacks the id or text it is known by, is left out, and a field of the wrong type reads as its default. A figure is never made up: a rate limit with no percent, or a finished turn with a number missing, is not shown. Stored gate controls that cannot be read leave approval and retry off. [`tests/malformed.test.tsx`](tests/malformed.test.tsx) puts values of every type under each state key, whole and field by field, and draws the pane.

The status row's `<n> masked` count (shown only when nonzero) and `/flightdeck audit` show the masked count. It adds up the masks `scrub()` finds each time flightdeck reads text for a field it keeps, before the field's cap cuts it, so a mask the cap cuts away still counts. A log row or title built from a field already masked adds nothing: an agent description `token=abc123 go` counts 1 across the worker row and its log row, and a denied check on `postgres://app:pw1234@db` counts 1 across the gate detail and the denial row. A command read twice counts twice: inside a subagent, its permission check and its tool call each read it, so the gate detail and the worker's tool note count 2. A plain ask flightdeck could approve is read once more for the denied list's subject line, so its masks count again there. A secret in a part the detail never reads, such as an assignment's value, is not counted, so `PGPASSWORD="correct horse battery staple" psql -h db` counts 0. In the main loop, successful edits (`Edit`, `Write`, `NotebookEdit`) and failed calls log scrubbed tool details and count any masks found, while ordinary successful non-edit calls keep nothing and count 0, apart from a Skill call's skill name and an MCP call's server name, which USE counts (permission checks still retain their own details independently). The count is not the number of masks the pane shows.

## What is inferred, not measured

- **Permission mode is the last one flightdeck saw.** It comes from Claude Code's own state (`engine` `mode`): read when flightdeck loads, since no event fires at startup, and on each change. While that has named no mode, it comes from Claude's own `EnterPlanMode` and `ExitPlanMode` calls in the main loop and from the mode a subagent started with. The model row shows it as `last: <mode>`.
- **Per-agent context is the latest request's whole input** (uncached + cache read + cache write). It is labelled `ctx`, not cost: the API has no per-agent cost.
- **Other loops** can't tell a workflow agent from a compaction fork; both are model loops no worker row claims.
- **A background agent's first step** can arrive before its row exists, so its usage may show one step late.
- **Request speed.** SPEED's `tok/s` is timed at Flightdeck's own `turn.step` hook, so it includes everything beneath it: other plugins' hooks, the engine, the network and any retry. `tok/s` divides the reported `output_tokens` (thinking included) by the time of the whole request, from the send to the stop. The wait for the first piece counts, so it reads lower than the model's generation speed, most of all on a short answer. It is not timed from the first piece because a response can arrive in one burst at its end, which would read as thousands of tokens per second. Measured, not inferred, but not the API's own figures.

## Configure

In `/config`, or under `pluginConfigs["flightdeck"].options` in `settings.json`:

| Option | Default | Meaning |
| --- | --- | --- |
| `gateLabel` | `GATE` | GATE's name in the pane |
| `panels` | `todo,gate,agents,use,log` | the sections below the stats, in this order (`agents` is WORKERS). Leave one out to hide it. Retired names such as `main`, `architect`, `loops` and `receipt` are ignored |
| `layout` | `auto` | `auto`, `open`, `tabs` or `strip`, as [Sizes](#sizes) says. A stored value outside these four, such as the retired `compact`, `wide` or `mini`, reads as `auto`: Claude Code resets it before Flightdeck loads |
| `palette` | `theme` | `pastel` uses fixed colours tuned for dark terminals |
| `openOnStart` | `true` | ask to open the pane when a session starts |
| `statusLine` | `true` | context, running agents and denials in the status line, as counts only |
| `todoEdits` | `false` | let you add and tick todos (the **add** and tick Buttons and `/flightdeck todo <text>`). Off, the model keeps the list and you read it |

Retired options are ignored without an error: the advisor's `architectPattern`, `architectLabel`, `moments` and `matchDescriptions`, and `maxCards` and `motion`, which drew nothing after the card and connector layouts went.

## Troubleshooting

**The pane doesn't appear.**
- Check `claude --version`; Flightdeck 0.14.1 is tested on 2.1.357. Then run `/reload-plugins` and `/flightdeck`.
- Below 144 columns, Claude Code won't seat a pane nobody asked for; `/flightdeck` opens it at any width.
- Look in the transcript for a dim line starting `flightdeck:`. It names the hook that failed or the reason the pane was refused. Please [open an issue](https://github.com/noomz/noomz-claude-skills/issues) with it.

**On a machine with managed settings, or in a Team or Enterprise organization.** Claude Code seats the built-in `cc-plugin-sec-default` plugin first there, and it keeps some events away from plugins you install. On Claude Code 2.1.353 a `--debug-file` log names each one in a line such as `prompt.section bypassed by cc-plugin-sec-default (tier user)`: the `classic.*` events, `skill.prompt`, `prompt.compose`, `prompt.section`, `prompt.context`, `prompt.attachment` and `session.append`. Flightdeck hooks none of these. It counts skills from the Skill tool's calls, so a skill you type as `/name` and a subagent's preloaded skills are not counted. It gives the model the todo list through the `todo` tool's description, and reads the permission mode from Claude Code's state. Its `session.compact` hook may be skipped there too: older Claude Code builds kept `session.compact` away, and 2.1.353 has not been checked through a compaction. If it is skipped, the compaction count and the `context compacted` log line stay empty. An administrator who lists flightdeck as a managed plugin seats it outside the plugins people install. `claude --debug` logs whether `cc-plugin-sec-default` is seated in a line starting `cc-plugin-sec-default@builtin`.

**Code Mode says it isn't available.** With `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` (Claude Code 2.1.323), Claude Code refuses Code Mode while a mod that hooks tool calls or agents is enabled. Flightdeck hooks `tool.check`, `tool.call` and `agent.spawn`. Claude Code decides this by reading the hooks module's source at startup, so turning the gate or a panel off does not help. To use Code Mode, run `claude plugin disable flightdeck@noomz-claude-skills` (or use `/plugin`) and restart Claude Code. Enable it again to get the pane back. See [#45](https://github.com/noomz/noomz-claude-skills/issues/45).

**Colours look wrong.** Set `palette` to `pastel` in `/config`.

## How it works

| File | Holds |
| --- | --- |
| [`hooks/register.tsx`](hooks/register.tsx) | the event hooks, state access, `loadDeck` (one snapshot of what a draw needs) and `sections` (one draw function per section) |
| [`hooks/core.ts`](hooks/core.ts) | the reducers, formatters, config and state normalizers as pure functions, so behaviour is testable directly |
| [`hooks/layout.ts`](hooks/layout.ts) | `pickSize`: the seat to `hidden`, `strip`, `narrow`, `short` or `tall` |
| [`hooks/stats.ts`](hooks/stats.ts) | the top block and the stats as fixed rows per size |
| [`hooks/sections.ts`](hooks/sections.ts) | TODO, GATE, WORKERS (the tree and its lanes), USE, LOG, and the tab rule |
| [`hooks/strip.ts`](hooks/strip.ts) | the five-row strip |
| [`hooks/todos.ts`](hooks/todos.ts) | the `todo` tool's schema, input checks, list changes and description |
| [`hooks/external.ts`](hooks/external.ts), [`hooks/managed.ts`](hooks/managed.ts) | external launch detection, and the managed pi-bolt sessions |
| [`hooks/grants.ts`](hooks/grants.ts) | every rule that decides when flightdeck may answer `allow`, the denied list's reducers and the retry route, as pure functions; and the memory that holds approved calls, never in state |
| [`hooks/hygiene.ts`](hooks/hygiene.ts) | `scrub()`, the one gate session text passes through; a byte-identical copy of the pinboard mod's |
| [`hooks/elapsed.tsx`](hooks/elapsed.tsx) | surface module: live clocks that redraw only themselves, on the surface's own frame clock |
| [`types/index.d.ts`](types/index.d.ts) | the state contract; every field that holds session text is typed `SafeText` |
| [`tests/`](tests) | the canary, `scrub()`'s cases, pure behaviour, and drawings mounted in the test harness on the terminal and desktop surfaces at every size. A mounted desktop surface is not a live desktop, VS Code, or mobile session |

New to mods? Start with [Claude Code mods](https://claude.com/blog/claude-code-mods) and [Getting started with Claude Code mods](https://claude.dev/blog/getting-started-with-claude-code-mods/).

## Develop

From the repository root:

```sh
claude --plugin-dir mods/flightdeck    # load it; edits hot-reload
claude plugin validate mods/flightdeck
claude plugin test mods/flightdeck
bun mods/flightdeck/tests/hygiene.bench.ts --upstream <path to a claude-flightdeck checkout>
```

Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credit

Flightdeck is by [Stephen Casella](https://github.com/scasella), at [scasella/claude-flightdeck](https://github.com/scasella/claude-flightdeck). This port adds the hygiene gate, the derived fields and the audit command.

## License

[MIT](LICENSE)
