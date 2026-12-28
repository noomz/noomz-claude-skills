# Changelog

## 0.14.3

- Stop SPEED reading thousands of tokens per second. The rate was timed from the first piece of response, and some responses arrive in one burst at their end: 194 tokens in 19 ms read as 10,211 tok/s, and lifted the average and peak with it. It is now timed over the whole request, from the send to the stop, so it includes the wait for the first piece and reads lower than before. Rates kept from before the update leave the history after 30 new ones, or at once with `/flightdeck reset`, which also clears the workers, log and todos.

## 0.14.2

- Stop the pane flipping to GATE and back on every tool call in auto mode. Each call the classifier checked counted as `1 pending`, so GATE took the tab, its count and the attention row until the call had run. A call the classifier is checking no longer counts as pending or opens GATE. An ask from a settings rule, a hook or a plugin, a question to you and a plan to approve still do, and so does a refusal you can approve.
- Keep a running worker's clock steady when the pane redraws. A redraw between two ticks could step it back a second or skip one.

## 0.14.1

- End an approval that is still being saved when you press `forget all`. It landed after the clear: the log read `approvals forgotten`, then `approved for this session`, and the call was allowed. The press now counts from the moment you make it, so the call is asked again and the log does not say it was approved.
- Keep an approval you give while `forget all`, `/flightdeck reset` or `/flightdeck intervention off` is still being saved. The late write took it off GATE while it still allowed the call, with no `forget all` left to end it. A clear now drops only the approvals that no longer act, and a reset keeps the refusals made since you pressed it.

## 0.14.0

The pane is redrawn: one design in four sizes, steady rows, and the advisor removed.

