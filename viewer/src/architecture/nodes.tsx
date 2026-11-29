import * as React from "react"
import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react"
import { Box } from "lucide-react"
import { DiagramLine, DiagramMarkers } from "@/canvas/flow-edge"
import { CompactNodeTitle, NodeCard } from "@/canvas/node-card"
import { KindTile } from "@/canvas/step-node"
import { cn } from "@/lib/utils"
import type { DependencyEdge, ModuleNode } from "./drawing"

import type { ModuleDependency } from "@/types"
import type { CrossingMask } from "./crossings"
import type { ModulePort } from "./subsystems"

export const Pick = React.createContext<{
  selected: string
  traced: ModuleDependency | null
  select: (id: string) => void
}>({
  selected: "",
  traced: null,
  select: () => {},
})

export function ModuleTile({
  small,
  className,
}: {
  small?: boolean
  className?: string
}) {
  return (
    <KindTile kind="action" icon={Box} small={small} className={className} />
  )
}

const face = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
}

function Port({ port }: { port: ModulePort }) {
  const { id, side, type, offset } = port
  return (
    <Handle
      id={id}
      type={type}
      position={face[side]}
      style={
        side === "left" || side === "right" ? { top: offset } : { left: offset }
      }
      isConnectable={false}
    />
  )
}

function ModuleCard({ id, data }: NodeProps<ModuleNode>) {
  const { selected, select, traced } = React.useContext(Pick)
  const { module, neighbors, ports, width, slot } = data
  const updateHandles = useUpdateNodeInternals()
  React.useLayoutEffect(() => {
    updateHandles(id)
  }, [id, ports, updateHandles])
  const picked = module.id === selected
  const related = traced
    ? module.id === traced.source || module.id === traced.target
    : neighbors.has(selected)
  const quiet = Boolean((selected || traced) && !picked && !related)
  return (
    <div
      className="map-step relative"
      style={
        {
          width,
          height: slot,
          "--step-opacity": quiet ? 0.85 : 1,
        } as React.CSSProperties
      }
    >
      <NodeCard
        compact
        quiet={quiet}
        id={`architecture-card-${id}`}
        data-architecture-module={module.id}
        data-subsystem={module.subsystem}
        role="button"
        tabIndex={0}
        aria-pressed={picked}
        aria-label={module.name}
        aria-description={module.responsibility}
        title={module.responsibility}
        onClick={() => select(module.id)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            select(module.id)
          }
        }}
        className={cn(
          "nodrag nopan pointer-events-auto cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-select",
          related && "border-select/55",
          picked && "ring-select"
        )}
      >
        <CompactNodeTitle
          icon={
            module.subsystem ? null : <ModuleTile small className="size-6" />
          }
          title={module.name}
        />
      </NodeCard>
      {/* The unbordered wrapper is the layout rectangle. The card has an inset border. */}
      {ports.map((port) => (
        <Port key={port.id} port={port} />
      ))}
    </div>
  )
}

const MARKER_PREFIX = "module-"

function Dependency(
  props: EdgeProps<DependencyEdge> & {
    data?: DependencyEdge["data"] & { crossingMask?: CrossingMask }
  }
) {
  const maskId = React.useId()
  const { selected, traced } = React.useContext(Pick)
  const { data } = props
  if (!data) return null
  const outgoing = data.dependency.source === selected
  const incoming = data.dependency.target === selected
  const activeTrace = traced === data.dependency
  const mask = data.crossingMask
  return (
    <>
      {mask && (
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x={mask.x}
            y={mask.y}
            width={mask.width}
            height={mask.height}
          >
            <rect
              x={mask.x}
              y={mask.y}
              width={mask.width}
              height={mask.height}
              fill="white"
            />
            {mask.gaps.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={5} fill="black" />
            ))}
          </mask>
        </defs>
      )}
      <g mask={mask && !activeTrace ? `url(#${maskId})` : undefined}>
        <DiagramLine
          {...props}
          data={{
            ...data,
            label: data.dependency.label,
            exception: false,
            uncertain: false,
          }}
          markerPrefix={MARKER_PREFIX}
          fixedLoopRadius={false}
          look={{
            dark: activeTrace || outgoing || incoming,
            impact: activeTrace || outgoing,
            quiet: traced
              ? !activeTrace
              : Boolean(selected && !outgoing && !incoming),
            away: false,
            dashed: Boolean(data.back),
            entering: false,
            draws: false,
            travels: false,
            start: 0,
            duration: 0,
            key: "module",
          }}
        />
      </g>
    </>
  )
}

export function DependencyMarkers() {
  return <DiagramMarkers prefix={MARKER_PREFIX} />
}

export const NODES = { codeModule: ModuleCard }
export const EDGES = { dependency: Dependency }
