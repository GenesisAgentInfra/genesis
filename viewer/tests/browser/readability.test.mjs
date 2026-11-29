import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"
import {
  inspectCards,
  inspectDependencyPorts,
  waitForMap,
} from "../../scripts/readability.mjs"

const root = new URL("../../", import.meta.url)
const asset = new URL(
  "../packages/genesis_ci/src/genesis_ci/assets/viewer/index.html",
  root
)
const slot = '<script id="genesis-data" type="application/json">null</script>'
const loadSample = async (name) =>
  JSON.parse(await readFile(new URL(`dev/sample-${name}.json`, root), "utf8"))
let browser, directory, template

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "genesis-viewer-"))
  template = await readFile(asset, "utf8")
  assert.equal(
    template.split(slot).length,
    2,
    "expected one payload slot in the shipped HTML"
  )
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  })
})
after(async () => {
  await browser?.close()
  if (directory) await rm(directory, { recursive: true, force: true })
})

async function openExport(t, payload, viewport) {
  const file = join(
    directory,
    `${viewport.width}-${payload.report ? "review" : "project"}.html`
  )
  const json = JSON.stringify(payload).replaceAll("<", "\\u003c")
  await writeFile(
    file,
    template.replace(slot, () => slot.replace("null", () => json))
  )
  const page = await browser.newPage({
    viewport,
    offline: true,
    reducedMotion: "reduce",
  })
  t.after(() => page.close())
  const pageErrors = []
  page.on("pageerror", (error) => pageErrors.push(error.message))
  t.after(() => assert.deepEqual(pageErrors, []))
  page.setDefaultTimeout(6_000)
  await page.goto(pathToFileURL(file).href)
  await waitForMap(page)
  return page
}

async function assertReadable(page, state) {
  const { cards, problems } = await page.evaluate(inspectCards)
  assert.ok(cards > 0, `${state}: expected at least one card`)
  assert.deepEqual(problems, [], state)
}

async function automaticScale(page) {
  return page
    .locator(".react-flow__viewport:visible")
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)
}

// A sparse review retains the pinned source and change evidence from the synthetic
// expense fixture. Long headings and a long summary expose fixed-box clamping.
async function sparseReview() {
  const data = await loadSample("expense")
  const change = data.report.changes[0]
  const flow = data.map.flows.find(
    (flow) => flow.flow_id === change.projection.flow_id
  )
  const step = flow.steps.find(
    (step) => step.step_id === change.projection.step_id
  )
  step.name =
    "Check the requested settlement amount against the partner expense threshold"
  flow.name = "Resolve settlement currency on a partner refund"
  flow.steps = [step]
  flow.edges = []
  data.map.flows = [flow]
  data.map.domains[0].name = "Partner settlement and reconciliation"
  data.map.domains[0].flow_ids = [flow.flow_id]
  data.report.finding_changes = []
  data.report.changes = [change]
  change.explanation.short_summary =
    "Amounts exactly at the threshold now skip manual review and proceed directly to the approval step."
  return data
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`sparse review stays readable on open, reload and inspection at ${viewport.width}px`, async (t) => {
    const payload = await sparseReview()
    const page = await openExport(t, payload, viewport)
    const firstScale = await automaticScale(page)
    assert.ok(
      firstScale >= 0.66 && firstScale <= 1.001,
      `unexpected opening zoom ${firstScale}`
    )
    await page.reload()
    await waitForMap(page)
    assert.equal(await automaticScale(page), firstScale)
    const flow = payload.map.flows[0]
    for (const name of [flow.name, payload.map.domains[0].name])
      assert.equal(await page.getByText(name, { exact: true }).count(), 1)
    const card = page.locator("[data-step-card]")
    const title = card.getByText(flow.steps[0].name, { exact: true })
    assert.equal(await title.count(), 1)
    const font = await title.evaluate((el) =>
      parseFloat(getComputedStyle(el).fontSize)
    )
    const visibleFont = font * firstScale
    assert.ok(
      font >= 12 && visibleFont <= 16,
      `step title is ${font}px at ${firstScale}x zoom (${visibleFont}px on screen)`
    )
    assert.ok(
      await card
        .getByText(payload.report.changes[0].explanation.short_summary, {
          exact: true,
        })
        .isVisible(),
      "change summary should be visible on the card"
    )
    await assertReadable(page, "overview")
    await title.click()
    const panel = page.locator("[data-panel]")
    await panel
      .getByText(payload.report.changes[0].tests.note, { exact: true })
      .waitFor()
    const link = await panel.getByRole("link").first().getAttribute("href")
    assert.ok(
      Object.values(payload.source_links).some((source) => source.url === link),
      "inspector lost the fixture's code link"
    )
    await waitForMap(page)
    await assertReadable(page, "selected change")
  })
}

