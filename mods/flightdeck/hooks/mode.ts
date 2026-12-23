// The permission mode as last heard, for the pane and for a check it changes under (V32). Pure memory, no engine: a
// hook that runs on while the mode changes still reads the engine's state as it stood before (B36).

export const modeMemory = () => {
  let mode: string | null = null
  let isFromEngine = false
  let events = 0
  return {
    /** Taken when a load begins: an event raised after it is newer than what that load reads. */
    now: () => events,
    /** Null while nothing was heard. */
    mode: () => mode,
    /** The engine's change event. */
    changed(next: string) {
      events += 1
      isFromEngine = true
      mode = next
    },
    /** The engine's state as read by a load begun at `since`. */
    loaded(next: string, since: number) {
      if (events !== since) return
      isFromEngine = true
      mode = next
    },
    /** What a spawn carries or a plan-mode tool means, used only while the engine itself has named no mode; answers whether it was. */
    guessed(next: string) {
      if (isFromEngine) return false
      mode = next
      return true
    },
  }
}

export type ModeMemory = ReturnType<typeof modeMemory>
