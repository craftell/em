import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";
import { chromium } from "playwright";
import { loadEventModelProjectFromFiles } from "@emviz/parser";

const slicePath = "event-model/features/cart/cart.slice.yaml";
const modelFiles = [
  { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
  { path: "event-model/events.yaml", content: "events:\n  ItemAdded:\n    fields: 'lineId: string'\n" },
  { path: slicePath, content: `slice: Cart
screen:
  name: Cart
  actors: [customer]
  executes: [AddItem, RemoveItem]
commands:
  - name: AddItem
    fields: 'lineId: string'
    produces: [ItemAdded]
  - name: RemoveItem
    fields: 'lineId: string'
    produces: []
` },
  { path: "event-model/features/cart/cart.feature.yaml", content: `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [${slicePath}]
timelines:
  - id: lifecycle
    name: Cart lifecycle
    steps:
      - id: add-first
        story: cart
        slice: ${slicePath}
        event_values: { ItemAdded: { lineId: L1 } }
        branches:
          - condition: Item can be removed
            to: { step: remove }
            basis: [{ step: add-first, event: ItemAdded, field: lineId }]
      - id: add-second
        story: cart
        slice: ${slicePath}
        after: [add-first]
        event_values: { ItemAdded: { lineId: L2 } }
      - id: remove
        story: cart
        slice: ${slicePath}
        after: [add-second]
        value_sources:
          - to: { command: RemoveItem, field: lineId }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]
` }
];
const project = loadEventModelProjectFromFiles(modelFiles);
let server, browser, url;
before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

async function waitForViewport(page) {
  await page.evaluate(() => new Promise((resolve) => {
    let last = "", stable = 0;
    const frame = () => {
      const current = getComputedStyle(document.querySelector(".react-flow__viewport")).transform;
      stable = current === last ? stable + 1 : 0;
      last = current;
      if (stable >= 4) resolve(); else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
}

async function conditionsInsideCanvas(page, count) {
  await page.waitForFunction((expected) => {
    const canvas = document.querySelector(".react-flow")?.getBoundingClientRect();
    const labels = [...document.querySelectorAll(".scene-branch-label")];
    return canvas && labels.length === expected && labels.every((label) => {
      const rect = label.getBoundingClientRect();
      return rect.left >= canvas.left && rect.right <= canvas.right && rect.top >= canvas.top && rect.bottom <= canvas.bottom;
    });
  }, count);
}

test("approved request: trace removal to L1 and return to its scene", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? project : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    await page.locator(".react-flow__edge.scene-branch").waitFor();
    const second = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "add-second"]));
    await page.locator(`.react-flow__node[data-id$="${second}"] .group-story .story-toggle`).click();
    assert.match(await page.locator(".scene-branch-label").innerText(), /Item can be removed/);
    const occurrence = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "remove"]));
    await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command`).filter({ hasText: "RemoveItem" }).click();
    const details = page.getByLabel("Scene links");
    await page.locator(".react-flow__edge.value-source").waitFor();
    const first = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "add-first"]));
    const sourceId = await page.locator(`.react-flow__node[data-id$="${first}"]:has(.em-node-event)`).getAttribute("data-id");
    const receiverId = await page.locator(`.react-flow__node[data-id$="${occurrence}"]:has(.em-node-command)`).filter({ hasText: "RemoveItem" }).getAttribute("data-id");
    assert.equal(await page.locator(".react-flow__edge.value-source").getAttribute("aria-label"), `Edge from ${sourceId} to ${receiverId}`);
    await page.getByLabel("Edge visibility", { exact: true }).selectOption("intra-slice");
    assert.equal(await page.locator(".react-flow__edge.scene-branch, .react-flow__edge.value-source").count(), 0);
    await page.getByLabel("Edge visibility", { exact: true }).selectOption("all");
    await page.locator(".react-flow__edge.value-source").waitFor();
    const source = details.getByRole("group", { name: "Value source for lineId" });
    await source.getByText("Example value: \"L1\"").waitFor();
    assert.equal(await source.getByText("Example value: \"L2\"").count(), 0);
    const firstToggle = page.locator(`.react-flow__node[data-id$="${first}"] .group-story .story-toggle`);
    await firstToggle.click();
    assert.equal(await firstToggle.getAttribute("aria-expanded"), "false");
    const beforeCamera = await page.locator(".react-flow__viewport").getAttribute("style");
    await source.getByRole("button", { name: /ItemAdded.lineId/ }).click();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","add-first"]').waitFor();
    await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: "ItemAdded", exact: true }).waitFor();
    await page.locator(`.react-flow__node[data-id$="${first}"] .em-node-event.selected`).waitFor();
    assert.equal(await firstToggle.getAttribute("aria-expanded"), "true");
    await page.getByRole("button", { name: /back/i }).first().click();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","remove"]').waitFor();
    await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: "RemoveItem", exact: true }).waitFor();
    await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command.selected`).filter({ hasText: "RemoveItem" }).waitFor();
    assert.equal(await firstToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), beforeCamera);
    assert.equal(await page.locator(`.react-flow__node[data-id$="${second}"] .group-story .story-toggle`).getAttribute("aria-expanded"), "false");
    await firstToggle.click();
    for (const step of ["add-first", "remove"]) {
      const id = encodeURIComponent(JSON.stringify(["cart", "lifecycle", step]));
      await page.locator(`.react-flow__node[data-id$="${id}"] .group-story .story-toggle`).click();
      assert.equal(await page.locator(".react-flow__edge.value-source").count(), 1, `source remains connected after collapsing ${step}`);
      assert.equal(await page.locator(".react-flow__edge.scene-branch").count(), 1);
    }
    for (const lane of ["集約", "展開", "現行配置"]) {
      await page.getByRole("button", { name: lane, exact: true }).click();
      assert.equal(await page.locator(".react-flow__edge.value-source").count(), 1, `source remains connected in ${lane}`);
      assert.equal(await page.locator(".react-flow__edge.scene-branch").count(), 1);
    }
  } finally { await context.close(); }
});

