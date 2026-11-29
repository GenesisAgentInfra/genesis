import type { Point } from "@/canvas/graph"
import type { ModuleDependency } from "@/types"
import type { ModulePort } from "./subsystems"

interface Box extends Point {
  width: number
  height: number
}
interface Link {
  dependency: ModuleDependency
  points: Point[]
  targetHandle: string
  labelAt: Point
}

/** On one column, forward links come down the gutter and land on the top of
 * their provider. Give each arrival its own track in the gap before the card. */
export function dockStackedLinks(
  cards: Map<string, Box>,
  frames: Box[],
  ports: Map<string, ModulePort[]>,
  routes: Link[],
  captions: Map<ModuleDependency, Box>
) {
  const byTarget = new Map<string, Link[]>()
  for (const link of routes) {
    const { source, target } = link.dependency
    const dst = cards.get(target)!
    const port = ports.get(target)!.find((p) => p.id === link.targetHandle)!
    if (
      cards.get(source)!.y < dst.y &&
      (port.side === "left" || port.side === "right")
    ) {
      const links = byTarget.get(target) ?? []
      links.push(link)
      byTarget.set(target, links)
    }
  }
  const pitch = 26
  const docks = new Map<
    Link,
    { port: ModulePort; rail: number; above: number }
  >()
  const insertions: { at: number; height: number }[] = []
  for (const [target, links] of byTarget) {
    const card = cards.get(target)!
    const slots = ports.get(target)!
    const occupied = slots.filter((p) => p.side === "top").map((p) => p.offset)
    const choices: number[] = []
    const center = card.width / 2
    for (let step = 0; center - step * 12 >= 10; step++) {
      for (const x of step
        ? [center + step * 12, center - step * 12]
        : [center]) {
        if (occupied.every((other) => Math.abs(x - other) >= 12))
          choices.push(x)
      }
    }
    // An unusually crowded card keeps remaining arrivals on separate side ports.
    const count = Math.min(choices.length, links.length)
    if (!count) continue
    const offsets = choices.slice(0, count).sort((a, b) => a - b)
    const arrivals = links
      .slice(0, count)
      .map((link) => {
        const port = slots.find((p) => p.id === link.targetHandle)!
        const xs = link.points.map((p) => p.x)
        return {
          link,
          port,
          rail: port.side === "right" ? Math.max(...xs) : Math.min(...xs),
        }
      })
      .sort((a, b) => a.rail - b.rail)
    const left = arrivals.filter((a) => a.port.side === "left")
    // Left-gutter wires approach the furthest-right port first, right-gutter
    // wires the furthest-left. Each approach clears the other ports' downstrokes.
    const tracks = [...left.toReversed(), ...arrivals.slice(left.length)]
    for (const [i, arrival] of arrivals.entries()) {
      const { link, port, rail } = arrival
      const above = (count - 1 - tracks.indexOf(arrival)) * pitch + 14
      port.side = "top"
      port.offset = offsets[i]
      docks.set(link, { port, rail, above })
    }
    insertions.push({ at: card.y, height: count * pitch + 10 })
  }
  if (!insertions.length) return 0
  insertions.sort((a, b) => a.at - b.at)
  const moved = (y: number) =>
    y + insertions.reduce((sum, s) => sum + (s.at <= y ? s.height : 0), 0)
  for (const f of frames) {
    const bottom = moved(f.y + f.height)
    f.y = moved(f.y)
    f.height = bottom - f.y
  }
  for (const card of cards.values()) card.y = moved(card.y)
  for (const link of routes) {
    const caption = captions.get(link.dependency)!
    const dock = docks.get(link)
    if (!dock) {
      link.points = link.points.map(({ x, y }) => ({ x, y: moved(y) }))
      link.labelAt.y = moved(link.labelAt.y)
      caption.y = moved(caption.y)
      continue
    }
    const source = link.points[0]
    const start = { x: source.x, y: moved(source.y) }
    const target = cards.get(link.dependency.target)!
    const tip = { x: target.x + dock.port.offset, y: target.y }
    const approach = tip.y - dock.above
    link.points = [
      start,
      { x: dock.rail, y: start.y },
      { x: dock.rail, y: approach },
      { x: tip.x, y: approach },
      tip,
    ]
    caption.y += approach - link.labelAt.y
    link.labelAt.y = approach
  }
  return insertions.reduce((sum, s) => sum + s.height, 0)
}
