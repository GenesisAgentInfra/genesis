import assert from "node:assert/strict"
import { after, test } from "node:test"
import { createServer } from "vite"

const server = await createServer({
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "silent",
})
after(() => server.close())
const { subsystemLayout } = await server.ssrLoadModule(
  "/src/architecture/subsystems.ts"
)

const { crossingMasks } = await server.ssrLoadModule(
  "/src/architecture/crossings.ts"
)
const { architectureDrawing } = await server.ssrLoadModule(
  "/src/architecture/drawing.ts"
)

function system(groups, links) {
  return {
    system: { name: "Operations" },
    subsystems: Object.keys(groups).map((id) => ({ id, name: id })),
    modules: Object.entries(groups).flatMap(([subsystem, ids]) =>
      ids.map((id) => ({
        id,
        subsystem,
        name: id,
        responsibility: "Read orders",
        input: "Order",
        outcome: "Status",
        evidence: [],
      }))
    ),
    dependencies: links.map(([source, target]) => ({
      source,
      target,
      label: "Get a validated result",
      evidence: [],
    })),
  }
}

function tip({ x, y, width, height }, { side, offset }) {
  if (side === "top" || side === "bottom")
    return { x: x + offset, y: y + (side === "bottom" ? height : 0) }
  return { x: x + (side === "right" ? width : 0), y: y + offset }
}

function separateRuns(routes) {
  const byLine = new Map()
  for (const route of routes) {
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1],
        b = route.points[i]
      assert.ok(a.x === b.x || a.y === b.y)
      const horizontal = a.y === b.y
      const key = horizontal ? `y${a.y}` : `x${a.x}`
      const values = horizontal ? [a.x, b.x] : [a.y, b.y]
      const lo = Math.min(...values),
        hi = Math.max(...values)
      const runs = byLine.get(key) ?? []
      for (const run of runs)
        assert.ok(
          hi <= run.lo || lo >= run.hi,
          `${route.id} shares a run with ${run.id}`
        )
      runs.push({ lo, hi, id: route.id })
      byLine.set(key, runs)
    }
  }
}

const callers = Array.from({ length: 12 }, (_, i) => `caller-${i}`)
const providers = Array.from({ length: 10 }, (_, i) => `provider-${i}`)
test("a crowded phone diagram uses horizontal lanes to preserve the direction of every arrow", () => {
  const inputs = Array.from({ length: 18 }, (_, i) => `input-${i}`)
  const data = system(
    { inputs, records: ["store"] },
    inputs.map((id) => [id, "store"])
  )
  const drawing = architectureDrawing(data, true)
  assert.equal(drawing.stacked, false)
  assert.equal(drawing.edges.length, inputs.length)
  const ports = new Set()
  for (const edge of drawing.edges) {
    const pts = edge.data.points
    assert.ok(pts.at(-1).x > pts.at(-2).x)
    ports.add(edge.targetHandle)
  }
  assert.equal(ports.size, inputs.length)
})
const fan = system(
  { request: callers, routing: ["router"], storage: providers },
  [
    ...callers.map((id) => [id, "router"]),
    ...providers.map((id) => ["router", id]),
    ["caller-1", "provider-6"],
    ["provider-8", "caller-2"],
  ]
)

for (const narrow of [false, true]) {
  test(`every dependency gets a distinct port on the card border at high fan-in and fan-out (${narrow ? "stacked" : "wide"})`, () => {
    const { modules, ports, routes } = subsystemLayout(fan, narrow)
    assert.equal(ports.get("router").length, callers.length + providers.length)
    assert.equal(routes.length, fan.dependencies.length)
    for (const route of routes) {
      for (const [type, point, handle] of [
        ["source", route.points[0], route.sourceHandle],
        ["target", route.points.at(-1), route.targetHandle],
      ]) {
        const id = route.dependency[type],
          card = modules.get(id)
        const port = ports.get(id).find((p) => p.id === handle)
        assert.equal(port.type, type)
        assert.deepEqual(point, tip(card, port))
      }
    }
    for (const [id, slots] of ports) {
      const card = modules.get(id)
      for (const side of ["left", "right", "top", "bottom"]) {
        const limit =
          side === "left" || side === "right" ? card.height : card.width
        const offsets = slots
          .filter((p) => p.side === side)
          .map((p) => p.offset)
          .sort((a, b) => a - b)
        for (const [i, offset] of offsets.entries()) {
          assert.ok(offset > 0 && offset < limit)
          if (i)
            assert.ok(
              offset - offsets[i - 1] >= 12,
              `ports on ${id} are too close`
            )
        }
      }
    }
    separateRuns(routes)
  })
}

