import type { ReactNode } from "react"
import { useReactFlow } from "@xyflow/react"
import { Maximize, Minus, Plus } from "lucide-react"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import type { Strings } from "@/i18n"
import { cn } from "@/lib/utils"
import { easeOut, ZOOM_MS } from "./camera"
import { useMedia } from "./use-media"

interface Props {
  t: Strings
  narrow: boolean
  panelOpen: boolean
  onFit?: () => void
  leading?: ReactNode
  children?: ReactNode
}

export function CanvasToolbar({
  t,
  narrow,
  panelOpen,
  onFit,
  leading,
  children,
}: Props) {
  const flow = useReactFlow()
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)")
  const zoomBy = {
    duration: reducedMotion ? 0 : ZOOM_MS,
    ease: easeOut,
    interpolate: "linear" as const,
  }
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 z-10 flex flex-wrap items-center justify-center gap-m px-l",
        panelOpen && narrow
          ? "bottom-[calc(52dvh+var(--space-xl))]"
          : "bottom-(--space-xl)",
        panelOpen && !narrow && "right-[calc(var(--panel-w)+24px)]"
      )}
    >
      {leading}
      <Bubble
        variant="outline"
        className="pointer-events-auto max-w-full *:data-[slot=bubble-content]:bg-card"
      >
        <BubbleContent
          role="group"
          aria-label={t.canvasControls}
          className="flex items-center gap-xxs overflow-visible rounded-full px-s py-xxs shadow-md"
        >
          {onFit && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.zoomOut}
                title={t.zoomOut}
                onClick={() => void flow.zoomOut(zoomBy)}
              >
                <Minus />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.zoomIn}
                title={t.zoomIn}
                onClick={() => void flow.zoomIn(zoomBy)}
              >
                <Plus />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.fitView}
                title={t.fitView}
                onClick={onFit}
              >
                <Maximize />
              </Button>
              {children && (
                <Separator
                  aria-hidden
                  orientation="vertical"
                  className="mx-xs my-1.5"
                />
              )}
            </>
          )}
          {children}
        </BubbleContent>
      </Bubble>
    </div>
  )
}
