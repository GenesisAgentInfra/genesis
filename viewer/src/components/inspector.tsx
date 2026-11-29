import type { ComponentProps, ReactNode, Ref } from "react"
import { X } from "lucide-react"
import githubMarkDark from "@/assets/github-mark-dark.svg"
import githubMarkLight from "@/assets/github-mark-light.svg"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardHeader, CardTitle } from "@/components/ui/card"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { Strings } from "@/i18n"
import { cn } from "@/lib/utils"
import type { sourceLinkOf } from "@/presentation"

/** A floating card on wide screens and a bottom sheet on narrow screens. */
export function FloatingPanel({
  narrow,
  leaving,
  onExited,
  children,
  ...props
}: ComponentProps<"aside"> & {
  narrow: boolean
  leaving?: boolean
  onExited?: () => void
}) {
  return (
    <aside
      data-panel
      {...props}
      inert={leaving}
      onAnimationEnd={(event) => {
        if (
          leaving &&
          event.animationName === "panel-out" &&
          event.target === event.currentTarget
        )
          onExited?.()
      }}
      className={cn(
        "absolute z-20",
        narrow
          ? "inset-x-2 bottom-2 h-[52dvh] [--panel-from:0_var(--space-xxl)]"
          : "top-[calc(var(--viewer-bar-height)+var(--space-xl))] right-4 max-h-[calc(100%-var(--viewer-bar-height)-var(--space-xl)*2)] w-(--panel-w) [--panel-from:var(--space-xl)_0]",
        leaving ? "panel-out" : "panel-in"
      )}
    >
      {children}
    </aside>
  )
}

export function InspectorCard({
  title,
  titleId,
  headingRef,
  icon,
  badge,
  source,
  onClose,
  t,
  children,
}: {
  title: string
  titleId?: string
  headingRef?: Ref<HTMLHeadingElement>
  icon?: ReactNode
  badge?: ReactNode
  source?: ReturnType<typeof sourceLinkOf>
  onClose: () => void
  t: Strings
  children: ReactNode
}) {
  const sourceLabel = source?.exact ? t.githubCode : t.githubCommitted
  return (
    <Card className="h-full max-h-[inherit] min-h-0 gap-0 py-0">
      <CardHeader className="shrink-0 gap-m px-xxl pt-xxl pb-l">
        <div className="flex min-w-0 items-start gap-l">
          {icon}
          <CardTitle className="flex min-w-0 flex-1 flex-wrap items-center gap-x-m gap-y-xs">
            <h2
              id={titleId}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="min-w-0 text-body-l [overflow-wrap:anywhere] outline-none"
            >
              {title}
            </h2>
            {badge}
          </CardTitle>
        </div>
        <CardAction className="-mt-xxs -mr-xs flex items-center">
          {source && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <a
                    aria-label={sourceLabel}
                    className={buttonVariants({
                      variant: "ghost",
                      size: "icon-sm",
                    })}
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                <img
                  src={githubMarkDark}
                  alt=""
                  className="size-4 object-contain dark:hidden"
                />
                <img
                  src={githubMarkLight}
                  alt=""
                  className="hidden size-4 object-contain dark:block"
                />
              </TooltipTrigger>
              <TooltipContent side="bottom">{sourceLabel}</TooltipContent>
            </Tooltip>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label={t.close}
          >
            <X />
          </Button>
        </CardAction>
      </CardHeader>
      {children}
    </Card>
  )
}

export function InspectorBody({ children }: { children: ReactNode }) {
  return (
    <ScrollArea className="flex min-h-0 flex-auto flex-col *:data-[slot=scroll-area-viewport]:h-auto *:data-[slot=scroll-area-viewport]:min-h-0 *:data-[slot=scroll-area-viewport]:flex-auto">
      <div className="min-w-0 p-xxl">{children}</div>
    </ScrollArea>
  )
}
