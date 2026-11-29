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

function draw(dependencies, narrow) {
  return subsystemLayout(
    {
      system: { name: "Orders" },
      subsystems: [{ id: "orders", name: "Ordering" }],
      modules: ["intake", "status"].map((id) => ({
        id,
        name: id,
        subsystem: "orders",
      })),
      dependencies: dependencies.map(([source, target, label]) => ({
        source,
        target,
        label,
      })),
    },
    narrow
  )
}

for (const narrow of [false, true]) {
  const format = narrow ? "mobile" : "desktop"
  test(`an adjacent dependency points down along both card centres regardless of input order (${format})`, () => {
    for (const link of [
      ["intake", "status", "Read"],
      ["status", "intake", "Save"],
    ]) {
      const {
        routes: [route],
        modules,
      } = draw([link], narrow)
      const [origin, tip] = route.points
      assert.equal(route.points.length, 2)
      assert.ok(origin.y < tip.y)
      for (const card of modules.values()) {
        assert.equal(origin.x, card.x + card.width / 2)
        assert.equal(tip.x, card.x + card.width / 2)
      }
      assert.equal(route.labelLimit, undefined)
    }
  })

  test(`reciprocal dependencies have symmetric ports and captions outside both lines (${format})`, () => {
    const caption = "Deliver an acknowledged and validated operation"
    const { modules, routes, labelRects } = draw(
      [
        ["intake", "status", caption],
        ["status", "intake", caption],
      ],
      narrow
    )
    const top = modules.get("intake"),
      bottom = modules.get("status")
    const [left, right] = routes.toSorted(
      (a, b) => a.points[0].x - b.points[0].x
    )
    const leftX = left.points[0].x,
      rightX = right.points[0].x
    assert.ok(rightX - leftX >= 12)
    assert.equal((leftX + rightX) / 2, top.x + top.width / 2)
    const leftCaption = labelRects.get(left.dependency),
      rightCaption = labelRects.get(right.dependency)
    assert.ok(
      leftCaption.x + leftCaption.width < leftX && rightCaption.x > rightX
    )
    for (const edge of routes) {
      const box = labelRects.get(edge.dependency)
      assert.equal(box.width, edge.labelLimit)
      assert.ok(box.x >= top.x && box.x + box.width <= top.x + top.width)
      assert.ok(box.y >= top.y + top.height && box.y + box.height < bottom.y)
    }
  })
}
