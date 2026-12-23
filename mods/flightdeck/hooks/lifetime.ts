// How long what a call, a press or a command began may still write (V36). Pure memory, no engine.

/** Whether nothing was reset since this was handed out: asked again at each write, after every await. */
export type Live = () => boolean

export type Lifetime = {
  /** Taken before the first await of whatever is starting. */
  begin(): Live
  /** A reset: everything begun before it writes no more. Called before the reset's own first write. */
  end(): void
}

export const lifetime = (): Lifetime => {
  let resets = 0
  return {
    begin: () => {
      const at = resets
      return () => at === resets
    },
    end: () => {
      resets += 1
    },
  }
}
