import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import { clean, endKey, frameCost, openScroll, plan, titleKey } from './layout'
import type { CleanPanel, PanelSlot } from './layout'
import { narrow, pick } from './options'
import type { ThemeChoice } from './options'
import { pastel, resolveTheme, terminal } from './theme'
import type { SidebarTheme } from '../types'

const PANE = 'sidebar'
const TITLE = 'Sidebar'
/** The key of a panels tree that holds an opened panel. */
const OPENED = 'sidebar:opened'
const seat = atom({ plugin: 'sidebar', key: 'seat' } as const, { isOpen: false })
type View = { folded: string[]; opened: string | null }
const view = atom({ plugin: 'sidebar', key: 'view' } as const, { folded: [], opened: null } as View)
/** A custom theme, written at session start so a pane kept across a reload redraws with it. */
const custom = atom({ plugin: 'sidebar', key: 'theme' } as const, terminal as SidebarTheme)

/** A role's color as a prop takes it: `none` paints nothing. */
const paint = (color: string) => (color === 'none' ? undefined : color)

type Engine = Pick<EngineInterface, 'state' | 'ui'>

const setOpen = async ($: Engine, isOpen: boolean) => {
  if ((await read($, seat)).isOpen !== isOpen) await update($, seat, () => ({ isOpen }))
}

const paneOf = async ($: Engine) => (await $.ui.panes()).find(pane => pane.id === PANE)

/** The seat follows the engine's pane list, whatever a hook beneath answered. */
const syncSeat = async ($: Engine) => setOpen($, (await paneOf($)) !== undefined)

/** A size a panel hook may have rewritten, as a whole number of cells the host can draw. */
const cellsOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1000, Math.max(0, Math.floor(value))) : 0)

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Reads the theme file once, outside any draw; each problem is one log line and the pane still draws. */
const loadTheme = async ($: Pick<EngineInterface, 'state' | 'ui' | 'fs' | 'env'>, path: string) => {
  let text: string | undefined
  let why: string | undefined
  try {
    const isHome = path === '~' || path.startsWith('~/')
    // Windows sets USERPROFILE and usually no HOME.
    const home = isHome ? (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) : undefined
    if (isHome && !home) why = `${path} could not be read: neither HOME nor USERPROFILE is set`
    else text = await $.fs.read(home ? home + path.slice(1) : path)
  } catch (error) {
    why = `${path} could not be read: ${reason(error)}`
  }
  const { theme, problems } = resolveTheme('custom', text, why)
  for (const problem of problems) $.ui.log(`theme: ${problem}`)
  await update($, custom, () => theme)
}

/** The one resolved theme for the chrome and every panel; a draw only reads it. */
const themeOf = async ($: Engine, choice: ThemeChoice) =>
  choice === 'custom' ? read($, custom) : choice === 'pastel' ? pastel : terminal

const open = async ($: Engine) => {
  try {
    const opened = await $.ui.open({ id: PANE, title: TITLE })

    return opened.isPlaced ? 'Sidebar opened.' : `Sidebar is open but not drawn: ${opened.reason}`
  } catch (error) {
    return `Sidebar did not open: ${reason(error)}`
  }
}