test("desktop dependencies read rightward between subsystems and downward inside them", () => {
  const diagram = system(
    {
      model: ["python", "agent"],
      review: ["impact", "proof"],
      source: ["scanner", "index"],
      delivery: ["export", "reader"],
    },
    [
      ["python", "scanner"],
      ["agent", "index"],
      ["index", "scanner"],
      ["python", "impact"],
      ["agent", "impact"],
      ["impact", "proof"],
      ["export", "impact"],
      ["export", "reader"],
    ]
  )
  const { frames, routes } = subsystemLayout(diagram, false)
  const get = (id) => frames.find((g) => g.id === id)
  assert.equal(get("model").x, get("delivery").x)
  assert.ok(get("model").x < get("source").x)
  assert.ok(get("review").x > get("model").x)
  assert.ok(get("model").y < get("delivery").y)
  assert.ok(routes.every((route) => route.points.length <= 4))
  for (const { points } of routes) {
    const end = points.at(-1),
      before = points.at(-2)
    assert.ok(end.x > before.x || end.y > before.y)
  }
  const straight = routes.filter((route) => route.points.length === 2)
  assert.deepEqual(
    straight.map(({ dependency: e }) => [e.source, e.target]),
    [
      ["python", "scanner"],
      ["agent", "index"],
      ["index", "scanner"],
      ["impact", "proof"],
      ["export", "impact"],
      ["export", "reader"],
    ]
  )
  assert.equal(
    crossingMasks(routes.map((r) => ({ id: r.id, data: r }))).size,
    1
  )
  separateRuns(routes)
})

test("interleaved and disjoint providers both follow their callers", () => {
  const groups = {
    archive: ["history"],
    jobs: ["clock"],
    api: ["open", "update", "cancel"],
    store: ["commit"],
  }
  const diagram = system(groups, [
    ["open", "history"],
    ["cancel", "history"],
    ["update", "commit"],
    ["clock", "commit"],
  ])
  const positions = (data, narrow = false) =>
    new Map(subsystemLayout(data, narrow).frames.map((g) => [g.id, g.x]))
  const x = positions(diagram)
  assert.ok(x.get("api") < x.get("archive") && x.get("api") < x.get("store"))
  assert.equal(x.get("api"), x.get("jobs"))
  assert.equal(new Set(positions(diagram, true).values()).size, 1)
  const disjoint = system(groups, [
    ["open", "history"],
    ["update", "history"],
    ["cancel", "commit"],
    ["clock", "commit"],
  ])
  assert.equal(new Set(positions(disjoint).values()).size, 2)
})

test("a tall subsystem does not leave an empty row in the adjacent column", () => {
  const diagram = system(
    { tall: callers, short: ["one"], next: ["two"], last: ["three"] },
    []
  )
  const { frames } = subsystemLayout(diagram, false)
  const [tall, short, next, last] = ["tall", "short", "next", "last"].map(
    (id) => frames.find((frame) => frame.id === id)
  )
  assert.equal(last.x, short.x)
  assert.ok(last.y < tall.y + tall.height)
  assert.ok(next.y >= tall.y + tall.height)
})

