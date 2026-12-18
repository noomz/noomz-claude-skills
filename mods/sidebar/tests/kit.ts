import type { test } from 'claude-code/testing'

type On = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

export type Call = 'command.register' | 'ui.open' | 'ui.close'

/**
 * Stands for the engine beneath the mod: keeps state, the pane list and the
 * order of the calls that reached it. `place` says whether an open is drawn.
 */
export function engine(on: On, place: { isPlaced: boolean } = { isPlaced: true }, files: Record<string, string> = {}, env: Record<string, string> = { HOME }) {
  const values = new Map<string, { value: unknown; version: number }>()
  const panes = new Map<string, { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }>()
  const calls: Call[] = []
  const reads: string[] = []
  const logs: string[] = []
  const name = (e: { plugin: string; key: string; id?: string }) => `${e.plugin}/${e.key}/${e.id ?? ''}`

  on('state.get', (_$, e) => ({ value: values.get(name(e)) ?? { value: undefined, version: 0 } }))
  on('state.set', (_$, e) => {
    const version = values.get(name(e))?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false as const, version } }
    values.set(name(e), { value: e.value, version: version + 1 })

    return { value: { isSet: true as const, version: version + 1 } }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => {
    calls.push('command.register')

    return { value: { command: e.name } }
  })
  on('ui.open', (_$, e) => {
    calls.push('ui.open')
    panes.set(e.id, { id: e.id, title: e.title ?? e.id, isShown: place.isPlaced, isFocused: false, isPlaced: place.isPlaced })

    return { value: place.isPlaced ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'under 144 columns' } }
  })
  on('ui.close', (_$, e) => {
    calls.push('ui.close')
    panes.delete(e.id)

    return { value: undefined }
  })
  on('ui.panes', () => ({ value: [...panes.values()] }))
  on('env.get', (_$, e) => ({ value: env[e.name] }))
  on('fs.read', (_$, e) => {
    reads.push(e.path)
    const text = files[e.path]

    return text === undefined ? { deny: `ENOENT: no such file, open '${e.path}'` } : { value: text }
  })
  on('ui.log', (_$, e) => {
    logs.push(e.text)

    return { value: undefined }
  })

  return {
    calls,
    /** Lines the mod logged to the transcript. */
    logs,
    /** Paths the mod read. */
    reads,
    /** A pane the engine kept across a reload of the mod. */
    hold: (id: string) => panes.set(id, { id, title: id, isShown: true, isFocused: false, isPlaced: true }),
    /** A value the mod stored before this draw. */
    seed: (key: string, value: unknown) => values.set(`sidebar/${key}/`, { value, version: 1 }),
    seat: () => values.get('sidebar/seat/')?.value,
    writes: () => values.get('sidebar/seat/')?.version ?? 0,
  }
}

/** The home folder `~` stands for. */
export const HOME = '/home/me'

export const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

/** The host's pane as a surface asks for it, at a body size and seat. */
export const pane = (bodyColumns: number, bodyRows: number, placement: 'dock' | 'inline' | 'widget' | 'full' = 'dock') =>
  ({
    plugin: 'sidebar',
    component: 'Pane',
    requestId: 'sidebar',
    surface: 'terminal',
    props: { title: 'Sidebar', isFocused: false, bodyColumns, placement, scroll: { offset: 0, bodyRows }, view: {} },
  }) as const

/** `/sidebar <args>` as the person's Enter raises it. */
export const typed = (args = '') =>
  ({ command: 'sidebar', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } }) as const