test("project steps wrap Chinese, English and unbroken names", async (t) => {
  const payload = await loadSample("map")
  const steps = payload.map.flows[0].steps
  steps[0].name =
    "检查报销申请中的金额是否超过团队批准的上限，并保留此步骤的所有输入记录。".repeat(
      2
    )
  steps[1].name =
    "validate_requested_expense_threshold_and_configuration_override_".repeat(2)
  const page = await openExport(t, payload, { width: 960, height: 720 })
  await assertReadable(page, "project map")
  for (const step of steps.slice(0, 2))
    assert.equal(
      await page
        .locator("[data-step-card]")
        .getByText(step.name, { exact: true })
        .count(),
      1
    )
})

test("dense review retains readable off-map changes and compact rows", async (t) => {
  const payload = await loadSample("refund")
  const detached = payload.report.changes.find(
    (item) => item.projection.status === "unassigned"
  )
  detached.explanation.summary = "检查退款渠道返回的默认币种。".repeat(12)
  payload.report.removed_flows[0].name =
    "previous_refund_delivery_status_".repeat(5)
  const page = await openExport(t, payload, { width: 1280, height: 720 })
  await assertReadable(page, "dense review")
  assert.equal(
    await page
      .locator(".react-flow__node-offmap")
      .getByText(detached.explanation.summary, { exact: true })
      .count(),
    1
  )
  assert.equal(
    await page
      .locator(".react-flow__node-row")
      .getByText(payload.report.removed_flows[0].name, { exact: true })
      .count(),
    1
  )
  await page
    .getByRole("button", { name: "展开全部步骤", exact: true })
    .first()
    .click()
  await waitForMap(page)
  await assertReadable(page, "expanded module")
})

test("empty projects and projects with only skeleton rows finish rendering", async (t) => {
  const payload = await loadSample("map")
  for (const flow of payload.map.flows) flow.stage = "skeleton"
  const viewport = { width: 1024, height: 768 }
  const rows = await openExport(t, payload, viewport)
  assert.equal(await rows.locator("[data-step-card]").count(), 0)
  assert.equal(
    await rows.locator(".react-flow__node-row").count(),
    payload.map.flows.length
  )
  await assertReadable(rows, "row-only project")

  payload.map.flows = []
  payload.map.domains = []
  const empty = await openExport(t, payload, viewport)
  assert.deepEqual(await empty.evaluate(inspectCards), {
    cards: 0,
    problems: [],
  })
  assert.equal(
    await empty.getByText(/^(No flow to show\.|没有可以显示的流程。)$/).count(),
    1
  )
})

