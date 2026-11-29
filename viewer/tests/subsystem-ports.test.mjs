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

test("desktop groups face their actual collaborators with direct two-bend routes", () => {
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
  assert.equal(get("source").x, get("review").x)
  assert.equal(get("model").y, get("source").y)
  assert.equal(get("delivery").y, get("review").y)
  assert.ok(get("source").y < get("review").y)
  assert.ok(get("model").y < get("delivery").y)
  assert.ok(routes.every((route) => route.points.length <= 4))
  separateRuns(routes)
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

test("stacked groups keep a common left margin and dock labels on the right", () => {
  const diagram = system({ orders: ["submit"], stock: ["reserve"] }, [
    ["submit", "reserve"],
  ])
  const { frames, routes, ports, labelRects } = subsystemLayout(diagram, true)
  assert.equal(frames[0].x, frames[1].x)
  assert.ok(frames[0].x <= 32)
  assert.equal(ports.get("submit")[0].side, "right")
  assert.equal(ports.get("reserve")[0].side, "right")
  const target = frames.find((frame) => frame.id === "stock")
  assert.ok(labelRects.get(routes[0].dependency).x >= target.x + target.width)
})
