import * as React from "react"

/**
 * What is on show, kept while it leaves: when the value goes, the last one stays, marked
 * as leaving, until `done` is called at the end of its exit. Without an exit to wait for
 * (`animate` false) it goes at once.
 */
export function usePresence<T>(value: T | undefined, animate: boolean) {
  const [last, setLast] = React.useState(value)
  if (value !== undefined && value !== last) setLast(value)
  if (value === undefined && last !== undefined && !animate) setLast(undefined)
  const done = React.useCallback(() => setLast(undefined), [])
  return {
    shown: value ?? (animate ? last : undefined),
    leaving: value === undefined && last !== undefined && animate,
    done,
  }
}