test("approved request: navigate both outcomes; possible arrow clipping was not reproduced and this bounds check passes on the old implementation", async () => {
  const stock = "event-model/features/stock/count.slice.yaml";
  const order = "event-model/features/order/order.slice.yaml";
  const inventory = loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events:\n  StockCounted:\n    fields: 'available: number'\n" },
    { path: stock, content: "slice: Count stock\nscreen:\n  name: Stock\n  executes: [CountStock]\ncommands:\n  - name: CountStock\n    produces: [StockCounted]\n" },
    { path: order, content: "slice: Place order\nscreen:\n  name: Order\n  executes: [PlaceOrder]\ncommands:\n  - name: PlaceOrder\n    produces: []\n" },
    { path: "event-model/features/stock/stock.feature.yaml", content: `kind: feature
schema_version: 1
id: stock
name: Stock
stories:
  - id: count
    name: Count
    slices: [${stock}]
timelines:
  - id: counting
    name: Counting
    steps:
      - id: count-two
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 2 } }
      - id: count-zero
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 0 } }
` },
    { path: "event-model/features/order/order.feature.yaml", content: `kind: feature
schema_version: 1
id: order
name: Order
stories:
  - id: order
    name: Order
    slices: [${order}]
timelines:
  - id: ordering
    name: Ordering
    steps:
      - id: check
        story: order
        slice: ${order}
        branches:
          - condition: Inspect counted stock
            to: { feature: stock, timeline: counting, step: count-two }
          - condition: Available stock is at least one
            to: { step: place }
            basis: [{ feature: stock, timeline: counting, step: count-two, event: StockCounted, field: available }]
          - condition: Available stock is zero
            to: { step: reject }
            basis: [{ feature: stock, timeline: counting, step: count-zero, event: StockCounted, field: available }]
      - id: place
        story: order
        slice: ${order}
      - id: reject
        story: order
        slice: ${order}
` }
  ]);
  assert.deepEqual(inventory.modelIssues, []);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? inventory : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Ordering" }).getAttribute("value"));
    const positive = page.locator(".scene-branch-label").filter({ hasText: "Available stock is at least one" });
    const zero = page.locator(".scene-branch-label").filter({ hasText: "Available stock is zero" });
    await positive.waitFor();
    await zero.waitFor();
    const controls = page.locator(".react-flow__controls button");
    const count = await controls.count();
    for (let index = 0; index < count - 1; index++) {
      const first = await controls.nth(index).boundingBox(), next = await controls.nth(index + 1).boundingBox();
      assert.ok(first && next && first.y < next.y, "control visual order follows Tab order");
      await controls.nth(index).focus();
      await page.keyboard.press("Tab");
      assert.equal(await controls.nth(index + 1).evaluate((button) => button === document.activeElement), true);
    }
    const associations = await page.locator(".scene-branch-label").evaluateAll((labels) => labels.map((label) => {
      const edge = [...document.querySelectorAll(".react-flow__edge.scene-branch")].find((item) => item.getAttribute("data-id") === label.getAttribute("data-edge-id"));
      const path = edge?.querySelector(".react-flow__edge-path");
      if (!path) return undefined;
      const rect = label.getBoundingClientRect(), matrix = path.getScreenCTM();
      if (!matrix) return undefined;
      const length = path.getTotalLength();
      return Math.min(...Array.from({ length: 201 }, (_, index) => {
        const point = path.getPointAtLength(length * index / 200).matrixTransform(matrix);
        return Math.hypot(point.x - (rect.left + rect.width / 2), point.y - rect.bottom);
      }));
    }));
    assert.equal(associations.length, 2);
    assert.ok(associations.every((distance) => distance !== undefined && distance < 12), `each condition must be beside its own arrow: ${JSON.stringify(associations)}`);
    for (const [condition, destination] of [["Available stock is at least one", "place"], ["Available stock is zero", "reject"]]) {
      const edgeId = await page.locator(".scene-branch-label").filter({ hasText: condition }).getAttribute("data-edge-id");
      const occurrence = encodeURIComponent(JSON.stringify(["order", "ordering", destination]));
      // One evaluate, because the camera can still be animating and would move the node between two reads.
      const { endpoint, target } = await page.evaluate(({ edgeId, occurrence }) => {
        const path = [...document.querySelectorAll(".react-flow__edge.scene-branch")].find((edge) => edge.getAttribute("data-id") === edgeId)?.querySelector(".react-flow__edge-path");
        const point = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        const rect = document.querySelector(`.react-flow__node[data-id$="${occurrence}"]:has(.group-story)`)?.getBoundingClientRect();
        return { endpoint: { x: point.x, y: point.y }, target: rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
      }, { edgeId, occurrence });
      assert.ok(target && endpoint.x >= target.x - 5 && endpoint.x <= target.x + target.width + 5 && endpoint.y >= target.y - 5 && endpoint.y <= target.y + target.height + 5, `${condition} must end at ${destination}: ${JSON.stringify({ endpoint, target })}`);
    }
    const shared = await page.locator(".scene-branch-label").evaluateAll((labels) => {
      const paths = labels.map((label) => [...document.querySelectorAll(".react-flow__edge.scene-branch")].find((edge) => edge.getAttribute("data-id") === label.getAttribute("data-edge-id"))?.querySelector(".react-flow__edge-path"));
      if (paths.some((path) => !path)) return -1;
      const samples = paths.map((path) => {
        const length = path.getTotalLength(), matrix = path.getScreenCTM();
        return Array.from({ length: 181 }, (_, index) => path.getPointAtLength(length * (index + 10) / 200).matrixTransform(matrix));
      });
      const threshold = Math.abs(paths[0].getScreenCTM().a) * 2;
      return samples[0].filter((a) => samples[1].some((b) => Math.hypot(a.x - b.x, a.y - b.y) < threshold)).length;
    });
    assert.ok(shared >= 0 && shared < 5, `different branches must not share a long arrow section: ${shared}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Fit View", exact: true }).click();
    await waitForViewport(page);
    await conditionsInsideCanvas(page, 2);
    for (const lane of ["集約", "展開", "現行配置"]) {
      const camera = await page.locator(".react-flow__viewport").getAttribute("style");
      await page.getByRole("button", { name: lane, exact: true }).click();
      await waitForViewport(page);
      assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), camera, `switching to ${lane} must keep the camera`);
      if (lane === "集約") {
        // The approved request: the names read at once beside the narrow bands, over no card or button.
        const names = await page.locator(".lane-label").allInnerTexts();
        assert.ok(names.includes("Screens") && names.includes("Commands / Queries"), `lane names right after switching: ${names}`);
        const covered = await page.evaluate(() => {
          const boxes = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter((rect) => rect.width && rect.height);
          const obstacles = boxes(".react-flow__node .em-node, .story-toggle, .scene-branch-label, .react-flow__panel, .validation-fab");
          return boxes(".lane-label").filter((a) => obstacles.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
        });
        assert.equal(covered, 0, "no lane name covers a card or control");
      }
      await page.getByRole("button", { name: "Fit View", exact: true }).click();
      await waitForViewport(page);
      await conditionsInsideCanvas(page, 2);
      const bounds = await page.evaluate(() => {
        const canvas = document.querySelector('.react-flow').getBoundingClientRect();
        const nodes = [...document.querySelectorAll('.react-flow__node')].map((node) => node.getBoundingClientRect());
        const paths = [...document.querySelectorAll('.react-flow__edge.scene-branch .react-flow__edge-path')].map((path) => path.getBoundingClientRect());
        return { canvas: { left: canvas.left, right: canvas.right, top: canvas.top, bottom: canvas.bottom }, nodeLeft: Math.min(...nodes.map((node) => node.left)), paths: paths.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })) };
      });
      if (lane !== "現行配置") assert.ok(bounds.nodeLeft >= bounds.canvas.left + 175, `lane gutter must remain visible: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.paths.every((path) => path.left >= bounds.canvas.left - 1 && path.right <= bounds.canvas.right + 1 && path.top >= bounds.canvas.top - 1 && path.bottom <= bounds.canvas.bottom + 1), `branch arrows must fit: ${JSON.stringify(bounds)}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const [positiveBox, zeroBox] = await page.locator(".scene-branch-label").evaluateAll((labels) => ["Available stock is at least one", "Available stock is zero"].map((text) => {
      const rect = labels.find((label) => label.textContent.includes(text))?.getBoundingClientRect();
      return rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }));
    assert.ok(positiveBox && zeroBox, "both stock conditions are visible");
    assert.ok(positiveBox.x + positiveBox.width <= zeroBox.x || zeroBox.x + zeroBox.width <= positiveBox.x || positiveBox.y + positiveBox.height <= zeroBox.y || zeroBox.y + zeroBox.height <= positiveBox.y, `stock conditions must not cover each other: ${JSON.stringify({ positiveBox, zeroBox })}`);
    for (const [step, value, source] of [["place", "2", "count-two"], ["reject", "0", "count-zero"]]) {
      const occurrence = encodeURIComponent(JSON.stringify(["order", "ordering", step]));
      await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command`).filter({ hasText: "PlaceOrder" }).click();
      const details = page.getByLabel("Scene links");
      await details.getByRole("heading", { name: "Reached by" }).waitFor();
      await details.getByText(`Example value: ${value}`).waitFor();
      await details.getByRole("button", { name: /StockCounted.available/ }).click();
      await page.getByLabel("Slice occurrence").getByText(JSON.stringify(["stock", "counting", source])).waitFor();
      await page.getByRole("button", { name: /back/i }).first().click();
      await page.getByLabel("Slice occurrence").getByText(JSON.stringify(["order", "ordering", step])).waitFor();
    }
    const check = encodeURIComponent(JSON.stringify(["order", "ordering", "check"]));
    await page.locator(`.react-flow__node[data-id$="${check}"] .em-node-command`).filter({ hasText: "PlaceOrder" }).click();
    await page.getByLabel("Scene links").getByRole("button", { name: "Counting · count-two", exact: true }).click();
    await page.getByLabel("Slice occurrence").getByText('["stock","counting","count-two"]').waitFor();
    await page.getByRole("button", { name: /back/i }).first().click();
    await page.getByLabel("Slice occurrence").getByText('["order","ordering","check"]').waitFor();
  } finally { await context.close(); }
});

