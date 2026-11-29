import { compactCardHeight, EDGE_LABEL_LIMIT, type Point } from "@/canvas/graph"
import { singleLineWidth, wrappedHeight } from "@/canvas/text-size"
import { backEdges } from "@/flow-graph"
import type { ModuleDependency, SystemArchitecture } from "@/types"

interface Rect extends Point {
  width: number
  height: number
}
interface GroupBox extends Rect {
  id: string
  name: string
  headerHeight: number
}
interface Dock {
  y: number
  x: number
  width: number
}
const PAD = 16
const PORT = 3.5
const INSET = 14
const PITCH = 31
const LABEL_H = 20
export const VERTICAL_PORT_INSET = 12

/** Lay providers after their consumers. Cycles keep their original edge direction. */
function levels(data: SystemArchitecture) {
  const owner = new Map(data.modules.map((m) => [m.id, m.subsystem]))
  const pairs = new Map<string, { source: string; target: string }>()
  for (const edge of data.dependencies) {
    const source = owner.get(edge.source)!,
      target = owner.get(edge.target)!
    if (source !== target)
      pairs.set(JSON.stringify([source, target]), { source, target })
  }
  const ids = data.subsystems.map((g) => g.id)
  const bridges = [...pairs.values()]
  const back = backEdges(ids, bridges)
  const next = new Map(ids.map((id) => [id, [] as string[]]))
  const incoming = new Map(ids.map((id) => [id, 0]))
  const level = new Map(ids.map((id) => [id, 0]))
  for (const edge of bridges) {
    if (back.has(edge)) continue
    next.get(edge.source)!.push(edge.target)
    incoming.set(edge.target, incoming.get(edge.target)! + 1)
  }
  const queue = ids.filter((id) => !incoming.get(id))
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    for (const target of next.get(id)!) {
      level.set(target, Math.max(level.get(target)!, level.get(id)! + 1))
      const count = incoming.get(target)! - 1
      incoming.set(target, count)
      if (!count) queue.push(target)
    }
  }
  return level
}

function intersects(a: Point, b: Point, rect: Rect) {
  if (a.x === b.x)
    return (
      a.x > rect.x &&
      a.x < rect.x + rect.width &&
      Math.max(a.y, b.y) > rect.y &&
      Math.min(a.y, b.y) < rect.y + rect.height
    )
  return (
    a.y > rect.y &&
    a.y < rect.y + rect.height &&
    Math.max(a.x, b.x) > rect.x &&
    Math.min(a.x, b.x) < rect.x + rect.width
  )
}

/** Each incoming dependency gets a distinct horizontal approach and its own label.
 * Only the run between column gutters needs a clear lane; every vertical turn lies
 * outside the module cards and their labels. */
