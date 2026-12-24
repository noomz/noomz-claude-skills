// A running agent's clock, ticking on the surface's frame clock so the pane need not redraw.
// `since` and `now` come from the hooks module's $.clock; between redraws it adds its own ticks.
import type { ClientModule } from 'claude-code'

type Props = { since: number; now: number; endAt: number | null; color: string }
type Ref = { since: number; base: number; ticks: number; lastNow: number; isRunning: boolean }
type State = { ref: Ref }

const RESYNC_MS = 1500

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

const Elapsed: ClientModule<Props, State> = (props, surface) => {
  const { Text } = surface.elements
  const ref = surface.state?.ref ?? { since: props.since, base: 0, ticks: 0, lastNow: -1, isRunning: true }
  const isFirst = surface.state === undefined
  if (props.now !== ref.lastNow) {
    // A fresh reading from the hooks module. Redraws land between two ticks, so a live clock keeps its own
    // count: taking the reading would step it back or skip a second (B61). A tick is up to a second old, and may come
    // late, so only a clock further off than that takes it. A row's clock can pass to another worker, whose start differs.
    ref.lastNow = props.now
    const read = (props.endAt ?? props.now) - props.since
    if (isFirst || props.endAt !== null || props.since !== ref.since || Math.abs(read - (ref.base + ref.ticks * 1000)) >= RESYNC_MS) {
      ref.since = props.since
      ref.base = read
      ref.ticks = 0
    }
  }
  ref.isRunning = props.endAt === null
  if (isFirst) {
    surface.setState({ ref })
    surface.every(1000, () => {
      if (ref.isRunning) {
        ref.ticks += 1
        surface.setState({ ref })
      }
    })
  }
  return <Text color={props.color}>{fmt(ref.base + ref.ticks * 1000)}</Text>
}

export default Elapsed
