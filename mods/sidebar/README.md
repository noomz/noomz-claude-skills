# Sidebar

**One shared side pane for panel mods.** Other mods contribute panels through two `ui.render` hooks. Sidebar lays them out fairly by pane size, folds panels on press, opens a cut panel to full height in one scroll box, reads settings from `userConfig`, and shares one resolved theme across chrome and panels.

## Install

```
/plugin install sidebar@noomz-claude-skills
```

## Command

`/sidebar` is registered first at session start and opens or closes the pane:

- `/sidebar` closes the pane when it is placed, and opens it otherwise.
- `/sidebar open` opens the pane. When the engine does not place the pane, it reports `Sidebar is open but not drawn: <reason>` instead of failing.
- `/sidebar close` closes the pane.
- Any other argument prints `Usage: /sidebar [open|close]`.

## Settings

Settings live in `userConfig` (see [plugin.json](.claude-plugin/plugin.json)). Any option with the wrong type falls back to its default.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `openOnStart` | boolean | `true` | Opens the sidebar pane at session start. If the engine does not place it, that is not an error. |
| `panels` | string | `""` | Comma-separated panel ids in display order. Empty shows every panel in its own order. Non-empty keeps only the listed ids in that order, drops blanks and duplicates (up to 32), and ignores unknown ids. |
| `theme` | `"terminal"` \| `"pastel"` \| `"custom"` | `"terminal"` | `terminal` uses Claude Code theme keys; `pastel` uses fixed `#rrggbb` colors; `custom` reads `themeFile`. |
| `themeFile` | string | `"~/.claude/sidebar/theme.json"` | Path of the JSON theme file read when `theme` is `"custom"`. A leading `~` or `~/` expands from `HOME`, or from `USERPROFILE` when `HOME` is unset (Windows). Blank values use the default path. |

`terminal` follows your Claude Code theme with `bg: "none"`, `shadow: "none"`, and `borderStyle: "none"`. `pastel` uses fixed hex colors on `#171c24`, also with no border and no shadow. Built-in themes read no file.

## Custom theme file

When `theme` is `"custom"`, Sidebar reads `themeFile` once at session start (never during a draw) and keeps the resolved theme in state so a pane held across a reload redraws with it.

The file must be a JSON object with any subset of these keys:

- `extends`: `"terminal"` (default) or `"pastel"`. Starts from that built-in theme.
- **Eleven color roles**: `text`, `dim`, `title`, `accent`, `good`, `warn`, `bad`, `info`, `border`, `shadow`, `bg`. Each value must be a Claude Code theme key (`text`, `inverseText`, `inactive`, `subtle`, `suggestion`, `remember`, `success`, `error`, `warning`, `merged`, `claude`, `permission`, `planMode`, `autoAccept`, `promptBorder`, `bashBorder`, `ide`, `diffAdded`, `diffRemoved`, `diffAddedDimmed`, `diffRemovedDimmed`, `diffAddedWord`, `diffRemovedWord`), a `#rrggbb` hex color, or `"none"`.
- `borderStyle`: `"none"`, `"single"`, `"round"`, `"double"`, or `"bold"`.
- `bgOpacity`, `shadowOpacity`: numbers from `0` to `1`. Each blends its `#rrggbb` role color over `base` into a plain `#rrggbb` color (rounding each RGB channel).
- `base`: a `#rrggbb` color used as the backdrop for `bgOpacity` and `shadowOpacity`.

Alpha colors (`#rrggbbaa`, `rgba(...)`, `hsl(...)`), CSS color names, and 3-digit hex are refused. Opacity requires both a `#rrggbb` role color and a `#rrggbb` `base`; a theme key, `"none"`, or an invalid role override is left unblended.

Each problem (a missing or unreadable file, invalid JSON, a non-object root, an unknown key, or a bad value) logs one `theme: ...` line via `$.ui.log` (Claude Code shows it as `sidebar: theme: ...`) and falls back to the base theme's value (or `terminal` if the file cannot be read or parsed). The pane still draws.

```json
{
  "extends": "pastel",
  "borderStyle": "round",
  "base": "#10141b",
  "bg": "#1e293b",
  "bgOpacity": 0.85,
  "shadow": "#000000",
  "shadowOpacity": 0.4,
  "accent": "claude"
}
```

A border (`borderStyle` other than `"none"`) costs each open panel 2 rows and 2 columns. A shadow (`shadow` other than `"none"`, drawn with `█` on the right and `▀` along the bottom in the `shadow` color) costs 1 row and 1 column. The `rows` and `columns` handed to each panel are what remain inside the frame. The same resolved theme is used by the sidebar's chrome and passed to every panel in `props.theme`.

## Layouts and overflow

