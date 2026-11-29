import * as React from "react"

/** Whether a media query holds, kept up to date. */
export function useMedia(query: string) {
  const [holds, setHolds] = React.useState(
    () => window.matchMedia(query).matches
  )
  React.useEffect(() => {
    const list = window.matchMedia(query)
    const update = () => setHolds(list.matches)
    update()
    list.addEventListener("change", update)
    return () => list.removeEventListener("change", update)
  }, [query])
  return holds
}
