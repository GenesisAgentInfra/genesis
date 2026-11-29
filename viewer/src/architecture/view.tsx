import * as React from "react"
import {
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import {
  MAX_ZOOM,
  overviewViewport,
  panelWidth,
  readingArea,
} from "@/canvas/camera"
import { useMedia } from "@/canvas/use-media"
import { usePresence } from "@/canvas/presence"
import { CanvasToolbar } from "@/canvas/toolbar"
import { wrappedHeight } from "@/canvas/text-size"
import { useGraphicalTheme } from "@/components/graphical"
import { largeMotionCurve } from "@/components/graphical/lib/theme-model"
import { motionDuration } from "@/components/graphical/lib/theme-motion"
import { MapGroupHeading, MapGroupSurface } from "@/components/map-group"
import { CardTitle } from "@/components/ui/card"
import { STRINGS } from "@/i18n"
import type { Model } from "@/model"
import type { CodeArchitecture } from "@/types"
import { ModuleDetails } from "./details"
import { architectureDrawing } from "./drawing"
import { DependencyMarkers, EDGES, NODES, Pick } from "./nodes"

type GroupNode = Node<
  { title: string; count: string; legend: string; headHeight: number },
  "architectureGroup"
>
const TITLE_HEIGHT = 46

function Group({ data }: NodeProps<GroupNode>) {
  return (
    <div className="pointer-events-none flex h-full w-full flex-col">
      <div
        className="flex shrink-0 items-end gap-m pb-m"
        style={{ height: TITLE_HEIGHT }}
      >
        <MapGroupHeading title={data.title} count={data.count} />
      </div>
      <div className="min-h-0 flex-1">
        <MapGroupSurface height={data.headHeight}>
          <CardTitle className="min-w-0 text-body-m font-medium [overflow-wrap:anywhere] text-ink">
            {data.legend}
          </CardTitle>
        </MapGroupSurface>
      </div>
    </div>
  )
}
const TYPES = { ...NODES, architectureGroup: Group }

function Diagram({
  architecture,
  model,
}: {
  architecture: CodeArchitecture
  model: Model
}) {
  const t = STRINGS[model.lang]
  const [selected, setSelected] = React.useState("")
  const lastCard = React.useRef<HTMLElement | null>(null)
  const surface = React.useRef<HTMLDivElement>(null)
  const flow = useReactFlow()
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const narrow = useMedia("(max-width: 767px)")
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)")
  const { document: theme } = useGraphicalTheme()
  const motion = reducedMotion
    ? 0
    : motionDuration(largeMotionCurve(theme.theme.animation))
  const module = architecture.modules.find((m) => m.id === selected)
  const panel = usePresence(module, motion > 0)
  const drawing = React.useMemo(
    () => architectureDrawing(architecture),
    [architecture]
  )
  const group = React.useMemo((): GroupNode & {
    width: number
    height: number
  } => {
    const w = Math.max(280, drawing.width)
    const headHeight = Math.max(
      48,
      wrappedHeight(t.architectureLegend, w - 48) + 22
    )
    const top = TITLE_HEIGHT + headHeight
    return {
      id: "architecture-group",
      type: "architectureGroup",
      position: { x: 0, y: -top },
      width: w,
      height: drawing.height + top,
      zIndex: -1,
      style: { pointerEvents: "none" },
      selectable: false,
      focusable: false,
      draggable: false,
      data: {
        title: t.moduleDependencies,
        count: t.codeModuleCount(architecture.modules.length),
        legend: t.architectureLegend,
        headHeight,
      },
    }
  }, [architecture.modules.length, drawing, t])
  const nodes = React.useMemo(() => [group, ...drawing.nodes], [drawing, group])
  const screen = React.useMemo(
    () => ({ width, height, headline: 0, narrow }),
    [width, height, narrow]
  )
  const area = readingArea(screen, Boolean(module))
  const framed = React.useCallback(
    (all: boolean) => {
      if (!width || !height) return
      const anchor = drawing.nodes.find((n) => n.data.module.id === selected)
      const view = overviewViewport(
        { ...group.position, width: group.width, height: group.height },
        { screen, panel: Boolean(anchor) },
        anchor && {
          ...anchor.position,
          width: anchor.width,
          height: anchor.height,
        },
        all
      )
      void flow.setViewport(view)
    },
    [drawing, flow, group, screen, width, height, selected]
  )
  React.useLayoutEffect(() => {
    framed(false)
  }, [framed])
  function close() {
    setSelected("")
    lastCard.current?.focus({ preventScroll: true })
  }
  function select(id: string) {
    lastCard.current =
      surface.current?.querySelector<HTMLElement>(
        `[data-architecture-module="${CSS.escape(id)}"]`
      ) ?? null
    setSelected(id)
  }
  return (
    <div
      ref={surface}
      data-architecture-diagram
      className="map-grid relative h-full w-full overflow-hidden bg-canvas"
      style={
        {
          "--panel-w": `${panelWidth(width)}px`,
          "--viewer-bar-height": "0px",
        } as React.CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key === "Escape" && selected) close()
      }}
    >
      <DependencyMarkers />
      <div
        className="absolute inset-0"
        style={
          narrow
            ? undefined
            : {
                clipPath: `inset(${Math.max(0, area.y - 12)}px ${Math.max(0, width - area.x - area.width - 12)}px 0 0)`,
              }
        }
      >
        <Pick.Provider value={{ selected, select }}>
          <ReactFlow
            nodes={nodes}
            edges={drawing.edges}
            nodeTypes={TYPES}
            edgeTypes={EDGES}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnScroll
            zoomOnScroll={false}
            zoomOnDoubleClick={false}
            minZoom={0.05}
            maxZoom={MAX_ZOOM}
            onPaneClick={module ? close : undefined}
          />
        </Pick.Provider>
      </div>
      <CanvasToolbar
        t={t}
        narrow={narrow}
        panelOpen={Boolean(module)}
        onFit={() => framed(true)}
      />
      {panel.shown && (
        <ModuleDetails
          key={panel.shown.id}
          narrow={narrow}
          module={panel.shown}
          leaving={panel.leaving}
          onExited={panel.done}
          architecture={architecture}
          model={model}
          t={t}
          close={close}
          select={select}
        />
      )}
    </div>
  )
}

export function ArchitectureView(props: {
  architecture: CodeArchitecture
  model: Model
}) {
  return (
    <ReactFlowProvider>
      <Diagram {...props} />
    </ReactFlowProvider>
  )
}
