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
    assert.match(await page.locator(".scene-branch-label").innerText(), /Item can be removed/);
    const occurrence = encodeURIComponent(JSON.stringify(["cart", "lifecycle", "remove"]));
    await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command`).filter({ hasText: "RemoveItem" }).click();
    const details = page.getByLabel("Scene links");
    await page.locator(".react-flow__edge.value-source").waitFor();
    await page.getByLabel("Edge visibility", { exact: true }).selectOption("intra-slice");
    assert.equal(await page.locator(".react-flow__edge.scene-branch, .react-flow__edge.value-source").count(), 0);
    await page.getByLabel("Edge visibility", { exact: true }).selectOption("all");
    await page.locator(".react-flow__edge.value-source").waitFor();
    await details.getByText("Example value: \"L1\"").first().waitFor();
    assert.equal(await details.getByText("Example value: \"L2\"").count(), 0);
    await details.getByRole("button", { name: /ItemAdded.lineId/ }).first().click();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","add-first"]').waitFor();
    await page.getByRole("button", { name: /back/i }).first().click();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","remove"]').waitFor();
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

test("approved request: navigate from both order outcomes to their stock examples", async () => {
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
  } : file);
  files.push({ path: warehouseSlice, content: modelFiles.find((file) => file.path === slicePath).content.replace("actors: [customer]", "actors: [warehouse]") });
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
    await page.locator(`.react-flow__node[data-id$="${occurrence}"] .em-node-command`).filter({ hasText: "RemoveItem" }).click();
    assert.equal(await page.locator(".react-flow__edge.scene-branch, .react-flow__edge.value-source").count(), 0);
    await page.getByLabel("Scene links").getByRole("button", { name: /ItemAdded.lineId/ }).first().click();
    await page.getByText("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.").waitFor();
    await page.getByLabel("Slice occurrence").getByText('["cart","lifecycle","remove"]').waitFor();
    await page.locator(".actor-filter summary").click();
    assert.equal(await page.getByLabel("warehouse", { exact: true }).isChecked(), true);
  } finally { await context.close(); }
});
