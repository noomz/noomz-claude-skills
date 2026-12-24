// A running agent's clock, ticking on the surface's frame clock so the pane need not redraw.
// `since` and `now` come from the hooks module's $.clock; between redraws it adds its own ticks.
import type { ClientModule } from 'claude-code'

type Props = { since: number; now: number; endAt: number | null; color: string }
type Ref = { since: number; base: number; ticks: number; lastNow: number; stop: () => void }
type State = { ref: Ref }

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

const Elapsed: ClientModule<Props, State> = (props, surface) => {
  const { Text } = surface.elements
  const ref = surface.state?.ref ?? { since: props.since, base: 0, ticks: 0, lastNow: -1, stop: () => {} }
  if (props.now !== ref.lastNow) {
    // A fresh reading from the hooks module: the count and its timer both restart from it. A timer left on its old
    // phase would tick too soon after the reading, and the next one would step the clock back (B61). A reading can
    // arrive just after the tick it was taken before, so the same worker's clock keeps the second it already shows.
    ref.lastNow = props.now
    const read = (props.endAt ?? props.now) - props.since
    const shown = props.since === ref.since && props.endAt === null ? Math.floor((ref.base + ref.ticks * 1000) / 1000) * 1000 : read
    ref.since = props.since
    ref.base = Math.max(read, shown)
    ref.ticks = 0
    ref.stop()
    ref.stop =
      props.endAt !== null
        ? () => {}
        : surface.every(1000, () => {
            ref.ticks += 1
            surface.setState({ ref })
          })
  }
  if (surface.state === undefined) surface.setState({ ref })
  return <Text color={props.color}>{fmt(ref.base + ref.ticks * 1000)}</Text>
}

export default Elapsed