test("approved request: separate unspecified, broken and malformed sources", async () => {
  const files = modelFiles.map((file) => file.path.endsWith(".feature.yaml") ? {
    ...file,
    content: file.content.replace("from: [{ step: add-first, event: ItemAdded, field: lineId }]", "from: [{ step: missing, event: ItemAdded, field: lineId }]")
      .replace("event_values: { ItemAdded: { lineId: L2 } }", "value_sources: invalid")
  } : file);
  const invalid = loadEventModelProjectFromFiles(files);
  assert.equal(invalid.timelines.length, 1);
  assert.equal(invalid.modelIssues.filter((issue) => issue.check === "F2").length, 2);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? invalid : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    const select = async (step, command) => {
      const occurrence = encodeURIComponent(JSON.stringify(["cart", "lifecycle", step]));
      await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command`).filter({ hasText: command }).click();
    };
    const details = page.getByLabel("Scene links");
    await select("add-first", "AddItem");
    await details.getByText("Source not specified").waitFor();
    await select("remove", "RemoveItem");
    await details.getByText(/Broken reference: unknown-step/).waitFor();
    assert.equal(await details.getByRole("button", { name: /ItemAdded.lineId/ }).count(), 1, "only the valid branch basis remains navigable");
    await select("add-second", "RemoveItem");
    await details.getByText(/Invalid scene link: value_sources/).waitFor();
    assert.equal(await details.getByText("Source not specified").count(), 0);
  } finally { await context.close(); }
});

test("approved request: Actor filters hide unavailable source scenes and their lines", async () => {
  const warehouseSlice = "event-model/features/cart/warehouse.slice.yaml";
  const files = modelFiles.map((file) => file.path.endsWith(".feature.yaml") ? {
    ...file,
    content: file.content.replace(`slices: [${slicePath}]`, `slices: [${slicePath}, ${warehouseSlice}]`)
      .replace(`id: remove\n        story: cart\n        slice: ${slicePath}`, `id: remove\n        story: cart\n        slice: ${warehouseSlice}`)
      .replace("command: RemoveItem, field: lineId", "query: CartStatus, field: lineId")
      .replace("after: [add-second]", "after: [add-first]")
  } : file);
  files.push({ path: warehouseSlice, content: modelFiles.find((file) => file.path === slicePath).content.replace("actors: [customer]", "actors: [warehouse]").replace("produces: [ItemAdded]", "produces: []").replace("  executes: [AddItem, RemoveItem]", "  executes: [AddItem, RemoveItem]\n  reads: [CartStatus]") + "queries:\n  - name: CartStatus\n    fields: 'lineId: string'\n    from_events: [ItemAdded]\n" });
  const filtered = loadEventModelProjectFromFiles(files);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? filtered : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    await page.locator(".actor-filter summary").click();
    await page.getByLabel("warehouse", { exact: true }).check();
    await page.locator(".actor-filter summary").click();
    const occurrence = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "remove"]));
    await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-query`).filter({ hasText: "CartStatus" }).click();
    const producer = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "add-first"]));
    await page.locator(`.react-flow__node[data-id$="${producer}"] .em-node-event`).filter({ hasText: "ItemAdded" }).waitFor();
    assert.equal(await page.locator(".react-flow__edge.scene-branch, .react-flow__edge.value-source").count(), 0);
    await page.getByLabel("Scene links").getByRole("button", { name: /ItemAdded.lineId/ }).first().click();
    await page.getByText("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.").waitFor();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","remove"]').waitFor();
    await page.locator(".actor-filter summary").click();
    assert.equal(await page.getByLabel("warehouse", { exact: true }).isChecked(), true);
  } finally { await context.close(); }
});