- Draw the pane in four sizes picked by the seat: `tall` (every section open), `short` (one section under tabs `t g w u l`), `narrow` (under 52 columns, one-row stats on one bar column) and a five-row `strip` (inline, or under 16 rows). The `layout` option and `/flightdeck layout` take `auto`, `open`, `tabs` or `strip`; a forced size the pane cannot hold steps down. A saved view layout of `compact` or `wide` becomes `auto` and `mini` becomes `strip`; a stored `layout` option outside the four reads as `auto`, since Claude Code resets it before load. The old layouts, borders, drawers, footer chips and the desktop SVG lanes are gone.
- Keep every row of the top block and the stats in place: a status row, the session id as a Button that copies it, the model row with the Claude Code version, and an attention row reserved under it, so an ask that comes and goes moves nothing. A value nobody reported draws a dash.
- Add the stats CONTEXT, SPEED (last rate, bar history, average, peak), CACHE (hit percent, read and new tokens), QUOTA (5h and 7d in two fixed slots with reset times and cost) and TURN (the running and the last turn).
- Add TODO: a todo list the model keeps through its `todo` tool, which replaces pinboard's todos. The list reaches the model in the tool's own description, quoted as data, and each change breaks the prompt cache once. You add and tick todos only with the new `todoEdits` option on (default off); `/flightdeck todo` prints the list.
- Never use a todo id again until a reset, so a late tick or `done` for a removed todo no longer closes the one added after it. After `t9999` an add is refused.
- Keep TURN and the working mark to the main loop: a subagent starting no longer clears the turn's edits and clock, or leaves the pane on working after the turn ended.
- Show the new session id, and its copy Button, after `/clear`. Claude Code raises no session start there, so the id stayed a dash.
- Mark a worker stale only from a list of agents asked for after it started, and keep a stale row when that list cannot be read.
- Open WORKERS by itself for an external run handed off to the background too, as the pane already counts it as live.
- Keep a subagent's parent id only when it is a plain id of at most 64 characters, and list its length in `/flightdeck audit`.
- Fit the last turn in its row in `narrow`: agents, cost, edits and errors drop whole when the row is tight. Show a short TURN in the strip's status row.
- Keep what Claude Code knows, and what you switched with `/flightdeck gate`, `log` and `intervention`, through `/clear`. Claude Code empties a plugin's state there, so the version, mode, servers, cost and QUOTA read as dashes and the switches went back to their defaults in the pane.
- Ask about a call whose approval was forgotten, or that plan mode overtook, while its check was still running. The check answered `allow` from what held when it began. That holds too while the pane does not show plan mode yet, and when you approve the call again meanwhile: an approval allows only checks that begin after it.
- Keep plan mode when a subagent that started in an older mode reports it late. The permission mode comes from Claude Code's own state, and an older one never replaces a newer one. A check asks Claude Code itself whether plan mode is on, so an approval does not act before the pane has heard of it, and a conversation you load brings its own mode.
- Draw WORKERS as a tree on one time axis: a child under its parent, a lane per worker from its kept start and end, one detail row, `+N more` past 8 rows, and the other-loops row last. Each worker draws its number once, and numbered, external and managed rows share one lane column.
- Add USE: skills by name and count from the Skill tool's calls, and MCP servers with their state from Claude Code's server list and their call counts. A skill typed as `/name` is not counted, since `cc-plugin-sec-default` keeps `skill.prompt` from installed plugins.
- Keep GATE drawn under tabs while a refusal waits for approval or an approved call waits for its retry. Draw approve only where the call's whole subject line is drawn.
- Show the refusals, with their approve, when GATE opens by itself under tabs. A `file`, `shell` or `other` list left open hid them. A refusal counts from your No, so a tab or list you press while the dialog is open no longer hides it. In `tall` a list left open gives way to a newer refusal too, though not to an ask alone.
- List the refusals you can approve or retry before the others, so newer denials no longer push them out, and keep `retry` and `forget all` drawn when GATE is short of rows.
- Keep an approved call's row and its retry for as long as the approval acts. After 80 later checks both were gone while the approval still allowed the call. A call approved again after `forget all` offers retry again.
- Fit GATE to low and full panes: under a tab it takes every row left (it stopped at 20), a refusal too tall for the rows left is passed over for one that fits, and the `a` key sits on a row that is drawn. A row you armed stays on screen when a newer refusal arrives. Refusals are listed by when they were refused, not asked. A forced `open` cut low keeps `retry` and `forget all`.
- Keep every tab inside the pane at any width. A forced `tabs`, or a forced `open` stepped down to it, drew the long tab labels under 52 columns and ran LOG past the edge; so did a 52-column pane with two-digit counts. The short labels now go by the width.
- Hold what you switched or cleared against whatever was still running. `gate`, `log` or `intervention` switched while a conversation loads no longer reads as before in the pane, and of two quick `intervention` commands the last one wins. A call, retry or todo change begun before a reset writes no text, count or todo after it, and two todos no longer share an id.
- Hide the strip's log line too with `/flightdeck log hide`, and show GATE or LOG as a section and a tab after `/flightdeck gate show` or `log show` when `panels` leaves it out, so `review` opens GATE.
- Name the call in the retry text by its masked subject line, quoted as data. It named only the tool and the program, so retries of `touch a` and `touch b` read the same. A retry sends nothing once its approval is forgotten.
- Detect a person's No inside a subagent and in a Code Mode script call, not only in the main loop.
- Read the permission mode from Claude Code's state, at load and on each change. Flightdeck no longer hooks `prompt.attachment`, `prompt.compose`, `skill.prompt` or `agent.offer`.
- Detect stale workers from events, not while drawing. Drawing reads state only.
- Remove the advisor, since Claude Code deprecated its advisor and turns it off: its panel, consult history, roster, log lines, status-line count, and the options `architectPattern`, `architectLabel`, `moments` and `matchDescriptions`. A start on schema 7 drops the advisor state and its log lines and keeps the rest (schema 8).
- Remove the unused `maxCards` and `motion` options. A stored value for any retired option is ignored.
- Keep new text fields bounded, masked, audited, reset and checked by the canary: todo texts, skill and server names, the Claude Code version. The speed history and cache counts are numbers only, capped and reset.
- Mask and cut each text field `/flightdeck audit` lists again when it is read, so such a field another tool or an older build wrote to state reaches neither the pane nor the model unmasked, and a control character in it no longer blanks the pane.
- Draw the pane, and finish the schema 7 migration, whatever is stored. A null row in the log or `limits: null` stopped the whole pane. A list entry that is not a row flightdeck can use is left out, a field of the wrong type reads as its default, and a figure with no default (a rate limit's percent, a finished turn's numbers) leaves its reading a dash.
- Keep forced `open` from drawing approve without its whole subject line when it cuts GATE: GATE cuts by whole refusals.