export function subsystemLayout(data: SystemArchitecture, narrow: boolean) {
  const rank = levels(data)
  const incoming = new Map(
    data.modules.map((m) => [m.id, [] as ModuleDependency[]])
  )
  const outgoing = new Map(
    data.modules.map((m) => [m.id, [] as ModuleDependency[]])
  )
  for (const edge of data.dependencies) {
    incoming.get(edge.target)!.push(edge)
    outgoing.get(edge.source)!.push(edge)
  }
  const groups = data.subsystems
    .map((g) => ({
      ...g,
      rank: rank.get(g.id)!,
      members: data.modules.filter((m) => m.subsystem === g.id),
    }))
    .sort((a, b) => a.rank - b.rank)
  // Adjacent children connect directly through the gap inside their own frame.
  const local = new Map<ModuleDependency, "up" | "down">()
  const localAfter = new Map<string, ModuleDependency[]>()
  for (const group of groups) {
    const index = new Map(group.members.map((m, i) => [m.id, i]))
    for (const member of group.members) {
      const from = index.get(member.id)!
      for (const edge of outgoing.get(member.id)!) {
        const to = index.get(edge.target)
        if (to === undefined || Math.abs(to - from) !== 1) continue
        local.set(edge, from < to ? "down" : "up")
        const above = group.members[Math.min(from, to)].id
        localAfter.set(above, [...(localAfter.get(above) ?? []), edge])
      }
    }
  }
  const columns = new Map<number, typeof groups>()
  const independent = groups.every((g) => g.rank === 0)
  const independentColumns = Math.min(3, Math.ceil(Math.sqrt(groups.length)))
  for (const [index, group] of groups.entries()) {
    const key = narrow
      ? 0
      : independent
        ? index % independentColumns
        : group.rank
    if (!columns.has(key)) columns.set(key, [])
    columns.get(key)!.push(group)
  }
  const cardWidth = narrow ? 182 : 226
  const frameWidth = cardWidth + 2 * PAD
  const labelWidth = new Map(
    data.dependencies.map((e) => [
      e,
      Math.min(EDGE_LABEL_LIMIT, singleLineWidth(e.label, "body-s") + 14),
    ])
  )
  const frames: GroupBox[] = []
  const modules = new Map<string, Rect>()
  const docks = new Map<ModuleDependency, Dock>()
  const obstacles: Rect[] = []
  const exitRail = new Map<ModuleDependency, number>()
  const entryRail = new Map<ModuleDependency, number>()
  const lanes = new Set<number>()
  let right = 0
  let bottom = 0
  for (const col of columns.values()) {
    const incomingEdges = col.flatMap((g) =>
      g.members.flatMap((m) => incoming.get(m.id)!.filter((e) => !local.has(e)))
    )
    const outgoingEdges = col.flatMap((g) =>
      g.members.flatMap((m) => outgoing.get(m.id)!.filter((e) => !local.has(e)))
    )
    const labelRoom = incomingEdges.length
      ? Math.max(...incomingEdges.map((e) => labelWidth.get(e)!)) + 24
      : 0
    const tracks = Math.max(incomingEdges.length, outgoingEdges.length, 1)
    const trackGap = Math.min(narrow ? 5 : 8, (narrow ? 50 : 144) / tracks)
    const x = right + labelRoom + incomingEdges.length * trackGap + PAD
    incomingEdges.forEach((edge, i) =>
      entryRail.set(edge, x - labelRoom - 10 - i * trackGap)
    )
    outgoingEdges.forEach((edge, i) =>
      exitRail.set(edge, x + frameWidth + 10 + i * trackGap)
    )
    let y = 0
    for (const group of col) {
      const headerHeight = Math.max(
        44,
        wrappedHeight(group.name, frameWidth - 48, "body-m") + 24
      )
      obstacles.push({ x, y, width: frameWidth, height: headerHeight })
      lanes.add(y - 15)
      let top = y + headerHeight
      for (const mod of group.members) {
        const deps = incoming.get(mod.id)!.filter((e) => !local.has(e))
        const height = compactCardHeight(mod.name, cardWidth)
        const slotHeight = Math.max(
          height,
          (deps.length - 1) * PITCH + LABEL_H * 2 + 8
        )
        const mid = top + slotHeight / 2
        const card = {
          x: x + PAD,
          y: mid - height / 2,
          width: cardWidth,
          height,
        }
        modules.set(mod.id, card)
        obstacles.push(card)
        lanes.add(top - 8)
        deps.forEach((edge, i) => {
          const width = labelWidth.get(edge)!
          const dock = {
            x: x - INSET - width / 2,
            y: mid + (i - (deps.length - 1) / 2) * PITCH,
            width,
          }
          docks.set(edge, dock)
          obstacles.push({
            x: dock.x - width / 2 - 2,
            y: dock.y - LABEL_H - 3,
            width: width + 4,
            height: LABEL_H + 2,
          })
        })
        top += slotHeight
        const next = localAfter.get(mod.id) ?? []
        if (next.length) {
          const gap = next.length * PITCH + 10
          next.forEach((edge, i) => {
            const width = labelWidth.get(edge)!
            const down = local.get(edge) === "down"
            const portX = down
              ? card.x + VERTICAL_PORT_INSET
              : card.x + card.width - VERTICAL_PORT_INSET
            const dock = {
              x: portX + (down ? 1 : -1) * (8 + width / 2),
              y:
                top +
                gap / 2 +
                (i - (next.length - 1) / 2) * PITCH +
                LABEL_H / 2,
              width,
            }
            docks.set(edge, dock)
            obstacles.push({
              x: dock.x - width / 2 - 2,
              y: dock.y - LABEL_H - 3,
              width: width + 4,
              height: LABEL_H + 2,
            })
          })
          top += gap
        } else top += PAD
      }
      const height = top - y
      frames.push({
        id: group.id,
        name: group.name,
        x,
        y,
        width: frameWidth,
        height,
        headerHeight,
      })
      lanes.add(top + 14)
      y = top + 48
      bottom = Math.max(bottom, top)
    }
    right = x + frameWidth + 20 + outgoingEdges.length * trackGap
  }
  const horizontal = new Map<
    number,
    { from: number; to: number; source: string; target: string }[]
  >()
  const owner = new Map(data.modules.map((m) => [m.id, m.subsystem]))
  const labelRects = new Map<ModuleDependency, Rect>()
  for (const [edge, dock] of docks)
    labelRects.set(edge, {
      x: dock.x - dock.width / 2,
      y: dock.y - LABEL_H - 2,
      width: dock.width,
      height: LABEL_H,
    })
  let minY = 0,
    maxY = bottom
  const routes = data.dependencies.map((dependency, index) => {
    const a = modules.get(dependency.source)!,
      b = modules.get(dependency.target)!
    const direction = local.get(dependency)
    if (direction) {
      const down = direction === "down"
      const x = down
        ? a.x + VERTICAL_PORT_INSET
        : a.x + a.width - VERTICAL_PORT_INSET
      const sourceHandle = down ? "out-bottom" : "out-top"
      const targetHandle = down ? "in-top" : "in-bottom"
      const points = [
        { x, y: down ? a.y + a.height + PORT : a.y - PORT },
        { x, y: down ? b.y - PORT : b.y + b.height + PORT },
      ]
      const dock = docks.get(dependency)!
      return {
        id: `d${index}`,
        dependency,
        points,
        sourceHandle,
        targetHandle,
        labelAt: { x: dock.x, y: dock.y },
      }
    }
    const from = { x: a.x + a.width + PORT, y: a.y + a.height / 2 }
    const to = { x: b.x - PORT, y: b.y + b.height / 2 }
    const out = exitRail.get(dependency)!
    const enter = entryRail.get(dependency)!
    const turn = b.x - PAD + 4
    const label = docks.get(dependency)!
    // An adjacent consumer and provider share a clear gap. Other edges use a lane
    // between module rows, above a subsystem or below one.
    const low = Math.min(out, enter),
      high = Math.max(out, enter)
    const cost = (y: number) =>
      Math.abs(from.y - y) +
      Math.abs(label.y - y) +
      (y === from.y ? 0 : 12) +
      (y === label.y ? 0 : 12) +
      (horizontal.get(y) ?? []).filter(
        (h) =>
          h.from < high &&
          h.to > low &&
          h.source !== dependency.source &&
          h.target !== dependency.target
      ).length *
        42
    const choices = [
      ...new Set([from.y, label.y, ...lanes, minY - 24, maxY + 24]),
    ].sort((a, b) => cost(a) - cost(b))
    const protectedFrames = frames.filter(
      (f) =>
        f.id !== owner.get(dependency.source) &&
        f.id !== owner.get(dependency.target)
    )
    const y = choices.find((y) => {
      const left = { x: out, y },
        right = { x: enter, y }
      return (
        !protectedFrames.some((box) => intersects(left, right, box)) &&
        !obstacles.some((box) => intersects(left, right, box))
      )
    })!
    const run = horizontal.get(y) ?? []
    run.push({
      from: low,
      to: high,
      source: dependency.source,
      target: dependency.target,
    })
    horizontal.set(y, run)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
    const points = [
      from,
      { x: out, y: from.y },
      { x: out, y },
      { x: enter, y },
      { x: enter, y: label.y },
      { x: turn, y: label.y },
      { x: turn, y: to.y },
      to,
    ].filter(
      (p, i, list) => !i || p.x !== list[i - 1].x || p.y !== list[i - 1].y
    )
    return {
      id: `d${index}`,
      dependency,
      points,
      sourceHandle: "out",
      targetHandle: "in",
      labelAt: { x: label.x, y: label.y },
    }
  })
  return {
    frames,
    modules,
    routes,
    incoming,
    outgoing,
    labelRects,
    top: minY,
    bottom: maxY,
    width: right,
  }
}
