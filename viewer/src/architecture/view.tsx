import * as React from "react"
import { Layers2 } from "lucide-react"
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
  WALK_ZOOM,
  overviewViewport,
  panelWidth,
  readingArea,
} from "@/canvas/camera"
import { useMedia } from "@/canvas/use-media"
import { usePresence } from "@/canvas/presence"
import { CanvasToolbar } from "@/canvas/toolbar"
import { singleLineWidth, wrappedHeight } from "@/canvas/text-size"
import { useGraphicalTheme } from "@/components/graphical"
import { largeMotionCurve } from "@/components/graphical/lib/theme-model"
import { motionDuration } from "@/components/graphical/lib/theme-motion"
import { STRINGS } from "@/i18n"
import type { Model } from "@/model"
import type { CodeArchitecture, ModuleDependency } from "@/types"
import { crossingMasks } from "./crossings"
import { ModuleDetails } from "./details"
import { architectureDrawing } from "./drawing"
import { DependencyMarkers, EDGES, NODES, Pick } from "./nodes"
import "./architecture.css"

type SystemNode = Node<
  { name: string; count: string; isSystem: boolean },
  "systemHeading"
>
type GroupNode = Node<
  {
    id: string
    name: string
    headerHeight: number
    moduleIds: string[]
    pigment: string
  },
  "architectureGroup"
>

// The same subsystem keeps its color when the diagram reorders on a narrow screen.
const GROUP_PIGMENTS = [
  "var(--color-2)",
  "var(--color-4)",
  "var(--color-3)",
  "var(--neutral-5)",
]

function SystemHeading({ data }: NodeProps<SystemNode>) {
  return (
    <div className="pointer-events-none flex h-full items-end pb-l">
      <div className="flex w-full items-baseline justify-between gap-l border-b border-line pb-l">
        <h1
          data-architecture-system={data.isSystem ? "" : undefined}
          className="min-w-0 font-display text-display-xxs font-heavy [overflow-wrap:anywhere] text-ink"
        >
          {data.name}
        </h1>
        <span className="shrink-0 text-body-s font-regular text-ink-3 tabular-nums">
          {data.count}
        </span>
      </div>
    </div>
  )
}

function Group({ data }: NodeProps<GroupNode>) {
  return (
    <div
      data-architecture-subsystem={data.id}
      role="group"
      aria-label={data.name}
      aria-owns={data.moduleIds.join(" ")}
      className="architecture-region pointer-events-none flex h-full w-full flex-col"
      style={{ "--region-pigment": data.pigment } as React.CSSProperties}
    >
      <div
        className="flex shrink-0 items-center gap-m"
        style={{ height: data.headerHeight - 12 }}
      >
        <Layers2
          aria-hidden
          className="architecture-region-mark size-5 shrink-0"
        />
        <h2 className="min-w-0 font-display text-body-l font-medium [overflow-wrap:anywhere] text-ink">
          {data.name}
        </h2>
      </div>
      <div
        aria-hidden
        className="architecture-region-surface min-h-0 flex-1 corner-m"
      />
    </div>
  )
}

const TYPES = {
  ...NODES,
  systemHeading: SystemHeading,
  architectureGroup: Group,
}