## 0.13.2

- Add horizontal padding (`paddingX={2}`) to the footer drawer bar and the one-line permission banner in bordered standard and wide docks so their left and right edges align with the inner text of bordered panels (`1` border cell + `1` padding cell). Keep narrow borderless docks flush (`paddingX={0}`).

## 0.13.1

- Wrap the `workers` and `ADVISOR` panels in rounded borders (`C.agent` / `C.amber` and `C.arch`) in standard and wide docks to match the approved Variant A layout, keeping `main`, `workers`, and `ADVISOR` borderless with hairlines in narrow dock (`16` to `23` rows).

## 0.13.0

Quiet Cockpit redesign (Wave 1): subtract chrome, quiet defaults, guarded gate collapse, unified worker rows, compact advisor, inline cache reuse, and responsive narrow-dock layout.

- Remove the top `FLIGHTDECK` banner, the colour legend, and all connector rails (`hooks/rail.tsx` deleted). Default `motion` to `"off"`, `moments` to `false`, `architectLabel` to `"ADVISOR"`, and `panels` to `"main,architect,gate,agents"` (`loops`, `receipt`, and `log` remain opt-in).
- Compact `main` to four rows: model, effort, and `last: <mode>` with working/idle status; context gauge and last-request `cached <n>%` reuse (suppressed when unavailable or neither cache read nor cache write occurred, with no low-reuse alarm); cost and rate-limit percentages with reset timers; and a merged turn/last-turn footer. Move session identity off the pane to `/flightdeck id`.
- Collapse the permission gate to a footer `[g] gate` chip (with live grant count when approvals exist) when nothing is actionable. Drive actionable state from pending asks and approvable/approved refusals rather than cumulative denials so the gate returns to quiet after approval and retry. Show a one-line permission banner (`review ▸`) when actionable, keeping all approval (`a`), retry (`r`), and forget (`x`) controls inside the expanded `[g]` gate drawer.
- Replace side-by-side worker cards and swimlanes with unified single-line rows across native subagents, external launches, and managed runs. Group headers distinguish live work from `needs review`, keep stale and `max_tokens` workers visible without duplicating them, label inline subagent calls honestly as `last: <tool>`, keep external/managed rows unnumbered with their capability labels, collapse completed workers behind `[h]`, and keep the currently viewed agent pinned even after completion.
- Render `ADVISOR` as one borderless row (no `content unavailable`, ASCII timeline, or inferred moments unless `moments: true`), adding a single `»` line when readable subagent advice exists (with `(earlier)` provenance if a newer server-side consult had no text). Toggle past consult history with `[c]`.
- Hide the session log by default while keeping bounded log collection active; toggle with `[l]` or `/flightdeck log show|hide`. Hide zero hygiene counts and show a subdued nonzero `<n> masked` count in the footer. Add a subtle `Ctrl+X Tab to focus` hint when unfocused.
- Add a borderless hairline narrow-dock layout for 16–23 terminal body rows with a measured row budget that falls back to `mini` when core rows do not fit. Remove UUID and `other loops` from `mini`, prioritize pending permissions and `[m] main view` over history, collapse empty right columns in `wide` layout, and move the desktop SVG timeline behind `[h]`.
- Clarify `README.md` on main-loop tool call retention: successful edits and failed calls log scrubbed details, while ordinary successful non-edit calls keep nothing.

