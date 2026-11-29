import { compactCardHeight, EDGE_LABEL_LIMIT, type Point } from "@/canvas/graph"
import { singleLineWidth, wrappedHeight } from "@/canvas/text-size"
import { backEdges } from "@/flow-graph"
import { dockStackedLinks } from "./stacked-docks"
import type {
  SystemModule,
  ModuleDependency,
  SystemArchitecture,
} from "@/types"

interface Rect extends Point {
  width: number
  height: number
}
interface GroupBox extends Rect {
  id: string
  name: string
  headerHeight: number
}
export interface ModulePort {
  id: string
  type: "source" | "target"
  side: "left" | "right" | "top" | "bottom"
  offset: number
}
interface PortSlot extends ModulePort {
  edge: Wire
  module: string
  seam: string
}
interface Group {
  id: string
  name: string
  col: number
  members: SystemModule[]
  skip: Wire[]
}
interface Wire {
  id: string
  dependency: ModuleDependency
  width: number
  labelLimit?: number
  local: boolean
  source: PortSlot
  target: PortSlot
}
interface Visit {
  wire: Wire
  rail: number
}
const PAD = 16
const LABEL_H = 20
const TRACK_GAP = 12
const DOCK_GAP = 10
const LOCAL_LABEL_GAP = 8
const RECIPROCAL_PORT_GAP = 18

/** Rank callers before their dependencies. Only actual return edges can point back. */
function dependencyRanks(
  ids: string[],
  edges: { source: string; target: string }[]
) {
  const back = backEdges(ids, edges)
  const rank = new Map(ids.map((id) => [id, 0]))
  const incoming = new Map(ids.map((id) => [id, 0]))
  const next = new Map(ids.map((id) => [id, [] as string[]]))
  for (const edge of edges) {
    if (back.has(edge)) continue
    const { source, target } = edge
    incoming.set(target, incoming.get(target)! + 1)
    next.get(source)!.push(target)
  }
  const ready = ids.filter((id) => !incoming.get(id))
  for (let i = 0; i < ready.length; i++) {
    const source = ready[i]
    for (const target of next.get(source)!) {
      rank.set(target, Math.max(rank.get(target)!, rank.get(source)! + 1))
      incoming.set(target, incoming.get(target)! - 1)
      if (!incoming.get(target)) ready.push(target)
    }
  }
  return rank
}