Before layout, every announced entry is cleaned: at most 32 panels are kept, first entry per unique `id`. `id` and `title` must be non-empty, up to 80 UTF-16 units, with no control characters. `min` and `want` become whole numbers clamped to `1 <= min <= want <= 200`. Non-finite `order` becomes `0`. `summary` is cut to one line of at most 200 UTF-16 units with control characters removed. Unknown `tone` defaults to `"title"`, and unknown `keep` defaults to `"start"`.

Unless `panels` is set in settings, panels sort by `order` ascending and then `id` ascending.

Sidebar picks one of three layouts on each draw:

- **`hidden`**: body width under 40 columns or body height under 2 rows. Draws an empty box and asks no panel for a body.
- **`line`**: placement is `"inline"` or body height is under 16 rows. Draws each panel's title and summary on one row (or `rows - 1` panels plus `+<N> more` when there are more panels than rows) and asks no panel for a body. Any placement other than `"inline"` or `"full"` (such as desktop `"widget"`) reads as `"dock"`.
- **`stack`**: all other sizes (`columns >= 40`, `rows >= 16`, placement `"dock"` or `"full"`). Every panel's title row is reserved first. Each open panel gets `min` rows plus its frame cost; once an open panel does not fit, it and every panel below it fold. A panel whose `want` exceeds its `min` stays open only when `min` body rows and a notice row both fit, so a cut panel never draws fewer than `min` body rows. Spare rows are shared one at a time in turn across open panels up to each panel's `want`. When all panels are folded and there are more titles than rows, the list trims to `rows - 1` and draws `+<N> more`.

Each panel title is a button (`▾ ` when open, `▸ ` plus its summary when folded). Pressing an open panel's title folds it; pressing a folded panel's title unfolds it; pressing a panel that folded for lack of rows, or that would still not fit once unfolded, opens it. Fold and opened state stay in host state across redraws.

Overflow works in four steps:

- **Notice**: when an open panel gets fewer rows than its `want`, the host reserves 1 row for a notice button and gives the panel the remaining rows. For `keep: "start"` (the default), the notice sits below the body (`▾ <N> more rows`). For `keep: "end"`, it sits above the body (`▴ <N> earlier rows`).
- **Open**: pressing the notice opens that panel. All other panels fold, the opened panel receives its full `want` as `props.rows`, and the Pane hook wraps the tree in the pane's one `overflowY="scroll"` `Box`. The press handler also asks `$.ui.scroll` to bring the panel's kept edge into view: its title at the top for `keep: "start"`, the empty keyed row after its body at the bottom for `keep: "end"`. A refused scroll leaves the panel open and logs one `scroll:` line. Outside the opened state, no scroll `Box` is drawn.
- **Restore**: pressing any title while a panel is opened restores the stack. The pressed panel's own manual fold is cleared; other manual folds are kept. If the opened panel disappears or is hidden by `panels`, the stack draws normally.
- **Keep**: set `keep: "start"` for top-first content and `keep: "end"` for newest-last content so the notice sits on the cut edge and opening aims for the kept end.

## Writing a panel

A complete example mod lives in [examples/hello-panel/](examples/hello-panel/).

### Example panel

`examples/hello-panel/.claude-plugin/plugin.json`:

```json
{
  "name": "hello-panel",
  "version": "0.1.0",
  "description": "Example panel mod for the sidebar host.",
  "author": {
    "name": "noomz"
  },
  "license": "MIT",
  "dependencies": [
    "sidebar"
  ]
}
```

`examples/hello-panel/hooks/hooks.json`:

```json
{ "modules": ["./register.tsx"] }
```

`examples/hello-panel/tsconfig.json`:

```json
{
  "extends": "./.claude-plugin/types/tsconfig.json"
}
```

`examples/hello-panel/hooks/register.tsx`:

```tsx
import type { Register } from 'claude-code'

export const register: Register = on => {
  // A theme role of 'none' means no color.
  const paint = (color: string) => (color === 'none' ? undefined : color)
  // Newest-last lines: keep 'end' tells the sidebar to keep the bottom when cut.
  const LINES = ['1. Session started', '2. Sidebar ready', '3. Hello panel loaded', '4. Theme applied', '5. Waiting for work', '6. All clear']

  on('ui.render', { plugin: 'sidebar', component: 'panels' }, (_$, e, next) => {
    const entry = { id: 'hello', title: 'Hello', order: 10, min: 2, want: LINES.length, summary: LINES.at(-1) ?? '', keep: 'end' as const }

    return next({ ...e, props: { ...e.props, panels: [...e.props.panels, entry] } })
  })

  on('ui.render', { plugin: 'sidebar', component: 'panel', props: { id: 'hello' } }, ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const { columns, rows, theme } = e.props
    const shown = rows > 0 && columns > 0 ? LINES.slice(-rows) : []

    return (
      <Box flexDirection="column" width={columns} height={shown.length} overflow="hidden">
        {shown.map((line, i) => (
          <Text color={paint(i === shown.length - 1 ? theme.good : theme.text)} wrap="truncate-end">
            {line}
          </Text>
        ))}
      </Box>
    )
  })
}
```