## 0.12.0

- Mark subagent rows `stale` when Flightdeck still tracks them as running but Claude Code no longer lists them or reports that they ended. Click `stale ×` in a card, swimlane, or mini pane to dismiss the row without stopping the agent or deleting its transcript.

## 0.11.0

- Adapt auto layout to the terminal body size. Short docked panes use a summary. Inline summaries take at most eight rows and one quarter of the measured screen height, bounded by the available body rows. Agent rows shrink with that budget while the hygiene row stays visible.
- Draw an empty, zero-size body below 40 body columns, two body rows, or 16 measured terminal rows. Keep the pane and session state so content returns when a later render has enough room. The host still owns the frame and dock space, and does not guarantee redraws for screen-height-only changes. Remote surfaces keep their existing layout rules.

## 0.10.0

- Detect external agent launches inside chains, pipelines, redirects, and substitutions. A launch such as `codex exec "$(cat brief.md)" > out.log 2>&1; echo $?` drew no card before, because any redirect, `;`, or `$` made Flightdeck skip the whole command. It now splits the line into simple commands, skips redirects and heredoc bodies, and names the card after the first command that launches an agent.
- Recognize Grok `-p`, `--prompt-file`, and `--prompt-json`, Pi `-p`, `codex e`, a path to the binary, and leading `VAR=value` assignments. Wrappers such as `sh -c` and `env` are still not detected.

## 0.9.2

- Track plan mode from Claude's own `EnterPlanMode` and `ExitPlanMode` calls in the main loop too. On Team and Enterprise accounts `cc-plugin-sec-default` skips the `prompt.attachment` hook that read plan mode, so the main box never showed it there. A refused or failed call, or one from a subagent, changes nothing.
- Correct Troubleshooting: flightdeck does print a skipped-hook line under `cc-plugin-sec-default`, for `prompt.attachment`. List the events it keeps from installed plugins, note that the compaction count stays empty there because `session.compact` is skipped too, and name the managed-plugin route.

## 0.9.1

- Document that Claude Code 2.1.323's experimental Code Mode does not start while flightdeck is enabled, and how to disable the mod to use it (#45). No code changes.

## 0.9.0

- Add opt-in managed pi-bolt sessions. `/flightdeck managed on` enables them, and each prompt starts one new `pi-bolt --mode json --no-session` session, capped at two. The pane shows live, completed, or unavailable, and never a transcript.
- Keep the managed session ID and event type in module memory only. The prompt, answer, paths, and raw events are not retained. A partial event line longer than 8 KiB is dropped rather than held. Managed-off, reset, clear, and resume abort the children and drop the rows, and the aborted run reports unavailable.
- An open pane redraws when a managed run starts, changes phase, ends, is cancelled, or is turned off. The two-session cap is checked and reserved in one step, so concurrent prompts cannot launch a third child, and a prompt that races managed-off or reset launches nothing. A run whose first event is not a session header stops its child, so an unavailable row never hides a live process from the cap.
- A cancel is never overwritten by a later event or a clean exit: the run still ends unavailable. Running managed runs are listed before finished ones, so finished history never hides a live child.
- The mini layout shows managed runs only in its three agent rows and counts the rest in its `+N more agents` line, so it stays within eight rows.
- Leave passive external cards and native permission controls unchanged.

## 0.8.0

- Show a bounded, scrubbed session ID. During clear and resume, show unavailable until a redraw reads the replacement ID. Peer addresses and terminal-background controls remain unavailable or unverified.
- Track observed standalone Codex, Pi, Hermes, and Grok Bash launches as external cards. Shell completion does not prove agent success; uncertain results remain handed off or unknown. External cards do not use Claude transcript controls.
- Show recent denials in the inline summary. Gate visibility and Flightdeck approval and retry can be controlled independently. Disabling intervention invalidates session grants and leaves native permissions unchanged.
- Fall back to compact layout when wide is selected in a pane narrower than 110 columns.
- Keep up to 12 scrubbed architect task descriptions and advice excerpts. Server-advisor content remains unavailable. Pattern-based masking can miss secrets.
- Reset state from older schema versions. Schema version 7 includes external cards, gate controls, and advisor history.
- Recognize plugin-originated permission asks using the current Claude Code API and never override them with a Flightdeck grant.