function architectureSample() {
  const cite = {
    evidence_id: "module-cite",
    path: "src/store.py",
    start_line: 2,
    end_line: 5,
  }
  const modules = [
    [
      "api",
      "Order API",
      "orders",
      "Accepts new orders.",
      "Order details and a customer ID.",
      "An accepted order with a tracking ID.",
    ],
    [
      "store",
      "Order store",
      "records",
      "Keeps orders available across requests.",
      "An order record or its tracking ID.",
      "A saved record or the matching order.",
    ],
    [
      "config",
      "Settings",
      "records",
      "Resolves storage settings.",
      "A deployment environment.",
      "The active storage configuration.",
    ],
  ].map(([id, name, subsystem, responsibility, input, outcome]) => ({
    id,
    name,
    subsystem,
    responsibility,
    input,
    outcome,
    evidence: [cite],
  }))
  const dependencies = [
    { source: "api", target: "store", label: "Saves an order" },
    { source: "store", target: "api", label: "Notifies the caller" },
  ].map((edge) => ({ ...edge, evidence: [cite] }))
  return {
    system: { name: "Order service" },
    subsystems: [
      { id: "orders", name: "Order intake" },
      { id: "records", name: "Record keeping" },
    ],
    modules,
    dependencies,
  }
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`the offline overview groups all modules and opens only their public contract at ${viewport.width}px`, async (t) => {
    const payload = await loadSample("map")
    payload.architecture = architectureSample()
    payload.excerpts["module-cite"] = "def save(order):"
    payload.source_links = {
      "module-cite": {
        url: "https://github.com/example/sample/blob/0123456789abcdef0123456789abcdef01234567/src/store.py#L2-L5",
        exact: true,
      },
    }
    const page = await openExport(t, payload, viewport)
    const business = page.locator('[data-view="business"]')
    const architecture = page.locator('[data-view="architecture"]')
    assert.equal(await business.getAttribute("aria-selected"), "true")
    await architecture.click()
    const drawing = page.locator("[data-architecture-diagram]")
    await drawing.waitFor()
    const card = drawing.locator('[data-architecture-module="api"]')
    await card.waitFor()
    assert.equal(await drawing.locator("[data-architecture-module]").count(), 3)
    assert.equal(
      await drawing.locator("[data-architecture-system]").innerText(),
      "Order service"
    )
    const title = await drawing
      .locator("[data-architecture-system]")
      .boundingBox()
    const count = await drawing.locator("[data-map-group-count]").boundingBox()
    const gap = count.x - (title.x + title.width)
    assert.ok(gap > 0 && gap <= 10, "the subsystem count sits beside the title")
    for (const { id, name } of payload.architecture.subsystems) {
      const group = drawing.locator(`[data-architecture-subsystem="${id}"]`)
      assert.ok((await group.innerText()).includes(name))
      const members = payload.architecture.modules.filter(
        (module) => module.subsystem === id
      )
      assert.deepEqual(
        (
          await drawing
            .locator(`[data-architecture-module][data-subsystem="${id}"]`)
            .allTextContents()
        ).sort(),
        members.map((module) => module.name).sort()
      )
    }
    assert.equal(
      await drawing
        .getByText(/Source-based interpretation|Arrows point to/)
        .count(),
      0
    )
    await drawing.locator("[data-dependency-label]").first().waitFor()
    const type = await drawing.evaluate((canvas) => {
      const system = canvas.querySelector("[data-architecture-system]")
      const size = (el) => parseFloat(getComputedStyle(el).fontSize)
      return {
        system: size(system),
        subsystem: size(
          canvas.querySelector("[data-architecture-subsystem] h2")
        ),
        module: size(
          canvas.querySelector("[data-architecture-module] span[title]")
        ),
        label: size(canvas.querySelector("[data-dependency-label]")),
        headingLines:
          system.offsetHeight / parseFloat(getComputedStyle(system).lineHeight),
      }
    })
    assert.ok(
      type.system > type.subsystem &&
        type.subsystem > type.module &&
        type.module > type.label
    )
    assert.equal(
      type.headingLines,
      1,
      "the short system name fits beside the subsystem count"
    )
    assert.deepEqual(
      (
        await drawing.locator("[data-dependency-label]").allTextContents()
      ).sort(),
      ["Notifies the caller", "Saves an order"]
    )
    assert.equal(
      await drawing.locator("path.react-flow__edge-path[marker-end]").count(),
      2
    )
    await assertReadable(page, "architecture")
    await card.click()
    const panel = page.locator("[data-architecture-details]")
    assert.equal(
      await panel.getByRole("heading", { name: "Order API" }).count(),
      1
    )
    assert.deepEqual(
      await panel.getByRole("heading", { level: 3 }).allTextContents(),
      ["职责", "输入", "结果"]
    )
    assert.deepEqual(await panel.locator("section p").allTextContents(), [
      "Accepts new orders.",
      "Order details and a customer ID.",
      "An accepted order with a tracking ID.",
    ])
    assert.equal(await panel.locator("a, details, pre").count(), 0)
    assert.deepEqual(await panel.getByRole("button").allTextContents(), [""])
    await page.keyboard.press("Escape")
    assert.equal(await panel.count(), 0)
    await business.click()
    await page.locator('[data-view="business"][aria-selected="true"]').waitFor()
    await page.goBack()
    await drawing.waitFor()
    await page.reload()
    await drawing.locator("[data-architecture-module]").first().waitFor()
    assert.equal(await architecture.getAttribute("aria-selected"), "true")
  })
}