test("review: show malformed branch bases and orphaned diagnostics without hiding valid links", async () => {
  const feature = modelFiles.find((file) => file.path.endsWith(".feature.yaml")).content
    .replace("event_values: { ItemAdded: { lineId: L1 } }", "event_values: { ItemAdded: { lineId: L1, missing: 1 } }")
    .replace("basis: [{ step: add-first, event: ItemAdded, field: lineId }]", `basis: [invalid, { step: add-first, event: ItemAdded, field: lineId }]
          - condition: Another route to remove
            to: { step: remove }
            basis: invalid`)
    .replace("          - to: { command: RemoveItem, field: lineId }", `          - to: { command: Missing, field: lineId }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]
          - to: { command: RemoveItem, field: missing }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]
          - to: { command: RemoveItem, field: lineId }`);
  const reviewed = loadEventModelProjectFromFiles(modelFiles.map((file) => file.path.endsWith(".feature.yaml") ? { ...file, content: feature } : file));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? reviewed : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    const branchLabel = page.locator(".scene-branch-label");
    await branchLabel.waitFor();
    assert.equal(await branchLabel.count(), 1);
    assert.match(await branchLabel.innerText(), /Item can be removed\s+Another route to remove/);
    const geometry = await branchLabel.evaluate((label) => {
      const box = (element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, text: element.textContent };
      };
      return { label: box(label), commands: [...document.querySelectorAll(".react-flow__node .em-node-command")].map(box) };
    });
    assert.ok(geometry.commands.length > 0, "expanded Command cards are visible");
    for (const box of geometry.commands) {
      assert.ok(box.width && box.height && box.text, "Command card text is visible");
      const labelBox = geometry.label;
      assert.ok(labelBox.x + labelBox.width <= box.x || box.x + box.width <= labelBox.x || labelBox.y + labelBox.height <= box.y || box.y + box.height <= labelBox.y, "branch conditions must not cover an expanded Command card");
    }
    const select = async (step, type, name) => {
      const id = encodeURIComponent(JSON.stringify(["cart", "lifecycle", step]));
      await page.locator(`.react-flow__node[data-id$="${id}"] .em-node-${type}`).filter({ hasText: name }).click();
    };
    await select("add-first", "event", "ItemAdded");
    const details = page.getByLabel("Scene links");
    await details.getByText(/Broken reference: unknown-field.*ItemAdded.missing/).waitFor();
    await details.getByText(/Invalid scene link: branches\[0\].basis\[0\]/).waitFor();
    await details.getByText(/Invalid scene link: branches\[1\].basis/).waitFor();
    assert.equal(await details.getByText("Basis not specified").count(), 0);
    await select("remove", "command", "RemoveItem");
    await details.getByText(/Broken reference: unknown-target · command Missing.lineId/).waitFor();
    await details.getByText(/Broken reference: unknown-target-field · command RemoveItem.missing/).waitFor();
    await details.getByText(/Invalid scene link: branches\[0\].basis\[0\]/).waitFor();
    await details.getByText(/Invalid scene link: branches\[1\].basis/).waitFor();
    assert.equal(await details.getByText("Basis not specified").count(), 0);
    await details.getByRole("group", { name: "Value source for lineId" }).getByText('Example value: "L1"').waitFor();
  } finally { await context.close(); }
});