## 0.6.0

- A card's number shows that subagent's real conversation in the main view, as the tasks list does, and the next Enter goes to that agent. Press the number again, or `m`, to return. Flightdeck stores none of the conversation. When Claude Code cannot show an agent, the card opens its summary with the reason, masked.
- The gate panel's `d` opens the denied calls: the 4 latest refusals, each labelled `rule <rule>`, `hook <hook>`, `policy`, or `refused` with who refused it: `you`, `dontAsk` or `hook`. A refusal of an ask that nothing configured can be approved for the rest of the session. The row a press would act on gets a wrapped line showing what an approval would match: the tool, a short mark of the exact call, and the masked command, path, search, URL or input, cut in the middle when long so its end still shows. It is held in module memory and never stored. Approving takes two presses on one row: the first arms it (`confirm`), the second approves. `a` presses the armed row, so a refusal that arrives meanwhile does not move it. Flightdeck's `tool.check` then answers `allow` for that exact call (a shell call with every field but its description, timeout and background flag the same, so turning the sandbox off asks again; any other tool's whole input) when core would ask about it with no rule, hook, setting, decider or organization ceiling behind the ask. It never changes a deny, holds back when it knows the mode is plan (Claude Code ignores a hook's `allow` for non-read calls there anyway), and never grants `AskUserQuestion`, `ExitPlanMode`, `Agent`, `Task` or `SendMessage`.
- A refused call is one you pressed No on, one that nobody could be asked about (`dontAsk` mode, a background agent), or one a hook denied. Flightdeck matches Claude Code's own sentences: `The user doesn't want to proceed with this tool use` for your No and `Permission to use <tool> has been denied` for `dontAsk`, where `<tool>` must be the call's own tool. A refusal a hook gave at the call is blocked, never approvable. It also settles an ask still open when its loop's turn ends, in case a refusal is worded differently; a call that ran and failed stays cleared.
- An approved refusal can be retried once (`r`, or the row's button): the main loop gets one fixed prompt, a subagent one fixed message that resumes it if it has finished. A retry that is not delivered says so in the log and can be pressed again. `x` forgets every approval; `/flightdeck reset`, the session's end, a clear, a resume and a reload forget them too.
- The approved call lives in module memory only. State and the pane keep the refusal's masked tool detail, who refused it and a use count, never the command, path or input. The canary test approves and retries a denied command that holds secrets and reads state, the pane and the retry texts.
- A permission check now reads its loop from `tool.check` itself, so the in-memory map from call to loop is gone.
- The state schema is version 4: state from 0.5.x is emptied on the first start.

## 0.5.2

- An agent the engine wakes again under its own id, such as when its background task ends after it handed back, revives its card instead of adding a second one. Two cards with one id drew two clocks under one key, and the engine refused the whole pane, which stayed blank until `/flightdeck reset` or `/clear`. The log shows the wakeup as `woken`.

## 0.5.1

- A failure to store the last request's speed no longer fails the request: the main loop still gets its answer.
- The main loop's request stream marks its result as observed, so a request that errors or is abandoned partway leaves no unhandled rejection behind.

## 0.5.0

Ports the three changes of upstream scasella/claude-flightdeck 0.4.0.

- The main box shows the time left until each rate-limit window resets (`5h ▰▱▱▱▱ 19% ↻3h10m`), from the `resetsAt` the session already reports. Below 56 columns the gauges stay as they were.
- The main box shows the last main-loop request's time to first token and decode speed (`last req  ttft 0.8s · 60 tok/s`), timed as its response streams past. Only numbers are kept, and the pane draws a stored speed only when it holds numbers.
- The session log has a one-row gap above it, in both layouts.

## 0.4.1

- The README shows a recorded demo of the pane in place of a pointer to the upstream screenshots.

## 0.4.0

Hardened port of scasella/claude-flightdeck 0.3.2, published in noomz/noomz-claude-skills.

- Session text reaches state or the pane only through `scrub()` in `hooks/hygiene.ts`, which masks secrets, removes ESC, control, bidi and zero-width characters, and cuts each field to a fixed cap. `redact()` is gone.
- The log no longer keeps your prompts: a typed turn reads `you · new turn · <n> chars`.
- Agent cards no longer keep a subagent's answer. The expanded card shows its status and duration in place of the answer.
- The tool detail on cards, in the log and in the gate drill-down is derived: a command's program word, a file's last two path segments, or a URL's host, each masked before any cut. A command shows the plain word it opens with, after any leading spaces, tabs or line breaks and followed by one of those or the end. Only the opening is checked, so `echo ok; pwd` shows `echo`. A command that opens with an assignment, such as `PGPASSWORD=hunter2 psql` or PowerShell's `$x=` or `$env:X=`, or with any other character, shows the tool name alone. A derived part is masked again whenever the derivation changed it. Patterns, queries and descriptions are dropped.
- A turn's log row comes from who started it (the `source` `UserPromptSubmit` carried with the turn's text), never from its text: a typed prompt is its length alone, and an engine-started turn is a fixed label. Flightdeck holds a hash of each submitted text, never the text, and a text once typed reads as typed for as long as flightdeck stays loaded, through `/clear` and `/resume`. The text of a turn is read only when the engine started it and it opens as the hand-back of an architect agent the session spawned.
- A session start resets state unless its `meta` names this schema version, so state upstream flightdeck wrote (it stored no `meta`) is never drawn. The reset also empties the model, mode, cost and rate limits.
- Architect advice, agent descriptions, names and types, and the architect roster are masked and cut before they are kept. Advice is masked again after its Markdown marks come off, so a bold key no longer unmasks.
- New `/flightdeck audit` lists each stored text field by state path with its length in UTF-16 units, and the masked count, without printing a value. The receipt panel and the mini layout show a `hygiene · <n> masked` cell.
- `/flightdeck reset`, `/clear` and a resume also empty the architect roster and the masked count. State saved by an older version is reset when a session starts.
- An agent description holding an escape sequence no longer blanks the pane.

## 0.3.2

- A background architect's advice is read from its `SubagentHandback` tool call, where the report actually arrives, with the hand-back text as a fallback. Bold markers no longer leak into the advice line.
- README: no longer promises that counters survive every update; a change to the state's shape may reset them once.

## 0.3.1

- The main box shows the model and effort as soon as a request starts, not after the first one finishes.
- Advice from a background architect agent (such as `fable-advisor`) now reaches the architect's `»` line; it arrives as a hand-back message, not as the agent's own answer.
- New README media showing the Flightdeck header; plainer wording about opening on start.
- More gate tests (24 in all).

## 0.3.0

First public release.

- Panels: main vitals (context, compactions, cost, rate limits), architect timeline, permission gate strip with per-family drill-down, agent cards and swimlanes, other loops, turn receipt, session log.
- Layouts: docked one- or two-column, and an 8-row inline summary for the main screen. Cards fall back to swimlanes when they don't fit.
- Theme colours by default, with a `pastel` palette option.
- Animated connectors and live clocks as surface modules, only while work flows.
- Works on the terminal, desktop app, VS Code and mobile surfaces.
- Config for the architect pattern, labels, panels, layout, card limit, motion, moments, palette, opening on start and the status line.
- `/clear` and `/flightdeck reset` start the pane fresh; reads tolerate missing or older fields.
