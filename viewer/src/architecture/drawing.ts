import type { Node, Edge } from "@xyflow/react"
import {
  arrangeLanes,
  compactCardHeight,
  type FlowEdge,
  type Point,
} from "@/canvas/graph"
import { backEdges } from "@/flow-graph"
import type { CodeArchitecture } from "@/types"
import { subsystemLayout } from "./subsystems"

/** Use the same lanes, ports, label placements and return paths as business steps. */
function flatDrawing(data: CodeArchitecture, span = 1280) {
  const keys = new Map(data.modules.map((module, i) => [module.id, `m${i}`]))
  const neighbors = new Map(
    data.modules.map((module) => [module.id, new Set<string>()])
  )
  const returning = backEdges([...keys.keys()], data.dependencies)
  const inputs = new Set<string>()
  const outputs = new Set<string>()
  const routed: (FlowEdge & {
    dependency: CodeArchitecture["dependencies"][number]
  })[] = []
  for (const [index, dependency] of data.dependencies.entries()) {
    const { source, target, label } = dependency
    const from = keys.get(source),
      to = keys.get(target)
    if (!from || !to) continue
    inputs.add(target)
    outputs.add(source)
    neighbors.get(source)!.add(target)
    neighbors.get(target)!.add(source)
    routed.push({
      dependency,
      id: `d${index}`,
      source: from,
      target: to,
      sourceHandle: "out",
      targetHandle: "in",
      data: {
        label,
        back: returning.has(dependency),
        exception: false,
        uncertain: false,
      },
    })
  }
  const placed = data.modules.map((module) => ({
    id: keys.get(module.id)!,
    position: { x: 0, y: 0 },
    data: {
      module,
      ports: [] as string[],
      neighbors: neighbors.get(module.id)!,
      hasIn: inputs.has(module.id),
      hasOut: outputs.has(module.id),
      width: 0,
      slot: 0,
    },
  }))
  const { w, h } = arrangeLanes(placed, routed, span, {
    nameOf: (d) => d.module.name,
    isStart: (d) => !d.hasIn,
    heightOf: (d) => compactCardHeight(d.module.name, d.width),
  })
  // A return lane can wrap around the first and last column. Keep it within the frame.
  const corners = routed.flatMap((edge) => edge.data?.points ?? [])
  const dx = 16 - Math.min(0, ...corners.map((p) => p.x))
  const dy = 16
  const move = ({ x, y }: Point) => ({ x: x + dx, y: y + dy })
  const nodes = placed.map((node) => ({
    ...node,
    type: "codeModule" as const,
    position: move(node.position),
    width: node.data.width,
    height: node.data.slot,
  }))
  const edges = routed.map((edge) => {
    const d = edge.data!
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: "out",
      targetHandle: "in",
      type: "dependency" as const,
      data: {
        dependency: edge.dependency,
        points: d.points!.map(move),
        labelAt: move(d.labelAt!),
        back: d.back,
      },
    }
  })
  return {
    nodes,
    edges,
    width: dx + Math.max(w, ...corners.map((p) => p.x)) + 16,
    height: h + dy + 16,
  }
}

export function architectureDrawing(data: CodeArchitecture, narrow = false) {
  if (!data.system) {
    const legacy = flatDrawing(data)
    return { ...legacy, groups: [], top: 0 }
  }
  const layout = subsystemLayout(data, narrow)
  const keys = new Map(data.modules.map((module, i) => [module.id, `m${i}`]))
  const ports = new Map(data.modules.map((m) => [m.id, new Set<string>()]))
  for (const edge of layout.routes) {
    ports.get(edge.dependency.source)!.add(edge.sourceHandle)
    ports.get(edge.dependency.target)!.add(edge.targetHandle)
  }
  const nodes = data.modules.map((module) => {
    const { x, y, width, height } = layout.modules.get(module.id)!
    const sources = layout.incoming.get(module.id)!
    const targets = layout.outgoing.get(module.id)!
    return {
      id: keys.get(module.id)!,
      type: "codeModule" as const,
      position: { x, y },
      width,
      height,
      data: {
        module,
        neighbors: new Set([
          ...sources.map((e) => e.source),
          ...targets.map((e) => e.target),
        ]),
        hasIn: ports.get(module.id)!.has("in"),
        hasOut: ports.get(module.id)!.has("out"),
        ports: [...ports.get(module.id)!],
        width,
        slot: height,
      },
    }
  })
  const edges = layout.routes.map(
    ({ id, dependency, points, labelAt, sourceHandle, targetHandle }) => ({
      id,
      source: keys.get(dependency.source)!,
      target: keys.get(dependency.target)!,
      sourceHandle,
      targetHandle,
      type: "dependency" as const,
      data: { dependency, points, labelAt, back: false },
    })
  )
  return {
    nodes,
    edges,
    groups: layout.frames,
    top: layout.top,
    width: layout.width,
    height: layout.bottom - layout.top,
  }
}

export type ModuleNode = Node<
  ReturnType<typeof architectureDrawing>["nodes"][number]["data"],
  "codeModule"
>
export type DependencyEdge = Edge<
  ReturnType<typeof architectureDrawing>["edges"][number]["data"],
  "dependency"
>