test("a split pane frames the entire subsystem diagram across viewport widths", async (t) => {
  const payload = await loadSample("map")
  const architecture = architectureSample()
  const groups = {
    intake: ["api", "batch"],
    inventory: ["stock", "catalog"],
    review: ["audit", "checks"],
    delivery: ["report", "reader"],
  }
  architecture.subsystems = Object.keys(groups).map((id) => ({ id, name: id }))
  architecture.modules = Object.entries(groups).flatMap(([subsystem, ids]) =>
    ids.map((id) => ({ ...architecture.modules[0], id, name: id, subsystem }))
  )
  architecture.dependencies = [
    ["api", "stock", "Stock"],
    ["batch", "catalog", "Catalog"],
    ["catalog", "stock", "Look up"],
    ["api", "audit", "Review changes"],
    ["batch", "audit", "Review records"],
    ["audit", "checks", "Check"],
    ["report", "audit", "Load review"],
    ["report", "reader", "Render"],
  ].map(([source, target, label]) => ({
    source,
    target,
    label,
    evidence: architecture.modules[0].evidence,
  }))
  payload.architecture = architecture
  const page = await openExport(t, payload, { width: 760, height: 820 })
  await page.locator('[data-view="architecture"]').click()
  await page.locator("[data-architecture-system]").waitFor()
  for (const width of [760, 700, 900]) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForFunction(
      ({ width, groups }) => {
        const frames = [
          ...document.querySelectorAll("[data-architecture-subsystem]"),
        ].map((el) => el.getBoundingClientRect())
        const rightOfCaller = () => {
          const caller = document
            .querySelector('[data-architecture-subsystem="intake"]')
            .getBoundingClientRect()
          const provider = document
            .querySelector('[data-architecture-subsystem="review"]')
            .getBoundingClientRect()
          return caller.right <= provider.left
        }
        return (
          frames.length === groups &&
          frames.every((r) => r.width > 0 && r.left >= 0 && r.right <= width) &&
          (width < 760 || rightOfCaller())
        )
      },
      { width, groups: architecture.subsystems.length }
    )
    await page.waitForFunction(
      (expected) =>
        document.querySelectorAll("[data-source-module] path.map-edge")
          .length === expected,
      architecture.dependencies.length
    )
    const directions = await page
      .locator("[data-source-module] path.map-edge")
      .evaluateAll((paths) =>
        paths.map((path) => {
          const n = path.getTotalLength()
          const tip = path.getPointAtLength(n)
          const last = path.getPointAtLength(n - 1)
          return tip.x > last.x + 0.9 || tip.y > last.y + 0.9
        })
      )
    assert.equal(directions.length, architecture.dependencies.length)
    assert.ok(
      directions.every(Boolean),
      `forward arrows point right or down at ${width}px`
    )
  }
})

test("a return dependency keeps its direction and uses the business map's dashed stroke", async (t) => {
  const payload = await loadSample("map")
  payload.architecture = architectureSample()
  const page = await openExport(t, payload, { width: 1024, height: 768 })
  await page.locator('[data-view="architecture"]').click()
  const edge = (from, to) =>
    page.locator(
      `[data-source-module="${from}"][data-target-module="${to}"] path.map-edge`
    )
  const outward = edge("api", "store"),
    returning = edge("store", "api")
  await returning.waitFor({ state: "attached" })
  assert.equal(
    await outward.evaluate((p) => getComputedStyle(p).strokeDasharray),
    "none"
  )
  assert.notEqual(
    await returning.evaluate((p) => getComputedStyle(p).strokeDasharray),
    "none"
  )
  assert.ok(await returning.getAttribute("marker-end"))
})