test("review: attribute malformed sources only to their identified receiver", async () => {
  const files = modelFiles.map((file) => file.path === slicePath ? {
    ...file,
    content: file.content.replace("- name: RemoveItem\n    fields: 'lineId: string'", "- name: RemoveItem\n    fields: |\n      lineId: string\n      sku: string")
  } : file.path.endsWith(".feature.yaml") ? {
    ...file,
    content: file.content.replace("from: [{ step: add-first, event: ItemAdded, field: lineId }]", "from: invalid")
  } : file);
  const reviewed = loadEventModelProjectFromFiles(files);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? reviewed : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    const id = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "remove"]));
    await page.locator(`.react-flow__node[data-id$="${id}"] .em-node-command`).filter({ hasText: "RemoveItem" }).click();
    const details = page.getByLabel("Scene links");
    const line = details.getByRole("group", { name: "Value source for lineId" });
    const sku = details.getByRole("group", { name: "Value source for sku" });
    await line.getByText(/Invalid scene link: value_sources\[0\].from/).waitFor();
    assert.equal(await line.getByText("Source not specified").count(), 0);
    await sku.getByText("Source not specified").waitFor();
    assert.equal(await sku.getByText(/Invalid scene link/).count(), 0);
  } finally { await context.close(); }
});

test("review: story-only steps do not offer value sources but retain invalid declarations", async () => {
  const archive = "event-model/features/cart/archive.slice.yaml";
  const feature = modelFiles.find((file) => file.path.endsWith(".feature.yaml")).content
    .replace("timelines:\n", `  - id: archive\n    name: Archive\n    slices: [${archive}]\ntimelines:\n`)
    + "      - id: archive\n        story: archive\n        event_values: invalid\n";
  const files = modelFiles.map((file) => file.path.endsWith(".feature.yaml") ? { ...file, content: feature } : file);
  files.push({ path: archive, content: "slice: Archive\nscreen:\n  name: Archive\n  executes: [ArchiveItem]\ncommands:\n  - name: ArchiveItem\n    fields: 'lineId: string'\n    produces: []\n" });
  let reviewed = loadEventModelProjectFromFiles(files);
  assert.equal(reviewed.timelines.length, 1);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? reviewed : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(url);
    await page.locator(".react-flow__node").first().waitFor();
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    const id = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "archive"]));
    await page.locator(`.react-flow__node[data-id$="${id}"] .em-node-command`).filter({ hasText: "ArchiveItem" }).click();
    const details = page.getByLabel("Scene links");
    assert.equal(await details.getByText("Source not specified").count(), 0);
    assert.equal(await details.getByRole("heading", { name: "Value sources" }).count(), 0);
    await details.getByText(/Invalid scene link: event_values.*requires slice/).waitFor();
    reviewed = loadEventModelProjectFromFiles(files.map((file) => file.path.endsWith(".feature.yaml") ? { ...file, content: file.content.replace("        event_values: invalid\n", "") } : file));
    await page.reload();
    await page.locator(".react-flow__node").first().waitFor();
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value"));
    await page.locator(`.react-flow__node[data-id$="${id}"] .em-node-command`).filter({ hasText: "ArchiveItem" }).click();
    assert.equal(await details.getByText("Source not specified").count(), 0);
    assert.equal(await details.getByRole("heading", { name: "Value sources" }).count(), 0);
    assert.equal(await details.getByText(/Invalid scene link/).count(), 0);
  } finally { await context.close(); }
});
