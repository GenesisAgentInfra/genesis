import type { ReactNode } from "react"
import { Card, CardHeader } from "@/components/ui/card"
import { cn } from "@/lib/utils"

export function MapGroupCount({
  count,
  emphasized,
}: {
  count: string
  emphasized?: boolean
}) {
  return (
    <span
      data-map-group-count=""
      className={cn(
        "shrink-0 corner-s px-s text-body-s font-medium tabular-nums",
        emphasized ? "bg-ink/[0.07] text-ink-2" : "bg-ink/[0.05] text-ink-3"
      )}
    >
      {count}
    </span>
  )
}

export function MapGroupHeading({
  title,
  count,
  stacked,
  emphasized,
}: {
  title: string
  count: string
  stacked?: boolean
  emphasized?: boolean
}) {
  return (
    <>
      <h2
        className={cn(
          "min-w-0 font-display text-body-xl font-medium [overflow-wrap:anywhere] text-ink",
          stacked && "basis-full"
        )}
      >
        {title}
      </h2>
      <MapGroupCount count={count} emphasized={emphasized} />
    </>
  )
}

/** The quiet surface behind a group of connected cards on the map. */
export function MapGroupSurface({
  height,
  tone,
  away,
  children,
}: {
  height: number
  tone?: string
  away?: boolean
  children: ReactNode
}) {
  return (
    <Card
      data-tone={tone}
      className={cn(
        "pointer-events-none h-full w-full gap-0 rounded-3xl bg-(--flow) py-0 shadow-none ring-0 transition-opacity duration-160",
        away && "opacity-85"
      )}
    >
      <CardHeader className="flex shrink-0 items-center" style={{ height }}>
        {children}
      </CardHeader>
    </Card>
  )
}