test("each dependency has distinct endpoints and can be traced individually", async (t) => {
  const payload = await loadSample("map")
  const architecture = architectureSample()
  const reader = {
    ...architecture.modules[0],
    id: "reader",
    name: "Customer portal",
  }
  architecture.modules.push(reader)
  const cite = architecture.dependencies[0].evidence
  architecture.dependencies = [
    ["api", "store", "Save order"],
    ["reader", "store", "Read order"],
    ["config", "store", "Apply defaults"],
    ["api", "config", "Read settings"],
  ].map(([source, target, label]) => ({
    source,
    target,
    label,
    evidence: cite,
  }))
  payload.architecture = architecture
  const page = await openExport(t, payload, { width: 1440, height: 900 })
  await page.locator('[data-view="architecture"]').click()
  const edge = page.locator(
    '[data-source-module="reader"][data-target-module="store"]'
  )
  await edge.waitFor()
  await waitForMap(page)
  assert.deepEqual(await page.evaluate(inspectDependencyPorts), [])
  const name = await edge.getAttribute("aria-label")
  for (const term of ["Customer portal", "Order store", "Read order"])
    assert.ok(name.includes(term))
  const active = page.locator(".react-flow__edge-path[data-impact]")
  await edge.focus()
  await active.waitFor()
  assert.equal(await edge.locator("[data-impact]").count(), 1)
  assert.equal(await active.count(), 1)
  await page.keyboard.press("Tab")
  assert.equal(await edge.locator("[data-impact]").count(), 0)
  const point = await edge
    .locator(".react-flow__edge-path")
    .evaluate((path) => {
      const { x, y } = path
        .getPointAtLength(path.getTotalLength() - 11)
        .matrixTransform(path.getScreenCTM())
      return { x, y }
    })
  await page.mouse.move(point.x, point.y)
  await edge.locator("[data-impact]").waitFor({ state: "attached" })
  assert.equal(await active.count(), 1)
  const next = page.locator(
    '[data-source-module="api"][data-target-module="config"]'
  )
  await next.focus()
  await next.locator("[data-impact]").waitFor({ state: "attached" })
  assert.equal(await edge.locator("[data-impact]").count(), 0)
  assert.equal(await page.locator("[data-architecture-details]").count(), 0)
})

test("a saved flat map keeps its original interface", async (t) => {
  const payload = await loadSample("map")
  const { modules, dependencies } = architectureSample()
  payload.architecture = {
    modules: modules.map(({ id, name, responsibility, evidence }) => ({
      id,
      name,
      responsibility,
      evidence,
      interface: "Open an order by its identifier.",
      implementation: "Reads the order table.",
    })),
    dependencies,
  }
  const page = await openExport(t, payload, { width: 1440, height: 900 })
  await page.locator('[data-view="architecture"]').click()
  await page.locator('[data-architecture-module="api"]').click()
  assert.equal(await page.locator("[data-architecture-subsystem]").count(), 0)
  const panel = page.locator("[data-architecture-details]")
  assert.deepEqual(await panel.locator("section p").allTextContents(), [
    "Accepts new orders.",
    "Open an order by its identifier.",
  ])
  assert.equal(await panel.getByText("Reads the order table.").count(), 0)
})

test("an architecture-only export opens the diagram and uses its language", async (t) => {
  const payload = await loadSample("empty")
  payload.map.flows = []
  payload.map.findings = []
  payload.report = null
  payload.architecture = architectureSample()
  payload.architecture.modules = [
    {
      ...payload.architecture.modules[0],
      name: "订单存储",
      responsibility: "保存订单并按标识读取订单记录。",
    },
  ]
  payload.architecture.system.name = "订单系统"
  payload.architecture.subsystems = [{ id: "orders", name: "订单管理" }]
  payload.architecture.dependencies = []
  const page = await openExport(t, payload, { width: 390, height: 844 })
  assert.equal(
    await page
      .getByRole("tab", { name: "代码架构" })
      .getAttribute("aria-selected"),
    "true"
  )
  assert.ok(await page.getByRole("button", { name: /订单存储/ }).isVisible())
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN")
  await page.getByRole("tab", { name: "业务流程" }).click()
  await page.locator('[data-view="business"][aria-selected="true"]').waitFor()
  await page.reload()
  await page.locator('[data-view="business"][aria-selected="true"]').waitFor()
})

async function computed(locator, properties) {
  return locator.evaluate((element, names) => {
    const css = getComputedStyle(element)
    return Object.fromEntries(names.map((name) => [name, css[name]]))
  }, properties)
}

