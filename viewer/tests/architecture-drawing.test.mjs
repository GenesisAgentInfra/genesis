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
const { architectureDrawing } = await server.ssrLoadModule(
  "/src/architecture/drawing.ts"
)

const groups = ["Read orders", "Storage", "Jobs", "Independent configuration"]
const modules = [
  ["api", "read"],
  ["handler", "read"],
  ["cache", "storage"],
  ["db", "storage"],
  ["job", "jobs"],
  ["save", "jobs"],
  ["log", "jobs"],
  ["settings", "config"],
].map(([id, subsystem]) => ({
  id,
  subsystem,
  name: id,
  responsibility: id,
  input: "Request",
  outcome: "Acknowledgement",
  evidence: [],
}))
const architecture = {
  system: { name: "Orders" },
  subsystems: ["read", "storage", "jobs", "config"].map((id, i) => ({
    id,
    name: groups[i],
  })),
  modules,
  dependencies: [
    ["api", "handler"],
    ["handler", "api"],
    ["api", "db"],
    ["handler", "cache"],
    ["cache", "db"],
    ["db", "job"],
    ["job", "save"],
    ["save", "log"],
    ["job", "log"],
    ["log", "api"],
    ["save", "db"],
  ].map(([source, target]) => ({
    source,
    target,
    label: "Deliver an acknowledged, validated operation",
    evidence: [],
  })),
}
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height
function crosses(a, b, box) {
  if (a.x === b.x)
    return (
      a.x > box.x &&
      a.x < box.x + box.width &&
      Math.max(a.y, b.y) > box.y &&
      Math.min(a.y, b.y) < box.y + box.height
    )
  return (
    a.y > box.y &&
    a.y < box.y + box.height &&
    Math.max(a.x, b.x) > box.x &&
    Math.min(a.x, b.x) < box.x + box.width
  )
}

for (const narrow of [false, true])
  test(`subsystem routing clears every header, module and label (${narrow ? "mobile" : "desktop"})`, () => {
    const {
      frames,
      modules: nodes,
      routes,
      labelRects,
    } = subsystemLayout(architecture, narrow)
    const cards = [...nodes.values()],
      labels = [...labelRects.values()]
    assert.equal(routes.length, architecture.dependencies.length)
    assert.equal(frames.length, architecture.subsystems.length)
    assert.equal(nodes.size, architecture.modules.length)
    for (const module of architecture.modules) {
      const card = nodes.get(module.id),
        parent = frames.find((f) => f.id === module.subsystem)
      assert.ok(card.x >= parent.x && card.y >= parent.y + parent.headerHeight)
      assert.ok(
        card.x + card.width <= parent.x + parent.width &&
          card.y + card.height <= parent.y + parent.height
      )
    }
    for (const [i, f] of frames.entries())
      for (const other of frames.slice(i + 1)) assert.ok(!overlaps(f, other))
    const obstacles = [
      ...cards,
      ...frames.map((f) => ({ ...f, height: f.headerHeight })),
      ...labels,
    ]
    for (const [i, label] of labels.entries())
      for (const box of [...cards, ...labels.slice(i + 1)])
        assert.ok(!overlaps(label, box))
    for (const { dependency, points } of routes) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i]
        assert.ok(a.x === b.x || a.y === b.y)
        for (const box of obstacles)
          assert.ok(
            !crosses(a, b, box),
            `${dependency.source} → ${dependency.target} crossed ${JSON.stringify(box)}`
          )
      }
    }
    const inward = routes.find(
      (e) => e.dependency.source === "api" && e.dependency.target === "handler"
    )
    assert.equal(inward.sourceHandle, "out-bottom")
    assert.equal(inward.targetHandle, "in-top")
    assert.equal(inward.points.length, 2)
    const upward = routes.find(
      (e) => e.dependency.source === "handler" && e.dependency.target === "api"
    )
    assert.equal(upward.sourceHandle, "out-top")
    assert.equal(upward.targetHandle, "in-bottom")
  })

test("an older saved architecture preserves one ungrouped module graph", () => {
  const data = {
    modules: modules.map(({ subsystem, input, outcome, ...m }) => ({
      ...m,
      interface: "read",
      implementation: "save",
    })),
    dependencies: architecture.dependencies,
  }
  const drawing = architectureDrawing(data)
  assert.deepEqual(drawing.groups, [])
  assert.equal(drawing.nodes.length, modules.length)
  assert.equal(drawing.edges.length, architecture.dependencies.length)
})
