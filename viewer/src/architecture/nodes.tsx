import * as React from "react"
import { Handle, Position, type EdgeProps, type NodeProps } from "@xyflow/react"
import { Box } from "lucide-react"
import { DiagramLine, DiagramMarkers } from "@/canvas/flow-edge"
import { CompactNodeTitle, NodeCard } from "@/canvas/node-card"
import { KindTile } from "@/canvas/step-node"
import { cn } from "@/lib/utils"
import { VERTICAL_PORT_INSET } from "./subsystems"
import type { DependencyEdge, ModuleNode } from "./drawing"

export const Pick = React.createContext<{
  selected: string
  select: (id: string) => void
}>({
  selected: "",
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

function ModuleCard({ id, data }: NodeProps<ModuleNode>) {
  const { selected, select } = React.useContext(Pick)
  const { module, neighbors, hasIn, hasOut, width, slot } = data
  const picked = module.id === selected
  const related = neighbors.has(selected)
  const quiet = Boolean(selected && !picked && !related)
  return (
    <div
      className="map-step"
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
        {data.ports
          .filter((port) => port.includes("-"))
          .map((port) => {
            const downward = port === "out-bottom" || port === "in-top"
            return (
              <Handle
                key={port}
                id={port}
                type={port.startsWith("out") ? "source" : "target"}
                position={port.endsWith("top") ? Position.Top : Position.Bottom}
                isConnectable={false}
                style={{
                  left: downward
                    ? VERTICAL_PORT_INSET
                    : width - VERTICAL_PORT_INSET,
                }}
              />
            )
          })}
        {hasIn && (
          <Handle
            type="target"
            position={Position.Left}
            id="in"
            isConnectable={false}
          />
        )}
        <CompactNodeTitle
          icon={<ModuleTile small className="size-6" />}
          title={module.name}
        />
        {hasOut && (
          <Handle
            type="source"
            position={Position.Right}
            id="out"
            isConnectable={false}
          />
        )}
      </NodeCard>
    </div>
  )
}

const MARKER_PREFIX = "module-"

function Dependency(props: EdgeProps<DependencyEdge>) {
  const { selected } = React.useContext(Pick)
  const { data } = props
  if (!data) return null
  const outgoing = data.dependency.source === selected
  const incoming = data.dependency.target === selected
  return (
    <DiagramLine
      {...props}
      data={{
        ...data,
        label: data.dependency.label,
        exception: false,
        uncertain: false,
      }}
      markerPrefix={MARKER_PREFIX}
      look={{
        dark: outgoing || incoming,
        impact: outgoing,
        quiet: Boolean(selected && !outgoing && !incoming),
        away: false,
        dashed: false,
        entering: false,
        draws: false,
        travels: false,
        start: 0,
        duration: 0,
        key: "module",
      }}
    />
  )
}

export function DependencyMarkers() {
  return <DiagramMarkers prefix={MARKER_PREFIX} />
}

export const NODES = { codeModule: ModuleCard }
export const EDGES = { dependency: Dependency }