const surfaceAppearance = [
  "backgroundColor",
  "borderTopColor",
  "borderTopWidth",
  "borderRadius",
  "boxShadow",
]

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`code architecture shares the business canvas, cards and floating inspector at ${viewport.width}px`, async (t) => {
    const payload = await loadSample("map")
    const flow = payload.map.flows[0]
    flow.steps = flow.steps.slice(0, 2)
    flow.edges = flow.edges.slice(0, 1)
    payload.map.flows = [flow]
    payload.architecture = architectureSample()
    const page = await openExport(t, payload, viewport)
    const narrow = viewport.width < 768
    if (narrow) {
      await page
        .getByRole("button", { name: /^(切换到深色|Switch to dark)$/ })
        .click()
      await page.locator('html[data-theme="dark"]').waitFor()
    }
    const graph = page.locator(".react-flow:visible")
    const grid = page.locator(".map-grid:visible")
    const zoom = page.getByRole("button", { name: /^(放大|Zoom in)$/ })
    const close = page.getByRole("button", { name: /^(关闭|Close)$/ })
    const toolbar = page
      .locator('[data-slot="bubble-content"]:visible')
      .filter({ has: zoom })
    const edge = graph.locator("path.react-flow__edge-path[marker-end]").first()
    const businessCard = graph.locator("[data-step-card]").first()
    const capture = async (card, name) => ({
      canvas: await graph.boundingBox(),
      backdrop: await computed(grid, [
        "backgroundColor",
        "backgroundImage",
        "backgroundSize",
      ]),
      toolbar: await computed(toolbar, [
        ...surfaceAppearance,
        "gap",
        "padding",
      ]),
      zoomButton: await computed(zoom, ["height", "width", "borderRadius"]),
      card: await computed(card, surfaceAppearance),
      title: await computed(card.getByText(name, { exact: true }), [
        "fontSize",
        "lineHeight",
        "fontWeight",
        "color",
      ]),
      edge: await computed(edge, ["stroke", "strokeWidth"]),
    })
    const business = await capture(businessCard, flow.steps[0].name)
    await businessCard.click()
    const inspectorCard = (name) =>
      page
        .getByRole("heading", { name, exact: true })
        .locator('xpath=ancestor::*[@data-slot="card"][1]')
    const businessPanel = inspectorCard(flow.steps[0].name)
    await businessPanel.waitFor()
    const panelStyle = await computed(businessPanel, surfaceAppearance)
    const businessBounds = await businessPanel.boundingBox()
    await close.click()
    await businessPanel.waitFor({ state: "hidden" })
    await page.locator('[data-view="architecture"]').click()
    const module = page.locator('[data-architecture-module="api"]')
    await module.waitFor()
    await waitForMap(page)
    const architecture = await capture(module, "Order API")
    for (const key of Object.keys(business)) {
      assert.deepEqual(
        architecture[key],
        business[key],
        `${key} differs between map views`
      )
    }
    await module.focus()
    await module.press(narrow ? "Space" : "Enter")
    const modulePanel = inspectorCard("Order API")
    await modulePanel.waitFor()
    assert.deepEqual(await computed(modulePanel, surfaceAppearance), panelStyle)
    assert.deepEqual(
      await graph.boundingBox(),
      architecture.canvas,
      "opening details squeezed the graph"
    )
    const bounds = await modulePanel.boundingBox()
    const controls = await toolbar.boundingBox()
    const right = (box) => box.x + box.width
    const bottom = (box) => box.y + box.height
    assert.ok(
      Math.abs(right(bounds) - right(businessBounds)) <= 1,
      "inspector right margins differ"
    )
    assert.ok(
      narrow
        ? Math.abs(bottom(bounds) - bottom(businessBounds)) <= 1
        : Math.abs(bounds.y - businessBounds.y) <= 1,
      "inspector dock differs from the business map"
    )
    assert.ok(
      narrow ? bottom(controls) <= bounds.y : right(controls) <= bounds.x,
      "module inspector obstructs canvas controls"
    )
    await close.click()
    await modulePanel.waitFor({ state: "hidden" })
    assert.ok(
      await module.evaluate((card) => document.activeElement === card),
      "closing details should return keyboard focus to the selected module"
    )
    const initial = await automaticScale(page)
    await zoom.click()
    await page.waitForFunction((previous) => {
      const active = [
        ...document.querySelectorAll(".react-flow__viewport"),
      ].find((el) => el.checkVisibility())
      return (
        active && new DOMMatrix(getComputedStyle(active).transform).a > previous
      )
    }, initial)
  })
}