### The two hooks

1. **`ui.render` on `{ plugin: 'sidebar', component: 'panels' }`**: called once per draw. `e.props` carries `apiVersion: 1`, `panels`, `placement`, `columns`, `rows`, and `theme`. Append your `SidebarPanelInfo` entry to `e.props.panels` and return `next(...)`. Sidebar's own hook runs last and reads the finished list.
2. **`ui.render` on `{ plugin: 'sidebar', component: 'panel', props: { id: '<your-id>' } }`**: called once per open panel in `stack` layout, with `requestId` equal to `id` and `e.props` carrying `apiVersion: 1`, `id`, `columns`, `rows`, and `theme`. Return your panel's body tree. This hook is not called when the panel is folded or in `hidden` or `line` layout. If a panel's hook is absent or throws, its rows stay blank and the other panels still draw.

### Contract fields

The contract is [types/index.d.ts](types/index.d.ts) (version 1). It is the only interface a panel may rely on.

`SidebarPanelInfo` fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique panel id; matched by `props.id` on `sidebar/panel`. Use a plain word with no commas and no leading or trailing spaces, so the `panels` setting can name it. |
| `title` | yes | Panel heading text. |
| `order` | no | Sort order; lower draws higher. Ties sort by `id`. Absent counts as `0`. |
| `min` | yes | Fewest body rows the panel is useful at (`1` to `200`). |
| `want` | yes | Body rows the panel would use if given full room (`min` to `200`). |
| `summary` | yes | One-line text shown when folded or in `line` layout. |
| `tone` | no | `SidebarRole` color for the title (`"title"` by default). |
| `keep` | no | `"start"` (default) or `"end"` for newest-last content. |

`SidebarTheme` holds one string per `SidebarRole` (`text`, `dim`, `title`, `accent`, `good`, `warn`, `bad`, `info`, `border`, `shadow`, `bg`) plus `borderStyle` (`"none"`, `"single"`, `"round"`, `"double"`, `"bold"`). A role value of `"none"` means no color: pass `undefined` to `color` or `backgroundColor` instead of `"none"`.

`PluginState.sidebar` exposes `seat` (`{ isOpen: boolean }`), updated when the sidebar pane opens or closes. `view` and `theme` in `PluginState.sidebar` belong to the host.

### Panel rules

- **Stay within `rows` and `columns`.** Never draw more rows than `e.props.rows` or wider lines than `e.props.columns` (use `width={columns}` and `wrap="truncate-end"` on single-line rows).
- **Announce an honest `want`.** Report the actual body rows your content needs so spare rows are shared fairly and cut notices count accurately.
- **Set `keep` for newest-last content.** Pass `keep: 'end'` when the newest rows are at the bottom, and slice from the end when `e.props.rows < want`.
- **Never write state or wait while drawing.** Do not call `$.state` writes, read files, or await external work inside a `ui.render` hook (only state reads and nested renders).
- **Draw no scroll `Box`.** The engine refuses an `overflowY="scroll"` `Box` inside a nested component's tree. Sidebar owns the pane's one scroll `Box`.
- **Hook no `ui.scroll`.** Sidebar drives scrolling when opening a panel.

### Cooperative trust model

Panels share one `sidebar/panels` render chain and are trusted to cooperate. A hook on `sidebar/panels` that skips `next` suppresses the rest of the list and stops the host's own hook from drawing. Always return `next({ ...e, props: { ...e.props, panels: [...e.props.panels, entry] } })`.

### Depending on sidebar

You can connect a panel mod to `sidebar` in two ways:

1. **Hard dependency.** Add `"dependencies": ["sidebar"]` to your `plugin.json` and extend `./.claude-plugin/types/tsconfig.json` in `tsconfig.json`, as `hello-panel` does above. Whenever Claude Code loads your mod from a hot-reload folder, the engine lays `sidebar`'s contract into `.claude-plugin/types/sidebar/index.d.ts`, so both hooks are typed automatically with nothing copied.
2. **Optional peer.** Omit `"dependencies"` from `plugin.json` so your mod loads even when `sidebar` is not installed. Copy or restate the contract types (`SidebarRole`, `SidebarBorderStyle`, `SidebarTheme`, `SidebarPlacement`, `SidebarPanelInfo`, and the `declare module 'claude-code'` `PluginComponents` block from [types/index.d.ts](types/index.d.ts)) in a `.d.ts` file inside your mod (for example `types/sidebar.d.ts`). When `sidebar` is absent, your two `ui.render` hooks never run.

## Develop

```bash
claude plugin validate mods/sidebar
claude plugin test mods/sidebar
claude plugin validate mods/sidebar/examples/hello-panel
claude --plugin-dir mods/sidebar --plugin-dir mods/sidebar/examples/hello-panel
```