function orderedColumns(
  data: SystemArchitecture,
  narrow: boolean,
  returning: Set<ModuleDependency>
) {
  const owner = new Map(data.modules.map((m) => [m.id, m.subsystem]))
  const ids = data.modules.map((m) => m.id)
  const forward = data.dependencies.filter((e) => !returning.has(e))
  const deps = forward
    .map((e) => ({
      source: owner.get(e.source)!,
      target: owner.get(e.target)!,
    }))
    .filter((e) => e.source !== e.target)
  const rank = dependencyRanks(
    data.subsystems.map((g) => g.id),
    deps
  )
  const local = forward.filter(
    (e) => owner.get(e.source) === owner.get(e.target)
  )
  const memberRank = dependencyRanks(ids, local)
  const groups = data.subsystems.map((g) => ({
    ...g,
    col: rank.get(g.id)!,
    members: data.modules
      .filter((m) => m.subsystem === g.id)
      .sort((a, b) => memberRank.get(a.id)! - memberRank.get(b.id)!),
    skip: [] as Wire[],
  }))
  const byId = new Map(groups.map((g) => [g.id, g]))
  if (!deps.length && !narrow) {
    const columns = Math.min(3, Math.ceil(Math.sqrt(groups.length)))
    groups.forEach((g, i) => {
      g.col = i % columns
    })
  }
  const cols = Array.from(
    { length: 1 + Math.max(0, ...groups.map((g) => g.col)) },
    (_, c) => groups.filter((g) => g.col === c)
  )
  const neighbors = new Map(groups.map((g) => [g.id, [] as Group[]]))
  for (const e of deps) {
    neighbors.get(e.source)!.push(byId.get(e.target)!)
    neighbors.get(e.target)!.push(byId.get(e.source)!)
  }
  // Place each group opposite its actual collaborators. Equal scores retain authored order.
  for (const sweep of [
    cols.slice(1),
    cols.slice(0, -1).reverse(),
    cols.slice(1),
  ]) {
    for (const col of sweep) {
      const score = new Map(
        col.map((g, i) => {
          const peers = neighbors.get(g.id)!
          const average = peers.reduce(
            (sum, p) =>
              sum + (cols[p.col].indexOf(p) + 0.5) / cols[p.col].length,
            0
          )
          return [
            g.id,
            peers.length ? average / peers.length : (i + 0.5) / col.length,
          ]
        })
      )
      col.sort((a, b) => score.get(a.id)! - score.get(b.id)!)
    }
  }
  // Independent modules face their providers in the order those providers are
  // drawn. Local dependency order takes precedence in every subsystem.
  const targets = new Map(data.modules.map((m) => [m.id, [] as string[]]))
  for (const { source, target } of data.dependencies) {
    if (owner.get(source) !== owner.get(target))
      targets.get(source)!.push(target)
  }
  const row = new Map<string, number>()
  for (const column of [...cols].reverse()) {
    let firstRow = 0
    for (const group of column) {
      const score = new Map(
        group.members.map((m, i) => {
          const peers = targets.get(m.id)!.filter((id) => row.has(id))
          return [
            m.id,
            peers.length
              ? peers.reduce((sum, id) => sum + row.get(id)!, 0) / peers.length
              : firstRow + i,
          ]
        })
      )
      group.members.sort(
        (a, b) =>
          memberRank.get(a.id)! - memberRank.get(b.id)! ||
          score.get(a.id)! - score.get(b.id)!
      )
      for (const m of group.members) row.set(m.id, firstRow++)
      firstRow++
    }
  }
  if (!narrow) return cols
  const stacked = cols.flat()
  // Interleaved intervals must cross in the single gutter. Independent groups
  // can trade places to shorten the wires, without moving a provider ahead of a caller.
  if (stacked.length <= 16 && deps.length <= 80) {
    const across = data.dependencies.filter(
      (e) => owner.get(e.source) !== owner.get(e.target)
    )
    const cost = (order: Group[]) => {
      const index = new Map(
        order.flatMap((g) => g.members).map((m, i) => [m.id, i])
      )
      const spans = across.map((e) => {
        const a = index.get(e.source)!,
          b = index.get(e.target)!
        return [Math.min(a, b), Math.max(a, b)]
      })
      let score = 0
      for (const [i, [a, b]] of spans.entries()) {
        score += b - a
        for (let j = 0; j < i; j++) {
          const [c, d] = spans[j]
          if ((a < c && c < b && b < d) || (c < a && a < d && d < b))
            score += index.size * 4
        }
      }
      return score
    }
    let best = cost(stacked)
    for (let pass = 0; pass < stacked.length; pass++) {
      let choice: Group[] | undefined
      for (let i = stacked.length - 1; i > 0; i--) {
        if (neighbors.get(stacked[i].id)!.includes(stacked[i - 1])) continue
        const trial = stacked.slice()
        ;[trial[i - 1], trial[i]] = [trial[i], trial[i - 1]]
        const next = cost(trial)
        if (next < best) {
          best = next
          choice = trial
        }
      }
      if (!choice) break
      stacked.splice(0, stacked.length, ...choice)
    }
  }
  for (const g of stacked) g.col = 0
  return [stacked]
}

function segments(points: Point[]) {
  return points.slice(1).map((b, i) => ({ a: points[i], b }))
}
function bendPoints(points: Point[]) {
  const out: Point[] = []
  for (const p of points) {
    const b = out.at(-1),
      a = out.at(-2)
    if (b && b.x === p.x && b.y === p.y) continue
    if (
      a &&
      b &&
      ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))
    )
      out.pop()
    out.push(p)
  }
  return out
}

function intersects(a: Point, b: Point, r: Rect) {
  if (a.x === b.x)
    return (
      a.x > r.x &&
      a.x < r.x + r.width &&
      Math.max(a.y, b.y) > r.y &&
      Math.min(a.y, b.y) < r.y + r.height
    )
  return (
    a.y > r.y &&
    a.y < r.y + r.height &&
    Math.max(a.x, b.x) > r.x &&
    Math.min(a.x, b.x) < r.x + r.width
  )
}
function conflicts(one: Point[], two: Point[]) {
  let score = 0
  for (const { a, b } of segments(one))
    for (const { a: c, b: d } of segments(two)) {
      const h = a.y === b.y,
        k = c.y === d.y
      if (h === k) {
        if (h ? a.y !== c.y : a.x !== c.x) continue
        const lo = h
          ? Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))
          : Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))
        const hi = h
          ? Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x))
          : Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y))
        if (hi > lo) score += 100 + hi - lo
      } else {
        const [l, r, t, u] = h ? [a, b, c, d] : [c, d, a, b]
        if (
          t.x >= Math.min(l.x, r.x) &&
          t.x <= Math.max(l.x, r.x) &&
          l.y >= Math.min(t.y, u.y) &&
          l.y <= Math.max(t.y, u.y)
        )
          score++
      }
    }
  return score
}

