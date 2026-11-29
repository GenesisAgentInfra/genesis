import type { Node, Edge } from "@xyflow/react"
import {
  arrangeLanes,
  compactCardHeight,
  type FlowEdge,
  type Point,
} from "@/canvas/graph"
import { backEdges } from "@/flow-graph"
import type { CodeArchitecture, ModuleDependency } from "@/types"
import { subsystemLayout, type ModulePort } from "./subsystems"
import { attachLanePorts, LEGACY_PORT_SPACING } from "./legacy-ports"

/** Older ungrouped maps keep the business canvas lane and return-path layout. */
function flatDrawing(
  data: CodeArchitecture,
  describe: (edge: ModuleDependency) => string,
  span = 1280
) {
  const keys = new Map(data.modules.map((module, i) => [module.id, `m${i}`]))
  const neighbors = new Map(
    data.modules.map((module) => [module.id, new Set<string>()])
  )
  const returning = backEdges([...keys.keys()], data.dependencies)
  const inputs = new Map<string, number>()
  const outputs = new Map<string, number>()
  const routed: (FlowEdge & {
    dependency: CodeArchitecture["dependencies"][number]
  })[] = []
  for (const [index, dependency] of data.dependencies.entries()) {
    const { source, target, label } = dependency
    const from = keys.get(source),
      to = keys.get(target)
    if (!from || !to) continue
    inputs.set(target, (inputs.get(target) ?? 0) + 1)
    outputs.set(source, (outputs.get(source) ?? 0) + 1)
    neighbors.get(source)!.add(target)
    neighbors.get(target)!.add(source)
    routed.push({
      dependency,
      id: `d${index}`,
      source: from,
      target: to,
      sourceHandle: `out-${index}`,
      targetHandle: `in-${index}`,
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
      ports: [] as ModulePort[],
      neighbors: neighbors.get(module.id)!,
      width: 0,
      slot: 0,
    },
  }))
  const { w, h } = arrangeLanes(placed, routed, span, {
    nameOf: (d) => d.module.name,
    isStart: (d) => !inputs.has(d.module.id),
    heightOf: ({ module, width }) => {
      const fan = Math.max(
        inputs.get(module.id) ?? 0,
        outputs.get(module.id) ?? 0
      )
      return Math.max(
        compactCardHeight(module.name, width),
        LEGACY_PORT_SPACING * (fan + 1)
      )
    },
  })
  attachLanePorts(placed, routed)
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
      sourceHandle: edge.sourceHandle!,
      targetHandle: edge.targetHandle!,
      ariaLabel: describe(edge.dependency),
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

export function architectureDrawing(
  data: CodeArchitecture,
  narrow = false,
  compact = false
) {
  const names = new Map(data.modules.map((module) => [module.id, module.name]))
  const describe = ({ source, target, label }: ModuleDependency) =>
    `${names.get(source)} → ${names.get(target)} · ${label}`
  if (!data.system) {
    const legacy = flatDrawing(data, describe)
    return { ...legacy, groups: [], left: 0, top: 0, stacked: false }
  }
  const keys = new Map(data.modules.map((module, i) => [module.id, `m${i}`]))
  const returning = backEdges([...keys.keys()], data.dependencies)
  let stacked = narrow
  let layout = subsystemLayout(data, narrow, compact, returning)
  // If a crowded or mutually dependent group cannot take every forward arrow
  // from above, keep the horizontal lanes and let the reader pan the canvas.
  if (
    stacked &&
    layout.routes.some(({ dependency, points }) => {
      const tip = points.at(-1)!,
        before = points.at(-2)!
      return (
        !returning.has(dependency) && (tip.x < before.x || tip.y < before.y)
      )
    })
  ) {
    stacked = false
    layout = subsystemLayout(data, false, true, returning)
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
        ports: layout.ports.get(module.id) ?? [],
        width,
        slot: height,
      },
    }
  })
  const edges = layout.routes.map(
    ({
      id,
      dependency,
      points,
      labelAt,
      labelLimit,
      sourceHandle,
      targetHandle,
    }) => ({
      id,
      source: keys.get(dependency.source)!,
      target: keys.get(dependency.target)!,
      sourceHandle,
      targetHandle,
      ariaLabel: describe(dependency),
      type: "dependency" as const,
      data: {
        dependency,
        points,
        labelAt,
        labelLimit,
        back: returning.has(dependency),
      },
    })
  )
  // Frame the ink. Track allocation leaves padding outside the outermost line,
  // which costs a full card edge when the viewer occupies a split pane.
  let left = Infinity,
    right = -Infinity
  for (const box of [...layout.frames, ...layout.labelRects.values()]) {
    left = Math.min(left, box.x)
    right = Math.max(right, box.x + box.width)
  }
  for (const route of layout.routes)
    for (const p of route.points) {
      left = Math.min(left, p.x)
      right = Math.max(right, p.x)
    }
  return {
    nodes,
    edges,
    groups: layout.frames,
    stacked,
    top: layout.top,
    left: Number.isFinite(left) ? left : 0,
    width: right > left ? right - left : layout.width,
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
