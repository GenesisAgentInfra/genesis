import type { ComponentProps, ReactNode } from "react"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"

/** The same surface for a step or module, including its compact single-row form. */
export function NodeCard({
  compact,
  quiet,
  className,
  ...props
}: ComponentProps<typeof Card> & {
  compact?: boolean
  quiet?: boolean
}) {
  return (
    <Card
      size="sm"
      {...props}
      className={cn(
        "relative gap-0 overflow-visible border border-line ring-0",
        "transition-[box-shadow,border-color,background-color] [transition-delay:var(--lit-delay)] duration-(--motion-duration) ease-(--motion-easing)",
        !quiet && "hover:shadow-[var(--shadow-node)]",
        "shadow-none",
        compact && "h-full flex-row items-center gap-m corner-m px-l py-s",
        className
      )}
    />
  )
}

export function CompactNodeTitle({
  icon,
  title,
  className,
}: {
  icon: ReactNode
  title: string
  className?: string
}) {
  return (
    <div className="flex min-w-0 items-center gap-m">
      {icon}
      <span
        title={title}
        className={cn(
          "min-w-0 text-body-m font-medium [overflow-wrap:anywhere] text-ink",
          className
        )}
      >
        {title}
      </span>
    </div>
  )
}
