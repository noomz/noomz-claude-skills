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