function Diagram({
  architecture,
  model,
}: {
  architecture: CodeArchitecture
  model: Model
}) {
  const t = STRINGS[model.lang]
  const [selected, setSelected] = React.useState("")
  const [hoveredEdge, setHoveredEdge] = React.useState<ModuleDependency | null>(
    null
  )
  const [focusedEdge, setFocusedEdge] = React.useState<ModuleDependency | null>(
    null
  )
  const canHover = useMedia("(any-hover: hover)")
  const lastCard = React.useRef<HTMLElement | null>(null)
  const surface = React.useRef<HTMLDivElement>(null)
  const flow = useReactFlow()
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const narrow = useMedia("(max-width: 767px)")
  const phone = useMedia("(max-width: 699px)")
  const compact = useMedia("(max-width: 1099px)")
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)")
  const { document: theme } = useGraphicalTheme()
  const motion = reducedMotion
    ? 0
    : motionDuration(largeMotionCurve(theme.theme.animation))
  const module = architecture.modules.find((m) => m.id === selected)
  const panel = usePresence(module, motion > 0)
  const overview = React.useMemo(
    () => architectureDrawing(architecture, phone, compact),
    [architecture, phone, compact]
  )
  const paneWidth = readingArea(
    { width, height, headline: 0, narrow },
    false
  ).width
  const fold =
    !phone &&
    narrow &&
    width > 0 &&
    overview.groups.length > 0 &&
    overview.width * WALK_ZOOM > paneWidth
  const stacked = phone || fold
  const drawing = React.useMemo(
    () => (fold ? architectureDrawing(architecture, true) : overview),
    [architecture, fold, overview]
  )
  const edges = React.useMemo(() => {
    const masks = architecture.system ? crossingMasks(drawing.edges) : null
    return drawing.edges.map((edge) => ({
      ...edge,
      data: { ...edge.data, crossingMask: masks?.get(edge.id) },
      ariaRole: "img" as const,
      domAttributes: {
        // React Flow disables pointer events on read-only edges by default.
        style: { pointerEvents: "visibleStroke" as const },
        "data-source-module": edge.data.dependency.source,
        "data-target-module": edge.data.dependency.target,
        onFocus: () => {
          setHoveredEdge(null)
          setFocusedEdge(edge.data.dependency)
        },
        onBlur: () => setFocusedEdge(null),
      },
    }))
  }, [architecture.system, drawing])
  const title = architecture.system?.name ?? t.moduleDependencies
  const titleX = drawing.groups[0]?.x ?? 6
  const groupRight = drawing.groups.reduce(
    (right, g) => Math.max(right, g.x + g.width),
    titleX
  )
  // In a stacked map the heading can use the space above the dependency tracks.
  const headingRight =
    stacked || !drawing.groups.length
      ? drawing.left + drawing.width
      : groupRight
  const titleWidth = Math.min(
    Math.max(220, headingRight - titleX),
    stacked ? Math.max(220, width - 48) : Math.max(960, width - 72)
  )
  const count = architecture.subsystems
    ? t.subsystemCount(architecture.subsystems.length)
    : t.codeModuleCount(architecture.modules.length)
  const titleHeight =
    wrappedHeight(
      title,
      titleWidth - singleLineWidth(count, "body-s") - 16,
      "display-xxs"
    ) + 40
  const bounds = React.useMemo(
    () => ({
      x: drawing.left,
      y: drawing.top - titleHeight,
      width: Math.max(titleX + titleWidth - drawing.left, drawing.width),
      height: drawing.height + titleHeight,
    }),
    [drawing, titleHeight, titleWidth, titleX]
  )
  const nodes = React.useMemo(() => {
    const titleNode: SystemNode = {
      id: "system-heading",
      type: "systemHeading",
      position: {
        x: titleX,
        y: bounds.y,
      },
      width: titleWidth,
      height: titleHeight,
      draggable: false,
      selectable: false,
      focusable: false,
      data: {
        name: title,
        count,
        isSystem: !!architecture.system,
      },
    }
    const pigments = new Map(
      architecture.subsystems?.map((group, i) => [
        group.id,
        GROUP_PIGMENTS[i % GROUP_PIGMENTS.length],
      ])
    )
    const groups: GroupNode[] = drawing.groups.map((group, index) => ({
      id: `subsystem-${index}`,
      type: "architectureGroup",
      position: { x: group.x, y: group.y },
      width: group.width,
      height: group.height,
      zIndex: -1,
      style: { pointerEvents: "none" },
      draggable: false,
      selectable: false,
      focusable: false,
      data: {
        ...group,
        pigment: pigments.get(group.id)!,
        moduleIds: drawing.nodes
          .filter((n) => n.data.module.subsystem === group.id)
          .map((n) => `architecture-card-${n.id}`),
      },
    }))
    return [titleNode, ...groups, ...drawing.nodes]
  }, [
    architecture,
    drawing,
    title,
    titleWidth,
    titleHeight,
    titleX,
    bounds,
    count,
  ])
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
        bounds,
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
    [drawing, flow, bounds, screen, width, height, selected]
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
        <Pick.Provider
          value={{
            selected,
            select,
            traced: selected ? null : (hoveredEdge ?? focusedEdge),
          }}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={TYPES}
            edgeTypes={EDGES}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={!module}
            onEdgeMouseEnter={
              canHover
                ? (_, edge) => setHoveredEdge(edge.data.dependency)
                : undefined
            }
            onEdgeMouseLeave={() => setHoveredEdge(null)}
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
          t={t}
          close={close}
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
