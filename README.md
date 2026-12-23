# noomz agent skills

A curated collection of reusable [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) for Claude, Codex, and compatible agents — filesystem-based capabilities that add domain-specific expertise, workflows, and best practices.

Each skill lives in its own directory under `skills/` and follows the [official authoring spec](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices). Skills load on-demand via progressive disclosure: only the `name` and `description` are pre-loaded into the system prompt; deeper instructions and references are read only when the skill is triggered.

## Available skills

| Skill | Description |
|---|---|
| [`obsidian`](skills/obsidian) | Drive an Obsidian vault from the terminal — daily notes, search, file ops, tags, tasks, plugin reloading, headless scripting. |
| [`readout`](skills/readout) | Report operational results as terse machine readouts — delta bridges, scan tables, verdict blocks, alarm stacks, event sequences — instead of narrative prose. |
| [`kigou`](skills/kigou) | Format prose explanations, summaries, plans, and briefings for fast vertical scanning using Japanese typographic symbols (`◆` `■` `→` `※`), indentation (*jisage*), circled numbers (`①②③`), and bold anchors (*futoji*) — one atomic point per line. Adapted from [Thai Pangsakulyanont](https://www.facebook.com/share/p/198183SyWS/). |
| [`domain-gloss`](skills/domain-gloss) | Keep English domain terms and schema identifiers exact, with first-language explanations beside jargon, false friends, and opaque table or field names. Optional standing-mode reminder hook (`CLAUDE_GLOSS_HOOK=on`), silent by default. |
| [`thai-natural-voice`](skills/thai-natural-voice) | Draft natural Thai for agent replies, technical work, and publishing — generic profiles, source-inspired presets, and a `/capture-thai-voice` workflow for links, names, documents, or Slack authors through an authorized connector or local CLI. |
| [`blank-brain-recap`](skills/blank-brain-recap) | Rebuild yesterday's working context in any repo or multi-repo workspace — last active day from git, planning STATE and HANDOFF notes, open PRs, dated ledger rows — as one terse readout ending in a single next step. |
| [`safe-to-exit`](skills/safe-to-exit) | End-of-session safety check (also `/safe-to-exit`) — uncommitted and unpushed work, secrets about to be committed, unfinished-work markers, still-running servers and subagents, PRs waiting on you — as one SAFE / NOT SAFE verdict with the fix for each blocker. |
| [`agent-router`](skills/agent-router) | Quota-aware subagent routing — reads `aub --json`, colours each provider GREEN/AMBER/RED per quota window, and picks the cheapest fit per tier (T0 frontier … T3 mechanical). Ships a SessionStart quota line and a warn-only PreToolUse guard for `Agent`/`Task`/`Workflow` calls with no `model` pinned or a brief over 7 KB. |
| [`session-audit`](skills/session-audit) | Audit Claude Code JSONL transcripts against CLAUDE.md working rules — one detector per rule (checklist-first, narration, subagent use, truth repos on calc topics, model pinning, verify-by-diff, review rounds, brief size) plus a per-prompt stall classifier (LOOP / GRIND / WAIT). Prints fail rates per rule window and flagged sessions for hand-labelling. |
| [`meeting-secretary`](skills/meeting-secretary) | Live meeting secretary on macOS. Audio is recorded and transcribed on the Mac (transcribe.cpp + Qwen3-ASR, Thai and English by default); the transcript text goes to the model provider of the agent that runs the skill. `/start-meeting` records and transcribes every 20 s, and the agent answers questions, checks statuses and figures against the project's own sources, flags contradictions and logs decisions while the meeting runs. `/end-meeting` re-transcribes the whole recording and writes a meeting note where every claim carries `path:line` evidence. `/meeting-vocab` builds the project's recognizer vocabulary. Audio stays in a self-gitignored `.meetings/` folder. The live phase needs Claude Code; wrap-up and vocab instructions are harness-neutral. |
| [`dream`](skills/dream) | Offline "dreaming" pass over Claude Code memory (`/dream`). A stdlib script lints the `MEMORY.md` index against the 200-line / 25 KB load limit, repairs `[[links]]` that resolve to exactly one note, and checks a project's own written caps from a small `dream.toml` (file and row caps, index counts, required fields, superseded pointers, stale labels); the agent then verifies notes against the repo, git and transcripts and corrects, merges, moves or retires them to `archive/`. Dry run by default, a snapshot before every write, notes never deleted, secret values never printed. |

More skills incoming — see [`CONTRIBUTING.md`](CONTRIBUTING.md) to add your own.

## Available mods

Mods are Claude Code plugins of function hooks: live UI and behaviour inside the Claude Code terminal or desktop Code tab, not instructions for the model. Claude Code only.

| Mod | Description |
|---|---|
| [`bang-actions`](mods/bang-actions) | Turns Claude's "run `! cmd` yourself" suggestions into ▶ Run buttons above the prompt. A press runs the command with bash in the session folder, as you, outside Claude Code's Bash tool, and shows the last lines it writes in a box under a ■ Cancel button while it runs (so a login that prints a one-time code and waits on your browser shows the code, and one that never ends can be stopped, with everything it started); when it exits or you cancel it, the plugin submits the output as its prompt, so Claude's next turn starts on it and the whole message stays in the transcript. A command your Bash permission rules or hooks deny, or one over 8 rows or too tall for the band as drawn (wrapped lines counted), gets a two-press button, one press to arm it and one to run it, and a hook's denial holds for the session. A press within half a second of the previous one is ignored, so a held key runs nothing; a command that just succeeded is not offered again, and buttons have no hotkeys, so typing never runs anything. Commands run without your terminal, so one that prompts on it (ssh, gpg, a git login) fails instead of taking over the prompt; a `sudo` that needs your password asks for it in a desktop dialog with hidden typing (osascript on macOS, zenity on Linux), so the password goes to sudo alone, never to Claude or the transcript. |
| [`pinboard`](mods/pinboard) | **Deprecated:** for todos, use flightdeck's TODO section; decisions and links have no replacement. Keeps open decisions, the task list and the links Claude creates in a sidebar pane, updated through its own tool. A hardened port of [sirkitree/pinboard](https://github.com/sirkitree/pinboard): every text is scrubbed of secrets and control characters, the board reaches the system prompt as JSON-quoted labels under a header that says they are not instructions, links keep no query or credentials, and the pane counts what was masked. `/pinboard audit` shows what the model reads. |
| [`flightdeck`](mods/flightdeck) | A steady live dashboard in four sizes picked by the terminal: context, speed, cache, quota and turn stats, a permission gate with session-only approval and retry, workers as a tree on one timeline, skill and MCP use, a todo list the model keeps, and a session log. This hardened port of [scasella/claude-flightdeck](https://github.com/scasella/claude-flightdeck) keeps derived tool details, but no prompts, answers, external commands or outputs. `/flightdeck audit` lists retained text field lengths. |
| [`handoff-receipt`](mods/handoff-receipt) | Writes a local hash-chained receipt every time Claude moves content between working context, session history, long-term memory and the outside world, and warns from twelve plain-code checks: a memory write made while untrusted or secret content was in context, a pinned rule lost in compaction, a one-time approval reused or used by another agent, an egress action with untrusted and secret content in context. It records and warns, never blocks; receipts hold ids, hashes and trust labels, never content. A quiet counter sits in the status line, `/receipts trace` follows an action back to where its content came from, and a flow strip and cockpit pane are optional. |
| [`sidebar`](mods/sidebar) | One shared side pane for panel mods. Another mod adds a panel through two render hooks; the sidebar shares the rows fairly by terminal size, folds a panel when you click its title, opens a cut panel to full height, and draws every panel in one theme: `terminal`, `pastel` or a custom theme file. Settings are the plugin's options (`openOnStart`, `panels`, `theme`, `themeFile`). An example panel lives in [`mods/sidebar/examples/hello-panel`](mods/sidebar/examples/hello-panel), and the [mod README](mods/sidebar/README.md) is the author guide. |

### Demos

Each clip is a real Claude Code session with only that mod loaded, recorded with [VHS](https://github.com/charmbracelet/vhs) and sped up.

**bang-actions**: Claude suggests `! git status`, a ▶ Run button appears above the prompt, and one press runs it and hands Claude the output.

![bang-actions demo](docs/media/bang-actions.gif)

**pinboard**: Claude pins an open decision and a task list, then resolves the decision and ticks off the first task.

![pinboard demo](docs/media/pinboard.gif)

**flightdeck**: the pane tracks model vitals, permission checks and an Explore subagent's card while Claude works (recorded before the 0.14.0 redesign).

![flightdeck demo](docs/media/flightdeck.gif)

Install like a skill: `/plugin install bang-actions@noomz-claude-skills`, `/plugin install pinboard@noomz-claude-skills`, `/plugin install flightdeck@noomz-claude-skills`, `/plugin install handoff-receipt@noomz-claude-skills` or `/plugin install sidebar@noomz-claude-skills`.

**Code Mode.** Claude Code's experimental Code Mode (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`, Claude Code 2.1.323) does not start while bang-actions, pinboard, flightdeck or handoff-receipt is enabled. Claude Code prints `Code Mode (experimental) isn't available: it doesn't yet work with an installed mod ... that checks tool calls` and starts with the ordinary tools. At startup it reads the source of each installed mod's hooks module. It refuses Code Mode when the module hooks tool calls or agents (`tool.call`, `tool.check`, `agent.offer`, `agent.spawn`, `session.send` or a classic tool, permission, task or elicitation event). It does this even when the hook only watches. bang-actions hooks `tool.check`, pinboard hooks `tool.call`, flightdeck hooks `tool.check`, `tool.call` and `agent.spawn`, and handoff-receipt hooks `tool.call`, `tool.check`, `agent.spawn` and the classic `PostToolUse` and `PostToolUseFailure` tool events. sidebar hooks none of these, so it does not stop Code Mode. The check reads the source, not what runs, so no setting inside a mod can clear it. To use Code Mode, disable the mods (`claude plugin disable <mod>@noomz-claude-skills`, or `/plugin`), then restart Claude Code. Enable them again to get them back. See [#45](https://github.com/noomz/noomz-claude-skills/issues/45).

## Installation

### Codex — repo marketplace

This repo includes a Codex plugin manifest and repository marketplace. Install the plugin from GitHub:

```bash
codex plugin marketplace add noomz/noomz-claude-skills
codex plugin list
codex plugin add noomz-claude-skills@noomz-claude-skills
```

Start a new Codex session after installation so the skills are discovered. For local development, add the checked-out repository marketplace instead:

```bash
codex plugin marketplace add /path/to/claude-skills
codex plugin add noomz-claude-skills@noomz-claude-skills
```

### Codex — individual skills

Codex also discovers skills directly from `.agents/skills`. Link whichever skills you want into a project:

```bash
mkdir -p .agents/skills
ln -s "$(pwd)/skills/obsidian" .agents/skills/obsidian
ln -s "$(pwd)/skills/readout" .agents/skills/readout
ln -s "$(pwd)/skills/kigou" .agents/skills/kigou
ln -s "$(pwd)/skills/domain-gloss" .agents/skills/domain-gloss
ln -s "$(pwd)/skills/thai-natural-voice" .agents/skills/thai-natural-voice
ln -s "$(pwd)/skills/blank-brain-recap" .agents/skills/blank-brain-recap
ln -s "$(pwd)/skills/safe-to-exit" .agents/skills/safe-to-exit
ln -s "$(pwd)/skills/dream" .agents/skills/dream
```

Each skill requires `SKILL.md`; the optional `agents/openai.yaml` files provide Codex display metadata and starter prompts.

Bundled hooks (for example `domain-gloss`'s standing-mode reminder) load only through plugin install; a symlinked or copied skill directory gets the skill without its hook.

### Pi

Pi reads the skill directory. It does not read `.claude-plugin/plugin.json`, and it does not run Claude hooks. From a checkout of this repository:

```bash
cd /path/to/claude-skills
test -f skills/obsidian/SKILL.md
mkdir -p ~/.agents/skills
test ! -e ~/.agents/skills/obsidian && test ! -L ~/.agents/skills/obsidian && ln -s "$(pwd)/skills/obsidian" ~/.agents/skills/obsidian
```

Run the last two lines once per skill, with that skill's directory name in place of `obsidian`. `mkdir -p` creates the parent without touching anything already there. `$(pwd)` has to be this repository's root, because the link target is `skills/<skill>` underneath it. `test ! -e` refuses an existing file or directory, and `test ! -L` refuses any link, including a broken one, so a second run will not replace a destination you already have. Remove or rename that destination yourself before linking a different path.

`pi --skill ~/.agents/skills/obsidian` loads one skill without the user directory. Which skills work, and which Claude grants do not carry over, is in [docs/harness-coverage.md](docs/harness-coverage.md).

### Claude Code — `/plugin` (recommended)

This repo is also a Claude Code plugin marketplace. Install from inside Claude Code:

```
/plugin marketplace add noomz/noomz-claude-skills
/plugin install obsidian@noomz-claude-skills
```

To install from a local clone (useful while iterating):

```
/plugin marketplace add /path/to/claude-skills
/plugin install obsidian@noomz-claude-skills
```

New skills added to this repo show up automatically in the marketplace listing — run `/plugin install <skill>@noomz-claude-skills` to grab them.

### Claude Code — manual copy

If you prefer not to use the plugin system, drop the skill directly into the skills folder.

Per-project:

```bash
cd your-project/
mkdir -p .claude/skills
cp -r /path/to/claude-skills/skills/obsidian .claude/skills/
```

Global (all projects):

```bash
mkdir -p ~/.claude/skills
cp -r /path/to/claude-skills/skills/obsidian ~/.claude/skills/
```

Or symlink so updates flow through:

```bash
ln -s "$(pwd)/skills/obsidian" ~/.claude/skills/obsidian
```

Manual copies and symlinks skip bundled hooks; use `/plugin` install when a skill ships one.

### Claude.ai

Zip the skill directory and upload it via **Settings → Features → Skills**:

```bash
cd skills/
zip -r obsidian.zip obsidian
```

### Claude API

Upload via the `/v1/skills` endpoint. See the [API skills guide](https://platform.claude.com/docs/en/build-with-claude/skills-guide).

## Permissions

Skills in this repo declare `allowed-tools` in their frontmatter so Claude Code won't prompt on every invocation **while the skill is active**. For example, `obsidian` pre-allows `Bash(obsidian:*)`, `Bash(jq:*)`, and `Bash(pgrep:*)`.

That covers skill-scoped usage. If you want the same commands allowed **globally** (outside the skill, in any conversation), add them once via:

```
/permissions
```

…then add `Bash(obsidian *)` to the allow list. Or edit `.claude/settings.json` directly:

```json
{
  "permissions": {
    "allow": ["Bash(obsidian *)", "Bash(jq:*)"]
  }
}
```

Note: at the time of writing, Claude Code plugins cannot pre-declare `permissions` in a plugin-shipped `settings.json` (only `agent` and `subagentStatusLine` are supported). Skill-level `allowed-tools` is the supported mechanism in Claude Code. It is not a permission grant on Codex, and Pi does not treat it as permission enforcement or run Claude hooks automatically. Pi uses its own tool permissions. See [docs/harness-coverage.md](docs/harness-coverage.md).

## Repo layout

```
claude-skills/
├── .agents/
│   └── plugins/
│       └── marketplace.json     # Codex plugin marketplace manifest
├── .claude-plugin/
│   └── marketplace.json         # Plugin marketplace manifest
├── .codex-plugin/
│   └── plugin.json              # Codex plugin manifest
├── README.md
├── LICENSE
├── CONTRIBUTING.md
├── mods/
│   ├── bang-actions/
│   │   ├── .claude-plugin/
│   │   │   └── plugin.json      # Plugin manifest (+ state contract path)
│   │   ├── hooks/               # hooks.json + the TypeScript hooks module
│   │   ├── types/index.d.ts     # $.state contract
│   │   └── tests/               # run by `claude plugin test`
│   ├── pinboard/                # same layout; tests/hygiene.bench.ts is a Bun perf probe
│   ├── sidebar/                 # same layout, plus examples/hello-panel (a panel mod)
│   └── handoff-receipt/         # same layout, plus core/ (harness-free) and adapter/
└── skills/
    └── obsidian/
        ├── .claude-plugin/
        │   └── plugin.json      # Individual plugin manifest
        ├── SKILL.md
        ├── reference/
        │   ├── commands.md
        │   ├── daily-notes.md
        │   ├── developer.md
        │   └── automation.md
        └── examples/
            └── workflows.md
```

## Principles

These skills follow the open Agent Skills format and Anthropic's authoring guidance:

- **Concise SKILL.md** (under 500 lines) — assumes Claude already knows general concepts
- **Progressive disclosure** — detail lives in `reference/` and `examples/`, loaded only when needed
- **One-level-deep references** — every bundled file is linked directly from `SKILL.md`
- **Third-person descriptions** — the `description` field is injected into the system prompt
- **Concrete triggers** — descriptions name specific tools, file types, and user intents

The Codex package is instruction-first: it ships skills and display metadata without MCP servers, hooks, or external credentials. Other agent hosts can consume the individual skill directories directly; marketplace installation and discovery commands remain host-specific.

## Security

Skills can direct Claude to run code and invoke tools. Only use skills from sources you trust. Audit `SKILL.md` and any bundled scripts before installing — especially skills that fetch external content at runtime.

## License

MIT — see [`LICENSE`](LICENSE).
