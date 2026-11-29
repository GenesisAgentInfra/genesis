import type { Point } from "@/canvas/graph"
import { CORNER_RADIUS } from "@/canvas/path"

interface Run {
  id: string
  at: number
  min: number
  max: number
}

export interface CrossingMask {
  x: number
  y: number
  width: number
  height: number
  gaps: Point[]
}

// Leave horizontal wires continuous at crossings. A break in the vertical wire
// makes it clear that the two dependencies do not join.
export function crossingMasks(
  edges: { id: string; data: { points: Point[] } }[]
) {
  const vertical: Run[] = []
  const horizontal: Run[] = []
  for (const {
    id,
    data: { points },
  } of edges) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      const isVertical = a.x === b.x
      const start = isVertical ? a.y : a.x,
        end = isVertical ? b.y : b.x
      // Cross only straight portions of the rounded path, away from ports.
      const length = Math.abs(end - start)
      const inset = (corner: Point, adjacent?: Point) =>
        adjacent
          ? Math.min(
              CORNER_RADIUS,
              length / 2,
              Math.hypot(adjacent.x - corner.x, adjacent.y - corner.y) / 2
            )
          : 6
      const sign = Math.sign(end - start)
      const straightStart = start + sign * inset(a, points[i - 2])
      const straightEnd = end - sign * inset(b, points[i + 1])
      if ((straightEnd - straightStart) * sign <= 0) continue
      const runs = isVertical ? vertical : horizontal
      runs.push({
        id,
        at: isVertical ? a.x : a.y,
        min: Math.min(straightStart, straightEnd),
        max: Math.max(straightStart, straightEnd),
      })
    }
  }
  const gaps = new Map<string, Point[]>()
  for (const v of vertical) {
    for (const h of horizontal) {
      if (
        v.id === h.id ||
        v.at <= h.min ||
        v.at >= h.max ||
        h.at <= v.min ||
        h.at >= v.max
      )
        continue
      if (!gaps.has(v.id)) gaps.set(v.id, [])
      gaps.get(v.id)!.push({ x: v.at, y: h.at })
    }
  }
  const masks = new Map<string, CrossingMask>()
  for (const {
    id,
    data: { points },
  } of edges) {
    const cuts = gaps.get(id)
    if (!cuts) continue
    // Include the arrowhead and stroke, even on a purely vertical path.
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y)
    const left = Math.min(...xs) - 12,
      top = Math.min(...ys) - 12
    masks.set(id, {
      x: left,
      y: top,
      width: Math.max(...xs) - left + 12,
      height: Math.max(...ys) - top + 12,
      gaps: cuts,
    })
  }
  return masks
}
