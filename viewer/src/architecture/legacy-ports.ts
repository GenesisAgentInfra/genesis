import type { FlowEdge, Point } from "@/canvas/graph"
import type { ModulePort } from "./subsystems"

export const LEGACY_PORT_SPACING = 12

interface LaneNode {
  id: string
  position: Point
  data: { width: number; slot: number; ports: ModulePort[] }
}

/** Dock the old flat lane routes on individual ports, retaining their original lanes. */
export function attachLanePorts(nodes: LaneNode[], edges: FlowEdge[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const docks = edges.map((edge) => {
    const source = byId.get(edge.source)!
    const target = byId.get(edge.target)!
    const points = edge.data!.points!
    const last = points[points.length - 1]
    const previous = points[points.length - 2]
    const side =
      previous.x !== last.x ? "left" : previous.y < last.y ? "top" : "bottom"
    const out: ModulePort = {
      id: edge.sourceHandle!,
      type: "source",
      side: "right",
      offset: 0,
    }
    const into: ModulePort = {
      id: edge.targetHandle!,
      type: "target",
      side,
      offset: 0,
    }
    source.data.ports.push(out)
    target.data.ports.push(into)
    return { edge, source, target, out, into }
  })

  for (const { data } of nodes) {
    for (const side of ["left", "right", "top", "bottom"]) {
      const ports = data.ports.filter((port) => port.side === side)
      const extent =
        side === "left" || side === "right" ? data.slot : data.width
      const pitch = Math.min(LEGACY_PORT_SPACING, extent / (ports.length + 1))
      ports.forEach((port, i) => {
        port.offset = extent / 2 + (i - (ports.length - 1) / 2) * pitch
      })
    }
  }
  for (const { edge, source, target, out, into } of docks) {
    const data = edge.data!
    const points = data.points!
    const start = {
      x: source.position.x + source.data.width,
      y: source.position.y + out.offset,
    }
    const sideEntry = into.side === "left"
    const end = sideEntry
      ? { x: target.position.x, y: target.position.y + into.offset }
      : {
          x: target.position.x + into.offset,
          y: target.position.y + (into.side === "top" ? 0 : target.data.slot),
        }
    const last = points.length - 1
    const label = data.labelAt
    // A label sitting on a shifted first or last horizontal segment follows that segment.
    if (label) {
      const firstRun = points[1]
      if (
        label.y === points[0].y &&
        label.x >= points[0].x &&
        label.x <= firstRun.x
      )
        label.y = start.y
      else if (
        sideEntry &&
        label.y === points[last].y &&
        label.x >= points[last - 1].x &&
        label.x <= points[last].x
      )
        label.y = end.y
    }
    if (last === 1 && start.y !== end.y) {
      const turn = Math.max((start.x + end.x) / 2, end.x - 16)
      data.points = [start, { x: turn, y: start.y }, { x: turn, y: end.y }, end]
    } else {
      if (last > 1) {
        points[1].y = start.y
        if (sideEntry) points[last - 1].y = end.y
        else points[last - 1].x = end.x
      }
      points[0] = start
      points[last] = end
    }
  }
}