export function subsystemLayout(
  data: SystemArchitecture,
  narrow: boolean,
  compact = false,
  returning = backEdges(
    data.modules.map((m) => m.id),
    data.dependencies
  )
) {
  const cols = orderedColumns(data, narrow, returning)
  const groups = cols.flat(),
    owner = new Map(
      groups.flatMap((g) => g.members.map((m) => [m.id, g] as const))
    )
  const logicalY = new Map<string, number>()
  for (const col of cols) {
    let y = 0
    for (const g of col) {
      for (const m of g.members) logicalY.set(m.id, y++)
      y++
    }
  }
  const ports = new Map(data.modules.map((m) => [m.id, [] as PortSlot[]]))
  const incoming = new Map(
    data.modules.map((m) => [m.id, [] as ModuleDependency[]])
  )
  const outgoing = new Map(
    data.modules.map((m) => [m.id, [] as ModuleDependency[]])
  )
  const after = new Map<string, Wire[]>()
  const visits = new Map<string, Visit[]>()
  const seam = (c: number) => `seam-${c}`
  const wires: Wire[] = data.dependencies.map((dependency, i) => {
    const { source, target } = dependency,
      a = owner.get(source)!,
      b = owner.get(target)!
    const delta = logicalY.get(target)! - logicalY.get(source)!
    const local = a === b && Math.abs(delta) === 1
    const internal = a === b && !local
    // Neighbors in one column share one outer lane; neither arrow circles the diagram.
    const sourceSide = local
      ? delta > 0
        ? "bottom"
        : "top"
      : !internal
        ? "right"
        : "left"
    const targetSide = local
      ? delta > 0
        ? "top"
        : "bottom"
      : !internal && narrow
        ? "right"
        : "left"
    const sourceSeam = internal
      ? `group-${a.id}`
      : seam(a.col + Number(sourceSide === "right"))
    const targetSeam = internal
      ? sourceSeam
      : seam(b.col + Number(targetSide === "right"))
    const width = Math.min(
      EDGE_LABEL_LIMIT,
      singleLineWidth(dependency.label, "body-s") + 14
    )
    const wire: Wire = {
      id: `d${i}`,
      dependency,
      width,
      local,
      source: null!,
      target: null!,
    }
    const slot = (
      mod: string,
      type: "source" | "target",
      side: ModulePort["side"],
      channel: string
    ): PortSlot => ({
      id: `${type === "source" ? "out" : "in"}-${i}`,
      type,
      module: mod,
      side,
      seam: channel,
      offset: 0,
      edge: wire,
    })
    wire.source = slot(source, "source", sourceSide, sourceSeam)
    wire.target = slot(target, "target", targetSide, targetSeam)
    ports.get(source)!.push(wire.source)
    ports.get(target)!.push(wire.target)
    outgoing.get(source)!.push(dependency)
    incoming.get(target)!.push(dependency)
    if (local) {
      const above = delta > 0 ? source : target
      after.set(above, [...(after.get(above) ?? []), wire])
    } else {
      if (internal) a.skip.push(wire)
      for (const key of new Set([sourceSeam, targetSeam]))
        visits.set(key, [...(visits.get(key) ?? []), { wire, rail: 0 }])
    }
    return wire
  })
  const cardWidth = narrow ? 182 : cols.length > 2 ? (compact ? 146 : 202) : 248
  // Adjacent cards share a centreline. A reciprocal pair straddles it, with each
  // caption outside the pair so neither line crosses the other one's text.
  for (const siblings of after.values()) {
    for (const w of siblings) {
      const side = w.source.side === "bottom" ? 1 : -1
      const spread = siblings.length > 1 ? RECIPROCAL_PORT_GAP / 2 : 0
      w.source.offset = w.target.offset = cardWidth / 2 + side * spread
      // A lone caption may also use the inset between its card and the group edge.
      const inset = siblings.length === 1 ? PAD - 4 : 0
      const room = cardWidth / 2 - spread - LOCAL_LABEL_GAP + inset
      if (w.width > room) {
        w.width = room
        w.labelLimit = room
      }
    }
  }
  const cards = new Map<string, Rect>(),
    frames: GroupBox[] = []
  const obstacles: Rect[] = []
  const lanes = new Set<number>()
  const sideLabels = cols.map(() => ({ left: 0, right: 0 }))
  for (const g of groups)
    for (const m of g.members) {
      for (const slot of ports.get(m.id)!)
        if (
          slot.type === "target" &&
          !slot.edge.local &&
          slot.seam.startsWith("seam-")
        ) {
          const side = slot.side as "left" | "right"
          sideLabels[g.col][side] = Math.max(
            sideLabels[g.col][side],
            slot.edge.width + DOCK_GAP + 8
          )
        }
    }
  const innerWidth = (g: Group) =>
    g.skip.length
      ? Math.max(...g.skip.map((w) => w.width)) +
        DOCK_GAP +
        TRACK_GAP * (g.skip.length + 1)
      : 0
  let right = 0,
    bottom = 0
  const tracks = (key: string, start: number) => {
    const items = visits.get(key) ?? []
    // Fan tracks are spaced at native reading scale, even in a high-degree diagram.
    const pitch = narrow ? 9 : TRACK_GAP
    items.forEach((v, i) => {
      v.rail = start + i * pitch
    })
    return items.length ? (items.length - 1) * pitch : 0
  }
  const physicalOrder = (slot: PortSlot) => {
    const peer = slot.type === "source" ? slot.edge.target : slot.edge.source
    const peerRow = logicalY.get(peer.module)!
    if (owner.get(slot.module)!.col !== owner.get(peer.module)!.col)
      return peerRow
    // On a common side of stacked modules, nest nearby links inside distant links.
    const row = logicalY.get(slot.module)!
    return (
      (peerRow < row ? -data.modules.length * 2 : data.modules.length * 2) -
      peerRow
    )
  }
  const groupWidth = (g: Group) => cardWidth + 2 * PAD + innerWidth(g)
  const columns = cols.map((groups, c) => {
    right += (narrow && c === 0 ? 0 : PAD) + tracks(seam(c), right + PAD) + PAD
    const x = right + sideLabels[c].left
    for (const g of groups)
      if (g.skip.length) tracks(`group-${g.id}`, x + PAD + TRACK_GAP)
    right = x + Math.max(0, ...groups.map(groupWidth)) + sideLabels[c].right
    return { x, groups, nextY: 0 }
  })
  right += PAD + tracks(seam(cols.length), right + PAD) + PAD

  const rows = new Map(
    data.modules.map((m) => {
      let height = compactCardHeight(m.name, cardWidth)
      const slots = ports.get(m.id)!
      for (const side of ["left", "right"]) {
        const bank = slots
          .filter((p) => p.side === side)
          .sort((a, b) => physicalOrder(a) - physicalOrder(b))
        const pitch = bank.some((p) => p.type === "target") ? 27 : 16
        height = Math.max(height, 24 + (bank.length - 1) * pitch)
        bank.forEach((p, i) => {
          p.offset = (i - (bank.length - 1) / 2) * pitch
        })
      }
      const gap = after.get(m.id)
      return [m.id, { height, gap: gap ? gap.length * 31 + 12 : PAD }]
    })
  )
  const groupGap = 48
  const rowCount = Math.max(0, ...cols.map((col) => col.length))
  for (let row = 0; row < rowCount; row++) {
    // Align peer headings when only a small gap is needed. Tall groups keep their own rhythm.
    if (columns.length === 2) {
      const [a, b] = columns
      if (
        a.groups[row] &&
        b.groups[row] &&
        Math.abs(a.nextY - b.nextY) <= groupGap
      )
        a.nextY = b.nextY = Math.max(a.nextY, b.nextY)
    }
    // Modules that face their counterparts in order share row heights and gaps.
    // A caption between two cards on one side then leaves both wires straight.
    for (let c = 1; c < columns.length; c++) {
      const left = columns[c - 1].groups[row],
        right = columns[c].groups[row]
      if (
        !left ||
        !right ||
        left.members.length !== right.members.length ||
        columns[c - 1].nextY !== columns[c].nextY
      )
        continue
      const pairs = left.members.map((m, i) => [m, right.members[i]])
      if (
        !pairs.every(([a, b]) =>
          ports
            .get(a.id)!
            .some(
              (p) =>
                p.edge.target.module === b.id || p.edge.source.module === b.id
            )
        )
      )
        continue
      for (const [a, b] of pairs) {
        const l = rows.get(a.id)!,
          r = rows.get(b.id)!
        l.height = r.height = Math.max(l.height, r.height)
        l.gap = r.gap = Math.max(l.gap, r.gap)
      }
    }
    for (const col of columns) {
      const g = col.groups[row]
      if (!g) continue
      const { x, nextY: start } = col
      const width = groupWidth(g)
      const cardX = x + PAD + innerWidth(g)
      const headerHeight =
        Math.max(48, wrappedHeight(g.name, width - 57, "body-l") + 24) + 10
      let y = start + headerHeight
      for (const m of g.members) {
        const { height, gap } = rows.get(m.id)!
        const card = { x: cardX, y, width: cardWidth, height }
        cards.set(m.id, card)
        for (const p of ports.get(m.id)!) {
          if (!p.edge.local) p.offset += height / 2
        }
        y += height + gap
      }
      frames.push({
        id: g.id,
        name: g.name,
        x,
        y: start,
        width,
        height: y - start,
        headerHeight,
      })
      col.nextY = y + groupGap
    }
  }

  const at = (slot: PortSlot): Point => {
    const card = cards.get(slot.module)!
    if (slot.side === "top" || slot.side === "bottom")
      return {
        x: card.x + slot.offset,
        y: card.y + (slot.side === "bottom" ? card.height : 0),
      }
    return {
      x: card.x + (slot.side === "right" ? card.width : 0),
      y: card.y + slot.offset,
    }
  }
  // A provider alone in its column may slide beside its callers. The median
  // displacement straightens one wire and minimizes total vertical travel.
  const frameOf = new Map(frames.map((f) => [f.id, f]))
  const moveDown = (group: Group, by: number) => {
    frameOf.get(group.id)!.y += by
    for (const m of group.members) cards.get(m.id)!.y += by
  }
  for (const [only, ...others] of cols) {
    if (!only || others.length) continue
    const callers = new Set<Group>()
    const offsets: number[] = []
    let alsoCalls = false
    for (const m of only.members) {
      for (const p of ports.get(m.id)!) {
        const { source, target } = p.edge
        if (owner.get(source.module) === owner.get(target.module)) continue
        if (p.type === "source") alsoCalls = true
        else {
          callers.add(owner.get(source.module)!)
          offsets.push(at(source).y - at(target).y)
        }
      }
    }
    if (alsoCalls || callers.size < 2) continue
    offsets.sort((a, b) => a - b)
    const shift = Math.max(0, offsets[Math.floor((offsets.length - 1) / 2)])
    moveDown(only, shift)
  }
  // A lower branch with a single exit can meet its provider on the same row.
  // It may only consume the empty space below its own column.
  for (const column of cols) {
    if (column.length < 2) continue
    const last = column.at(-1)!
    const links = last.members
      .flatMap((m) => ports.get(m.id)!)
      .filter(
        ({ edge }) =>
          owner.get(edge.source.module) !== owner.get(edge.target.module)
      )
    if (links.length !== 1 || links[0].type !== "source") continue
    const { source, target } = links[0].edge
    if (owner.get(target.module)!.col !== last.col + 1) continue
    const delta = at(target).y - at(source).y
    if (delta > 0 && delta <= groupGap) moveDown(last, delta)
  }
  for (const f of frames) {
    obstacles.push({ ...f, height: f.headerHeight })
    lanes.add(f.y - 16)
    lanes.add(f.y + f.height + 14)
    bottom = Math.max(bottom, f.y + f.height)
  }
  for (const card of cards.values()) {
    obstacles.push(card)
    lanes.add(card.y - 8)
  }
  // Avoid collinear runs from opposite sides of a gutter. A true matching pair may
  // align exactly. Distinct dependencies entering at similar heights stay distinguishable.
  for (const items of visits.values()) {
    const occupied: { y: number; wire: Wire }[] = []
    for (const v of items)
      for (const p of [v.wire.source, v.wire.target]) {
        if (visits.get(p.seam) !== items) continue
        const card = cards.get(p.module)!,
          y = card.y + p.offset
        const neighbors = ports
          .get(p.module)!
          .filter((other) => other !== p && other.side === p.side)
        const fits = (n: number) =>
          n >= card.y + 6 &&
          n <= card.y + card.height - 6 &&
          neighbors.every((other) => {
            const otherY = card.y + other.offset
            const lowerPort = n < otherY ? other : p
            return (
              Math.abs(n - otherY) >=
              (lowerPort.type === "target" ? LABEL_H + 3 : 12)
            )
          })
        const candidates = [0, 6, -6, 4, -4, 2, -2, 1, -1, 3, -3, 5, -5]
          .map((d) => y + d)
          .filter(fits)
        const clear = (n: number) =>
          Math.min(
            100,
            ...occupied
              .filter((o) => o.wire !== v.wire)
              .map((o) => Math.abs(o.y - n))
          )
        const match = occupied.find(
          (o) =>
            o.wire === v.wire &&
            Math.abs(o.y - y) <= 12 &&
            fits(o.y) &&
            clear(o.y) >= 6
        )
        const placed =
          match?.y ??
          candidates.find((n) => clear(n) >= 6) ??
          candidates.sort((a, b) => clear(b) - clear(a))[0] ??
          y
        p.offset = placed - card.y
        occupied.push({ y: placed, wire: v.wire })
      }
  }
  const centers = new Map<Wire, Point>(),
    labelRects = new Map<ModuleDependency, Rect>()
  for (const w of wires) {
    const a = at(w.source),
      b = at(w.target),
      left = w.target.side === "left",
      group = owner.get(w.target.module)!
    let x: number, y: number
    if (w.local) {
      const down = w.source.side === "bottom",
        siblings = after.get(down ? w.source.module : w.target.module)!
      x = a.x + (down ? 1 : -1) * (LOCAL_LABEL_GAP + w.width / 2)
      y =
        (a.y + b.y) / 2 +
        LABEL_H / 2 +
        (siblings.indexOf(w) - (siblings.length - 1) / 2) * 31
    } else {
      const frame = frameOf.get(group.id)!
      const inside = w.target.seam.startsWith("group-")
      const border = inside ? b.x : left ? frame.x : frame.x + frame.width
      x = border + (left ? -1 : 1) * (DOCK_GAP + w.width / 2)
      y = b.y
    }
    centers.set(w, { x, y })
    const box = {
      x: x - w.width / 2,
      y: y - LABEL_H - 2,
      width: w.width,
      height: LABEL_H,
    }
    obstacles.push(box)
    labelRects.set(w.dependency, box)
  }
  const railOf = new Map<PortSlot, number>()
  const shared = (w: Wire, x: number) => {
    const a = at(w.source),
      b = at(w.target)
    return bendPoints([a, { x, y: a.y }, { x, y: b.y }, b])
  }
  for (const [key, items] of visits) {
    // Order the vertical segments like the fan they serve. Improve crossings by
    // exchanging tracks; already ordered two-bend links can never grow extra turns.
    const rails = items.map((v) => v.rail)
    items.sort((l, r) => {
      const a = at(l.wire.source),
        b = at(l.wire.target),
        c = at(r.wire.source),
        d = at(r.wire.target)
      const dir1 = b.y >= a.y ? 1 : -1,
        dir2 = d.y >= c.y ? 1 : -1
      return dir1 - dir2 || dir1 * (c.y - a.y) || dir1 * (d.y - b.y)
    })
    items.forEach((v, i) => {
      v.rail = rails[i]
    })
    if (items.length < 65) {
      for (let pass = 0; pass < items.length; pass++) {
        let changed = false
        for (let i = 1; i < items.length; i++) {
          const a = items[i - 1],
            b = items[i]
          if (
            a.wire.source.seam !== a.wire.target.seam ||
            b.wire.source.seam !== b.wire.target.seam
          )
            continue
          const current = conflicts(
            shared(a.wire, a.rail),
            shared(b.wire, b.rail)
          )
          if (
            current &&
            conflicts(shared(a.wire, b.rail), shared(b.wire, a.rail)) < current
          ) {
            ;[a.rail, b.rail] = [b.rail, a.rail]
            ;[items[i - 1], items[i]] = [b, a]
            changed = true
          }
        }
        if (!changed) break
      }
    }
    for (const v of items)
      for (const p of [v.wire.source, v.wire.target])
        if (p.seam === key) railOf.set(p, v.rail)
  }
  let top = 0
  const fixed: { wire: Wire; points: Point[] }[] = []
  // Long edges can span many ranks. Index already occupied runs for clearance;
  // reserve the more expensive crossing optimization for smaller diagrams.
  const parallel = new Map<string, { wire: Wire; from: number; to: number }[]>()
  const line = (a: Point, b: Point) => {
    const horizontal = a.y === b.y
    const key = horizontal ? `y${a.y}` : `x${a.x}`
    const first = horizontal ? a.x : a.y,
      last = horizontal ? b.x : b.y
    return { key, from: Math.min(first, last), to: Math.max(first, last) }
  }
  const reserve = (wire: Wire, points: Point[]) => {
    fixed.push({ wire, points })
    for (const { a, b } of segments(points)) {
      const { key, from, to } = line(a, b)
      const intervals = parallel.get(key) ?? []
      intervals.push({ wire, from, to })
      parallel.set(key, intervals)
    }
  }
  const dense = wires.length > 80
  const routeCost = (w: Wire, points: Point[]) => {
    if (!dense)
      return fixed.reduce(
        (sum, p) => sum + (p.wire === w ? 0 : conflicts(points, p.points) * 48),
        0
      )
    let overlap = 0
    for (const { a, b } of segments(points)) {
      const { key, from, to } = line(a, b)
      for (const other of parallel.get(key) ?? [])
        if (other.wire !== w)
          overlap += Math.max(
            0,
            Math.min(to, other.to) - Math.max(from, other.from)
          )
    }
    return overlap * 10000
  }
  const paths = new Map<Wire, Point[]>()
  for (const w of wires) {
    if (w.local || w.source.seam === w.target.seam) {
      const points = w.local
        ? [at(w.source), at(w.target)]
        : shared(w, railOf.get(w.source)!)
      paths.set(w, points)
      reserve(w, points)
    } else {
      // Even an unrouted wire needs a clear straight exit and entry at its assigned ports.
      for (const slot of [w.source, w.target]) {
        const tip = at(slot)
        reserve(w, [tip, { x: railOf.get(slot)!, y: tip.y }])
      }
    }
  }
  for (const w of wires) {
    if (paths.has(w)) continue
    const a = at(w.source),
      b = at(w.target),
      left = railOf.get(w.source)!,
      right = railOf.get(w.target)!
    const foreign = frames.filter(
      (g) =>
        g.id !== owner.get(w.source.module)!.id &&
        g.id !== owner.get(w.target.module)!.id
    )
    // Subsystems can refer to one another without a module-level cycle.
    // Reach an earlier column below the drawing and still enter its left face.
    const earlier =
      owner.get(w.target.module)!.col <= owner.get(w.source.module)!.col
    const lanesToTry = earlier
      ? [bottom + 24]
      : new Set([a.y, b.y, ...lanes, top - 24, bottom + 24])
    let best: Point[] | undefined,
      bestCost = Infinity
    for (const y of lanesToTry) {
      const l = { x: left, y },
        r = { x: right, y }
      if ([...obstacles, ...foreign].some((box) => intersects(l, r, box)))
        continue
      const path = bendPoints([
        a,
        { x: left, y: a.y },
        l,
        r,
        { x: right, y: b.y },
        b,
      ])
      const cost =
        Math.abs(a.y - y) +
        Math.abs(b.y - y) +
        path.length * 16 +
        routeCost(w, path)
      if (cost < bestCost) {
        best = path
        bestCost = cost
      }
    }
    const points = best!
    paths.set(w, points)
    reserve(w, points)
    for (const p of points) {
      top = Math.min(top, p.y)
      bottom = Math.max(bottom, p.y)
    }
  }
  const routes = wires.map((w) => ({
    id: w.id,
    dependency: w.dependency,
    sourceHandle: w.source.id,
    targetHandle: w.target.id,
    points: paths.get(w)!,
    labelAt: centers.get(w)!,
    labelLimit: w.labelLimit,
  }))
  // Only presentation data leaves the layout; the routing records reference each other.
  const exposed = new Map(
    [...ports].map(([id, slots]) => [
      id,
      slots.map(({ id, type, side, offset }): ModulePort => ({
        id,
        type,
        side,
        offset,
      })),
    ])
  )
  if (narrow)
    bottom += dockStackedLinks(cards, frames, exposed, routes, labelRects)
  return {
    frames,
    modules: cards,
    routes,
    ports: exposed,
    incoming,
    outgoing,
    labelRects,
    top,
    bottom,
    width: right,
  }
}
