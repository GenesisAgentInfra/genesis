import * as React from "react"
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react"
import { Box, FileCode2, Maximize, Minus, Plus } from "lucide-react"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Button } from "@/components/ui/button"
import { orthogonal } from "@/canvas/path"
import { STRINGS } from "@/i18n"
import { cn } from "@/lib/utils"
import type { Model } from "@/model"
import type { CodeArchitecture } from "@/types"
import { ModuleDetails } from "./details"
import {
  architectureDrawing,
  type ModuleNode,
  type DependencyEdge,
} from "./drawing"

const Pick = React.createContext<{
  selected: string
  select: (id: string) => void
}>({ selected: "", select: () => {} })

function ModuleCard({ data, width, height }: NodeProps<ModuleNode>) {
  const { selected, select } = React.useContext(Pick)
  const { module } = data
  const anchor = module.evidence[0]
  return (
    <>
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <button
        data-architecture-module={module.id}
        type="button"
        aria-pressed={selected === module.id}
        onClick={() => select(module.id)}
        style={{ width, height }}
        className={cn(
          "nodrag nopan pointer-events-auto flex cursor-pointer flex-col justify-center gap-s corner-l bg-card px-4 py-3 text-left text-ink shadow-md ring-1 ring-line outline-offset-4 hover:ring-edge-strong focus-visible:outline-2 focus-visible:outline-select",
          selected === module.id && "ring-2 ring-select"
        )}
      >
        <span className="flex w-full items-start gap-s">
          <Box aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <span className="text-body-m font-medium wrap-anywhere">
            {module.name}
          </span>
        </span>
        <span className="text-body-s wrap-anywhere text-ink-2">
          {module.responsibility}
        </span>
        {anchor && (
          <span
            title={`${anchor.path}:${anchor.start_line}`}
            className="flex w-full min-w-0 items-center gap-xs font-data text-body-s text-ink-3"
          >
            <FileCode2 aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{anchor.path.split("/").at(-1)}</span>
            <span className="-ml-xs shrink-0">:{anchor.start_line}</span>
          </span>
        )}
      </button>
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
    </>
  )
}

function Dependency({ data }: EdgeProps<DependencyEdge>) {
  const { selected } = React.useContext(Pick)
  if (!data) return null
  const { dependency, x, y, points, width } = data
  const active =
    dependency.source === selected || dependency.target === selected
  const dim = selected && !active
  return (
    <>
      <BaseEdge
        path={orthogonal(points)}
        markerEnd={
          active ? "url(#dependency-active)" : "url(#dependency-arrow)"
        }
        style={{
          stroke: active ? "var(--select)" : "var(--edge-strong)",
          opacity: dim ? 0.36 : 1,
          strokeWidth: active ? 2 : 1.5,
        }}
      />
      <EdgeLabelRenderer>
        <span
          aria-hidden
          data-dependency-label
          className={cn(
            "pointer-events-none absolute corner-m bg-canvas px-1.5 py-1 text-center text-body-s wrap-anywhere text-ink-2",
            active && "font-medium text-ink"
          )}
          style={{
            width,
            transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
            opacity: dim ? 0.55 : 1,
          }}
        >
          {dependency.label}
        </span>
      </EdgeLabelRenderer>
    </>
  )
}

const NODES = { codeModule: ModuleCard }
const EDGES = { dependency: Dependency }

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
  const module = architecture.modules.find((m) => m.id === selected)
  const narrow = window.matchMedia("(max-width: 767px)").matches
  const drawing = React.useMemo(
    () => architectureDrawing(architecture, narrow),
    [architecture, narrow]
  )
  const framed = React.useCallback(
    (full: boolean) => {
      if (!width || !height) return
      const heading = 40
      const available = Math.max(1, height - 68 - heading)
      const fit = Math.min(
        1,
        (width - 24) / drawing.width,
        available / drawing.height
      )
      const zoom = Math.max(full ? 0.05 : 0.8, fit)
      const anchor =
        drawing.nodes.find((n) => n.data.module.id === selected) ??
        drawing.nodes[0]
      // When the full drawing would make labels illegible, start at the first module.
      const left = Math.min(12, width - drawing.width * zoom - 12)
      const top = Math.min(12, available - drawing.height * zoom - 12)
      const x =
        drawing.width * zoom < width
          ? (width - drawing.width * zoom) / 2
          : Math.max(
              left,
              Math.min(
                12,
                width / 2 - (anchor.position.x + anchor.width / 2) * zoom
              )
            )
      const y =
        drawing.height * zoom < available
          ? (available - drawing.height * zoom) / 2
          : Math.max(
              top,
              Math.min(
                12,
                available / 2 - (anchor.position.y + anchor.height / 2) * zoom
              )
            )
      void flow.setViewport({ x, y: y + heading, zoom })
    },
    [drawing, flow, width, height, selected]
  )
  React.useLayoutEffect(() => {
    framed(false)
  }, [framed])
  function close() {
    setSelected("")
    lastCard.current?.focus({ preventScroll: true })
  }
  function select(id: string) {
    const card = surface.current?.querySelector<HTMLElement>(
      `[data-architecture-module="${CSS.escape(id)}"]`
    )
    lastCard.current = card ?? null
    setSelected(id)
  }
  return (
    <div
      data-architecture-diagram
      className="flex h-full min-h-0 flex-col md:flex-row"
      onKeyDown={(event) => {
        if (event.key === "Escape" && selected) close()
      }}
    >
      <div
        ref={surface}
        className="map-grid relative min-h-0 min-w-0 flex-1 bg-canvas"
      >
        <p className="top-m left-m pointer-events-none absolute z-10 max-w-[calc(100%-2rem)] corner-m bg-canvas px-s py-xs text-body-s text-ink-2">
          {t.architectureLegend}
        </p>
        <Pick.Provider value={{ selected, select }}>
          <ReactFlow
            nodes={drawing.nodes}
            edges={drawing.edges}
            nodeTypes={NODES}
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
            maxZoom={2}
            onPaneClick={selected ? close : undefined}
          >
            <svg aria-hidden className="pointer-events-none absolute size-0">
              <defs>
                {[
                  ["dependency-arrow", "var(--edge-strong)"],
                  ["dependency-active", "var(--select)"],
                ].map(([id, color]) => (
                  <marker
                    key={id}
                    id={id}
                    markerWidth="11"
                    markerHeight="11"
                    viewBox="0 0 10 10"
                    refX="9.5"
                    refY="5"
                    orient="auto"
                    markerUnits="userSpaceOnUse"
                  >
                    <path d="M0 0.5 L9.5 5 L0 9.5 Z" fill={color} />
                  </marker>
                ))}
              </defs>
            </svg>
          </ReactFlow>
        </Pick.Provider>
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <Bubble
            variant="outline"
            className="pointer-events-auto *:data-[slot=bubble-content]:bg-card"
          >
            <BubbleContent className="flex items-center gap-xxs rounded-full px-s py-xxs shadow-md">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.zoomOut}
                onClick={() => void flow.zoomOut()}
              >
                <Minus />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.zoomIn}
                onClick={() => void flow.zoomIn()}
              >
                <Plus />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.fitView}
                onClick={() => framed(true)}
              >
                <Maximize />
              </Button>
            </BubbleContent>
          </Bubble>
        </div>
      </div>
      {module && (
        <ModuleDetails
          key={module.id}
          architecture={architecture}
          module={module}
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
