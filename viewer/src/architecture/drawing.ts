import { Graph, layout, type Point } from "@dagrejs/dagre"
import type { Node, Edge } from "@xyflow/react"
import { singleLineWidth, wrappedHeight } from "@/canvas/text-size"
import type { CodeArchitecture } from "@/types"

const CARD_WIDTH = 230
const TEXT_WIDTH = CARD_WIDTH - 32

/** Reserve space for the actual card and edge text before routing dependencies.
 * Diagram IDs are local so repository identifiers never become graphlib keys. */
export function architectureDrawing(data: CodeArchitecture, vertical: boolean) {
  const graph = new Graph({ multigraph: true })
  graph.setGraph({
    rankdir: vertical ? "TB" : "LR",
    nodesep: 34,
    ranksep: 44,
    edgesep: 18,
    marginx: 16,
    marginy: 16,
  })
  const keys = new Map(data.modules.map((module, i) => [module.id, `m${i}`]))
  for (const module of data.modules) {
    graph.setNode(keys.get(module.id)!, {
      width: CARD_WIDTH,
      height:
        42 +
        (module.evidence.length ? 23 : 0) +
        wrappedHeight(module.name, TEXT_WIDTH - 27, "body-m") +
        wrappedHeight(module.responsibility, TEXT_WIDTH, "body-s"),
    })
  }
  const edges = data.dependencies.flatMap((dependency, index) => {
    const source = keys.get(dependency.source)
    const target = keys.get(dependency.target)
    if (!source || !target) return []
    const id = `d${index}`
    const width = Math.min(
      152,
      singleLineWidth(dependency.label, "body-s") + 12
    )
    const height = wrappedHeight(dependency.label, width - 12, "body-s") + 8
    graph.setEdge(source, target, { width, height, labelpos: "c" }, id)
    return [{ id, source, target, dependency, width }]
  })
  layout(graph)
  const nodes = data.modules.map((module) => {
    const id = keys.get(module.id)!
    const { x, y, width, height } = graph.node(id)
    return {
      id,
      type: "codeModule" as const,
      position: { x: x - width / 2, y: y - height / 2 },
      width,
      height,
      data: { module },
    }
  })
  const routed = edges.map(({ id, source, target, dependency, width }) => {
    const { x, y, points } = graph.edge(source, target, id) as {
      x: number
      y: number
      points: Point[]
    }
    return {
      id,
      source,
      target,
      type: "dependency" as const,
      data: { dependency, x, y, width, points },
    }
  })
  return {
    nodes,
    edges: routed,
    width: Number(graph.graph().width),
    height: Number(graph.graph().height),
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