test("mutual subsystem dependencies arrive rightward without inventing a module cycle", async () => {
  const architecture = system(
    { orders: ["checkout", "quote"], stock: ["reserve", "release"] },
    [
      ["checkout", "reserve"],
      ["release", "quote"],
    ]
  )
  const { architectureDrawing } = await server.ssrLoadModule(
    "/src/architecture/drawing.ts"
  )
  const { edges, groups } = architectureDrawing(architecture)
  assert.equal(edges.length, 2)
  assert.ok(edges.every((edge) => !edge.data.back))
  const feedback = edges.find(
    (edge) => edge.data.dependency.source === "release"
  ).data.points
  assert.ok(
    Math.max(...feedback.map((p) => p.y)) >
      Math.max(...groups.map((g) => g.y + g.height))
  )
  for (const edge of edges) {
    const [a, b] = edge.data.points.slice(-2)
    assert.ok(b.x > a.x && a.y === b.y)
  }
})

test("a local cycle follows the same traversal as its return-edge marker", async () => {
  const architecture = system(
    { intake: ["api"], workers: ["commit", "check"] },
    [
      ["api", "check"],
      ["commit", "check"],
      ["check", "commit"],
    ]
  )
  const { architectureDrawing } = await server.ssrLoadModule(
    "/src/architecture/drawing.ts"
  )
  const { edges } = architectureDrawing(architecture)
  const returns = edges.filter((edge) => edge.data.back)
  assert.deepEqual(
    returns.map((e) => e.data.dependency.source),
    ["commit"]
  )
  for (const edge of edges.filter((e) => e.data.dependency.source !== "api")) {
    const [a, b] = edge.data.points
    assert.equal(a.x, b.x)
    assert.equal(b.y < a.y, edge.data.back)
  }
})

test("a stacked dependency leaves through the gutter and arrives from above", () => {
  const diagram = system({ orders: ["submit"], stock: ["reserve"] }, [
    ["submit", "reserve"],
  ])
  const { frames, routes, ports, labelRects } = subsystemLayout(diagram, true)
  assert.equal(frames[0].x, frames[1].x)
  assert.ok(frames[0].x <= 32)
  assert.equal(ports.get("submit")[0].side, "right")
  assert.equal(ports.get("reserve")[0].side, "top")
  const points = routes[0].points
  assert.equal(points.at(-1).x, points.at(-2).x)
  assert.ok(points.every((p, i) => !i || p.y >= points[i - 1].y))
  const target = frames.find((frame) => frame.id === "stock")
  assert.ok(labelRects.get(routes[0].dependency).x >= target.x + target.width)
})

test("stacked provider chains retain their dependency order for every caller order", () => {
  const groups = { api: ["open", "close"], files: ["read", "verify"] }
  const paired = [
    ["open", "read"],
    ["close", "verify"],
  ]
  const upward = ["verify", "read"]
  const positions = (links) =>
    subsystemLayout(system(groups, links), true).modules
  const improved = positions([...paired, upward])
  assert.ok(improved.get("verify").y < improved.get("read").y)
  const alreadyNested = positions([
    ["open", "verify"],
    ["close", "read"],
    upward,
  ])
  assert.ok(alreadyNested.get("verify").y < alreadyNested.get("read").y)
  const bidirectional = positions([...paired, upward, ["read", "verify"]])
  assert.ok(bidirectional.get("read").y < bidirectional.get("verify").y)
  const unconnected = positions(paired)
  assert.ok(unconnected.get("read").y < unconnected.get("verify").y)
})

test("a stacked fan lands on distinct top ports beside an adjacent module connection", () => {
  const diagram = system(
    { requests: ["a", "b", "c"], records: ["accept", "save"] },
    [
      ["a", "save"],
      ["b", "save"],
      ["c", "save"],
      ["accept", "save"],
    ]
  )
  const { modules, ports, routes } = subsystemLayout(diagram, true)
  const ends = ports.get("save")
  assert.ok(ends.every((p) => p.side === "top"))
  assert.equal(new Set(ends.map((p) => p.offset)).size, 4)
  const local = routes.find((r) => r.dependency.source === "accept")
  assert.equal(
    local.points.at(-1).x,
    modules.get("save").x + modules.get("save").width / 2
  )
  for (const route of routes) {
    assert.ok(route.points.at(-1).y > route.points.at(-2).y)
    assert.equal(route.points.at(-1).x, route.points.at(-2).x)
  }
  separateRuns(routes)
})