export const register: Register = (on, options) => {
  const settings = narrow(options)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sidebar',
      description: 'Open or close the sidebar pane',
      argumentHint: '[open|close]',
    })
    if (settings.theme === 'custom') await loadTheme($, settings.themeFile)
    if (settings.openOnStart) await open($)
    // A reload keeps the pane and the state: read the engine's record, and publish it even when it is the initial.
    const isOpen = (await paneOf($)) !== undefined
    await update($, seat, () => ({ isOpen }))

    return next(e)
  })

  on('command.run', { command: 'sidebar' }, async ($, e) => {
    const word = e.args.trim()
    if (word !== '' && word !== 'open' && word !== 'close') return { text: 'Usage: /sidebar [open|close]' }
    const isClosing = word === 'close' || (word === '' && (await paneOf($))?.isPlaced === true)
    if (!isClosing) return { text: await open($) }
    try {
      await $.ui.close({ id: PANE })
    } catch (error) {
      return { text: `Sidebar did not close: ${reason(error)}` }
    }

    return { text: (await paneOf($)) ? 'Sidebar is still open.' : 'Sidebar closed.' }
  })

  on('ui.open', { id: PANE }, async ($, e, next) => {
    const opened = await next(e)
    await syncSeat($)

    return opened
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    await syncSeat($)

    return closed
  })
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box } = $.ui.resolve(e)
    const { placement } = e.props
    const tree = await $.ui.render({
      plugin: 'sidebar',
      component: 'panels',
      props: {
        apiVersion: 1,
        panels: [],
        // The desktop app's `widget`, and any seat not known here, reads as a dock.
        placement: placement === 'inline' || placement === 'full' ? placement : 'dock',
        columns: e.props.bodyColumns,
        rows: e.props.scroll.bodyRows,
        theme: await themeOf($, settings.theme),
      },
    })
    // Only the Pane's own tree may hold the scroll Box, so an opened panel's tree is wrapped here.
    if (tree.type !== 'Box' || tree.props?.key !== OPENED) return tree

    return (
      <Box flexDirection="column">
        <Box flexDirection="column" overflowY="scroll">
          {tree}
        </Box>
      </Box>
    )
  })

  // The host's own hook runs beneath every panel's: the list is complete here.
  on('ui.render', { plugin: 'sidebar', component: 'panels' }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const { folded, opened } = await read($, view)
    const theme = await themeOf($, settings.theme)
    const rows = cellsOf(e.props.rows)
    const frame = frameCost(theme)
    const hasBorder = theme.borderStyle !== 'none'
    const hasShadow = theme.shadow !== 'none'
    const seatOf = (folds: string[]) => ({ placement: e.props.placement, columns: cellsOf(e.props.columns), rows, frame, folded: new Set(folds), opened })
    const listed = pick(clean(e.props.panels), settings.panels)
    const layout = plan(seatOf(folded), listed)
    if (layout.kind === 'hidden') return <Box />

    const more = (count: number) => <Text color={paint(theme.dim)}>{`+${count} more`}</Text>
    const page = (children: RenderChildren, key?: string) => (
      <Box key={key} flexDirection="column" backgroundColor={paint(theme.bg)}>
        {children}
      </Box>
    )
    const heading = (panel: CleanPanel, mark: string, withSummary: boolean) => (
      <Box flexDirection="row" gap={1} height={1} overflow="hidden">
        <Box flexShrink={0}>
          <Text bold color={paint(theme[panel.tone])}>
            {mark + panel.title}
          </Text>
        </Box>
        {withSummary && (
          <Text color={paint(theme.dim)} wrap="truncate-end">
            {panel.summary}
          </Text>
        )}
      </Box>
    )

    if (layout.kind === 'line') {
      return page([...layout.lines.map(panel => heading(panel, '', true)), layout.more > 0 && more(layout.more)])
    }

    const focus = layout.slots.find(slot => slot.state === 'open' && slot.panel.id === opened)
    // Opening scrolls the one scroll Box to the edge the panel keeps; a key not drawn yet is reached once the opened tree draws it.
    const openPanel = async (panel: CleanPanel) => {
      await update($, view, now => ({ folded: now.folded.filter(other => other !== panel.id), opened: panel.id }))
      const moved = await $.ui.scroll(openScroll(PANE, panel)).catch((error: unknown) => ({ deny: reason(error) }))
      // The panel is open either way, and the person can scroll it.
      if (moved.deny) $.ui.log(`scroll: ${moved.deny}`)
    }
    // A press acts on what was drawn. A panel folded for want of rows can only open.
    const pressTitle = (slot: PanelSlot) => async () => {
      const { id } = slot.panel
      const without = (now: View) => now.folded.filter(other => other !== id)
      if (focus) return update($, view, now => ({ folded: without(now), opened: null }))
      if (slot.state === 'open') return update($, view, now => ({ ...now, folded: [...without(now), id] }))
      if (folded.includes(id)) {
        // Unfolded, it may still not fit after a resize: then it opens.
        const after = plan(seatOf(folded.filter(other => other !== id)), listed)
        const fits = after.kind === 'stack' && after.slots.some(other => other.panel.id === id && other.state === 'open')
        if (fits) return update($, view, now => ({ ...now, folded: without(now) }))
      }

      return openPanel(slot.panel)
    }
    const title = (slot: PanelSlot) => (
      <Button key={titleKey(slot.panel.id)} label={slot.panel.title} plain onPress={pressTitle(slot)}>
        {heading(slot.panel, slot.state === 'open' ? '▾ ' : '▸ ', slot.state === 'folded')}
      </Button>
    )
    const notice = (slot: PanelSlot) => {
      const count = slot.panel.want - slot.bodyRows
      const label = slot.panel.keep === 'end' ? `▴ ${count} earlier rows` : `▾ ${count} more rows`

      return (
        <Button key={`more:${slot.panel.id}`} label={label} plain onPress={() => openPanel(slot.panel)}>
          <Text color={paint(theme.dim)}>{label}</Text>
        </Button>
      )
    }

    // A panel's draw that fails leaves its own rows blank.
    const bodyOf = async (slot: PanelSlot) => {
      if (slot.state !== 'open' || slot.bodyRows < 1) return undefined
      const { id } = slot.panel
      try {
        return await $.ui.render({
          plugin: 'sidebar',
          component: 'panel',
          requestId: id,
          props: { apiVersion: 1, id, columns: slot.columns, rows: slot.bodyRows, theme },
        })
      } catch {
        return undefined
      }
    }
    const clip = (slot: PanelSlot, height: number, children: RenderChildren) => (
      <Box flexDirection="column" width={slot.columns} height={height} overflow="hidden" flexShrink={0}>
        {children}
      </Box>
    )
    // The cut edge holds the notice: below the body for keep start, above it for keep end.
    const fitted = (slot: PanelSlot, body: RenderChildren) => {
      if (!slot.cut) return clip(slot, slot.rows, body)
      const kept = clip(slot, slot.bodyRows, body)

      return clip(slot, slot.rows, slot.panel.keep === 'end' ? [notice(slot), kept] : [kept, notice(slot)])
    }
    const framed = (slot: PanelSlot, inner: RenderChildren, rows = slot.rows) => {
      const box = hasBorder ? (
        <Box flexDirection="column" borderStyle={theme.borderStyle} borderColor={paint(theme.border)}>
          {inner}
        </Box>
      ) : (
        inner
      )
      if (!hasShadow) return box
      const height = rows + (hasBorder ? 2 : 0)
      const width = slot.columns + (hasBorder ? 2 : 0)

      return (
        <Box flexDirection="column">
          <Box flexDirection="row">
            {box}
            <Box flexDirection="column" width={1} marginTop={1}>
              {Array.from({ length: height - 1 }, () => (
                <Text color={theme.shadow}>█</Text>
              ))}
            </Box>
          </Box>
          <Box marginLeft={1}>
            <Text color={theme.shadow}>{'▀'.repeat(width)}</Text>
          </Box>
        </Box>
      )
    }

    // With no panel open the plan may hold more titles than rows.
    const slots = layout.slots.length > rows ? layout.slots.slice(0, rows - 1) : layout.slots
    const bodies = await Promise.all(slots.map(bodyOf))

    return page([
      ...slots.map((slot, i) => (
        <Box flexDirection="column">
          {title(slot)}
          {slot.state === 'open' &&
            (slot === focus ? framed(slot, clip(slot, slot.bodyRows, bodies[i]), slot.bodyRows) : framed(slot, fitted(slot, bodies[i])))}
          {slot === focus && <Box key={endKey(slot.panel.id)} height={0} />}
        </Box>
      )),
      slots.length < layout.slots.length && more(layout.slots.length - slots.length),
    ], focus && OPENED)
  })
}
