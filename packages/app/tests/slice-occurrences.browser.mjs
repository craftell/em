import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { openSavedView } from "./fixtures/savedView.mjs";

const slicePath = "event-model/features/cart/cart.slice.yaml";
const project = loadEventModelProjectFromFiles([
  { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
  { path: "event-model/events.yaml", content: "events:\n  CartUpdated:\n    fields: 'items: string[]'\n" },
  { path: slicePath, content: `slice: Cart
screen:
  name: Cart
  actors: [customer]
  executes: [UpdateCart]
commands:
  - name: UpdateCart
    produces: [CartUpdated]
gwt:
  - name: Add cart item
    given: []
    when: []
    then: []
  - name: Remove cart item
    given: []
    when: []
    then: []
  - name: Restore cart item
    given: []
    when: []
    then: []
  - name: Reopen cart item
    given: []
    when: []
    then: []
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
      - id: add
        story: cart
        slice: ${slicePath}
        screen_state: { id: empty, name: 追加前, values: { items: [] } }
      - id: remove
        story: cart
        slice: ${slicePath}
        screen_state: { id: filled, name: 削除後, values: { items: [商品A] } }
        after: [add]
      - id: add-again
        story: cart
        slice: ${slicePath}
        screen_state: { id: refilled, name: 再追加後, values: { items: [商品A, 商品B] } }
        after: [remove]
  - id: legacy
    name: Legacy cart
    steps:
      - id: view
        story: cart
` }
]);

let server;
let browser;
let url;
before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** Waits until no card and no camera has moved for 20 frames. */
async function settle(page) {
  await page.evaluate(() => new Promise((done) => {
    let last = "", stable = 0;
    const frame = () => {
      const current = [...document.querySelectorAll(".react-flow__viewport, .react-flow__node")].map((element) => element.style.transform).join();
      stable = current === last ? stable + 1 : 0;
      last = current;
      if (stable >= 20) done(); else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
}

async function openModel(page, model = project) {
  await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? model : { findings: [], errors: 0, warnings: 0 } }));
  await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
}

for (const width of [1440, 390]) test(`slice occurrence comparison at ${width}px`, async () => {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  try {
    await openModel(page);
    const timeline = page.getByLabel("Timeline", { exact: true });
    const lifecycle = await timeline.locator("option").filter({ hasText: "Cart lifecycle" }).getAttribute("value");
    await timeline.selectOption(lifecycle);
    await page.locator(".group-slice").nth(2).waitFor();
    await settle(page);
    assert.equal(await page.locator(".group-slice").count(), 3);
    assert.deepEqual(await page.locator(".occurrence-state strong").allTextContents(), ["追加前", "削除後", "再追加後"]);
    if (width === 1440) {
      assert.match(await page.locator(".model-summary").innerText(), /\b1 slice\b/);
      assert.match(await page.locator(".model-summary").innerText(), /3 scenes/);
    }

    const viewport = page.locator(".react-flow__viewport");
    const before = await viewport.getAttribute("style");
    const removeSlice = page.locator(".group-slice").filter({ hasText: "削除後" });
    const sliceBox = await removeSlice.boundingBox();
    assert.ok(sliceBox, "remove slice is laid out");
    const screenNodes = page.locator(".react-flow__node:has(.em-node-screen)");
    const count = await screenNodes.count();
    let clicked = false;
    for (let i = 0; i < count; i++) {
      const box = await screenNodes.nth(i).boundingBox();
      if (!box) continue;
      const centerX = box.x + box.width / 2;
      if (centerX >= sliceBox.x - 5 && centerX <= sliceBox.x + sliceBox.width + 5) {
        await screenNodes.nth(i).click();
        clicked = true;
        break;
      }
    }
    assert.ok(clicked, "screen node of the remove slice is found");
    await page.getByRole("heading", { name: "Screen state", exact: true }).waitFor();
    assert.match(await page.locator(".occurrence-panel").innerText(), /削除後/);
    assert.match(await page.locator(".occurrence-panel pre").innerText(), /商品A/);
    assert.equal(await page.locator(".occurrence-list button").count(), 3);
    assert.equal(await viewport.getAttribute("style"), before, "selecting a scene does not move the camera");
    await page.locator(".occurrence-list button").filter({ hasText: "再追加後" }).click();
    assert.match(await page.locator(".occurrence-panel pre").innerText(), /商品B/);
    assert.equal(await viewport.getAttribute("style"), before, "comparison navigation does not move the camera");

    if (width === 1440) {
      const panel = page.getByRole("complementary", { name: "Node details" });
      await page.getByLabel("Search event model", { exact: true }).fill("UpdateCart");
      await page.locator(".search-results").getByRole("button", { name: "UpdateCart command", exact: true }).nth(1).click();
      await page.getByLabel("Edge visibility", { exact: true }).selectOption("all");
      assert.equal(await page.locator(".react-flow__edge.edge-active").count(), 2, "only connections of the selected command scene are highlighted");
      await panel.getByRole("button", { name: "CartUpdated", exact: true }).click();
      assert.equal(await timeline.inputValue(), lifecycle, "a canonical connection stays in the selected timeline");
      await page.getByRole("button", { name: "Collapse all stories" }).click();
      await page.getByLabel("Search event model", { exact: true }).fill("Restore cart item");
      const results = page.locator(".search-results").getByRole("button", { name: "Restore cart item gwt", exact: true });
      assert.equal(await results.count(), 3, "search includes all scenes and scenarios in collapsed stories");
      await results.nth(1).click();
      await panel.getByRole("heading", { name: "Restore cart item", exact: true }).waitFor();
      assert.match(await page.locator(".occurrence-panel").innerText(), /削除後/);
      assert.equal(await page.locator(".occurrence-list button").count(), 3);
      assert.equal(await timeline.inputValue(), lifecycle);
      await panel.getByRole("button", { name: "All scenarios" }).click();
      assert.equal(await page.locator(".gwt-all-list button").count(), 4);
      await page.locator(".gwt-all-list").getByRole("button", { name: "Remove cart item", exact: true }).click();
      await panel.getByRole("heading", { name: "Remove cart item", exact: true }).waitFor();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await panel.getByRole("heading", { name: "Restore cart item", exact: true }).waitFor();
      assert.match(await page.locator(".occurrence-panel").innerText(), /削除後/);
      await page.getByRole("button", { name: "Forward", exact: true }).click();
      await panel.getByRole("heading", { name: "Remove cart item", exact: true }).waitFor();
      assert.match(await page.locator(".occurrence-panel").innerText(), /削除後/);
      assert.equal(await timeline.inputValue(), lifecycle);
      await page.getByRole("button", { name: "Expand all stories" }).click();
    }

    if (process.env.EMVIZ_EVIDENCE_DIR) {
      await mkdir(process.env.EMVIZ_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, `occurrences-${width}.png`) });
    }
    const legacy = await timeline.locator("option").filter({ hasText: "Legacy cart" }).getAttribute("value");
    await timeline.selectOption(legacy);
    await page.locator(".group-slice").waitFor();
    assert.equal(await page.locator(".group-slice").count(), 1);
    assert.equal(await page.locator(".occurrence-state").count(), 0);
    assert.doesNotMatch(await page.locator(".model-summary").innerText(), /scenes/);
    if (width === 390) {
      const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      assert.ok(dimensions.scroll <= dimensions.width + 1, "occurrence controls do not overflow the narrow viewport");
    }
  } finally {
    await context.close();
  }
});

// Intent: a reported bug. The Screen card and a lane name covered the scene state under the Slice title.
const readableState = { id: "second_item_added_before_the_first_one_was_removed", name: "2 つ目の商品を追加したあと、最初の商品の数量を 0 にして、合計と送料がもう一度計算された" };
for (const width of [1440, 390]) test(`every scene state can be read in full in each lane layout and in a saved view at ${width}px`, async () => {
  const cart = "event-model/features/cart/update.slice.yaml", order = "event-model/features/cart/order.slice.yaml", payment = "event-model/features/cart/payment.slice.yaml";
  const model = loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events:\n  CartUpdated: {}\n  OrderPlaced: {}\n  PaymentCollected: {}\n" },
    { path: cart, content: "slice: Add item\nscreen: { name: Product, executes: [UpdateCart] }\ncommands:\n  - { name: UpdateCart, produces: [CartUpdated] }\n" },
    { path: order, content: "slice: 注文内容を確かめてから、配送先と支払い方法を選んで注文を確定する\nscreen: { name: Checkout, executes: [PlaceOrder] }\ncommands:\n  - { name: PlaceOrder, produces: [OrderPlaced] }\n" },
    { path: payment, content: "slice: Collect payment\nscreen: { type: system, name: Payment worker, executes: [CollectPayment] }\ncommands:\n  - { name: CollectPayment, produces: [PaymentCollected] }\n" },
    { path: "event-model/features/cart/shop.feature.yaml", content: `kind: feature
id: shop
schema_version: 1
name: Shop
stories:
  - { id: shopping, name: Shopping, slices: [${cart}, ${order}] }
  - { id: payment, name: Payment, slices: [${payment}] }
timelines:
  - id: checkout
    name: Checkout
    steps:
      - { id: first, story: shopping, slice: ${cart}, screen_state: { id: first-item, name: First item is added } }
      - { id: second, story: shopping, slice: ${cart}, screen_state: { id: ${readableState.id}, name: ${readableState.name} }, after: [first] }
      - { id: order, story: shopping, slice: ${order}, screen_state: { id: ready-to-order, name: 送料まで決まって注文できる }, after: [second] }
      - { id: pay, story: payment, slice: ${payment}, after: [order] }
      - { id: again, story: shopping, slice: ${cart}, screen_state: { id: cart-is-empty, name: カートが空になっている }, after: [order] }
` }
  ]);
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  try {
    const page = await context.newPage();
    await openModel(page, model);
    const timeline = page.getByLabel("Timeline", { exact: true });
    const timelineId = await timeline.locator("option").filter({ hasText: "Checkout" }).getAttribute("value");
    await timeline.selectOption(timelineId);
    const readable = async (page, layout) => {
      await settle(page);
      await page.getByRole("button", { name: "Fit View", exact: true }).click();
      await settle(page);
      const { texts, covered } = await page.evaluate(() => {
        const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const over = [...document.querySelectorAll(".em-node, .lane-label")];
        const states = [...document.querySelectorAll(".occurrence-state strong, .occurrence-state code")];
        return {
          texts: states.map((state) => state.textContent),
          covered: states.flatMap((state) => {
            const range = document.createRange();
            range.selectNodeContents(state);
            const slice = state.closest(".group-slice").getBoundingClientRect();
            return [...range.getClientRects()].flatMap((line) => [
              ...over.filter((element) => meets(line, element.getBoundingClientRect())).map((element) => `${element.textContent} covers ${state.textContent}`),
              ...(line.left < slice.left || line.right > slice.right ? [`${state.textContent} leaves its Slice`] : [])
            ]);
          })
        };
      });
      assert.deepEqual(texts, ["First item is added", "first-item", readableState.name, readableState.id, "送料まで決まって注文できる", "ready-to-order", "カートが空になっている", "cart-is-empty"], layout);
      assert.deepEqual(covered, [], layout);
    };
    for (const layout of ["Expanded", "Compact"]) {
      await page.getByRole("button", { name: layout, exact: true }).click();
      await readable(page, layout);
    }
    const saved = await openSavedView(context, url, model, timelineId);
    assert.ok(await saved.locator(".lane-band").count() > 0, "a saved view has the lanes");
    await readable(saved, "saved view");
  } finally { await context.close(); }
});

test("scene navigation follows producer edges and preserves hidden selections", async () => {
  const queryPath = "event-model/features/cart/status.slice.yaml";
  const model = loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events:\n  CartUpdated: {}\n" },
    { path: slicePath, content: "slice: Cart\nscreen: { name: Cart, actors: [customer], executes: [UpdateCart] }\ncommands:\n  - name: UpdateCart\n    produces: [CartUpdated]\n" },
    { path: queryPath, content: "slice: Cart status\nscreen: { name: Cart status, reads: [CartStatus] }\nqueries:\n  - name: CartStatus\n    from_events: [CartUpdated]\n" },
    { path: "event-model/features/cart/flow.feature.yaml", content: `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [${slicePath}]
  - id: status
    name: Status
    slices: [${queryPath}]
timelines:
  - id: flow
    name: Cart flow
    steps:
      - { id: first, story: cart, slice: ${slicePath}, screen_state: { id: first, name: First } }
      - { id: second, story: cart, slice: ${slicePath}, screen_state: { id: second, name: Second }, after: [first] }
      - { id: read, story: status, slice: ${queryPath}, screen_state: { id: read, name: Read }, after: [second] }
` }
  ]);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await openModel(page, model);
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Cart flow" }).getAttribute("value"));
    const search = page.getByLabel("Search event model", { exact: true });
    await search.fill("CartStatus");
    await page.locator(".search-results").getByRole("button", { name: "CartStatus query", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Node details" });
    await panel.getByRole("button", { name: "CartUpdated", exact: true }).click();
    assert.match(await page.locator(".occurrence-panel").innerText(), /Second/, "the connected Event comes from the nearest producer scene");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    assert.match(await page.locator(".occurrence-panel").innerText(), /Read/);
    const forward = page.getByRole("button", { name: "Forward", exact: true });
    assert.equal(await forward.isEnabled(), true);
    await search.fill("CartStatus");
    await page.locator(".search-results").getByRole("button", { name: "CartStatus query", exact: true }).click();
    assert.equal(await forward.isEnabled(), true, "selecting the same scene does not change history");
    await page.locator(".actor-filter summary").click();
    await page.getByRole("checkbox", { name: "customer", exact: true }).check();
    await page.locator(".actor-filter summary").click();
    await search.fill("CartStatus");
    assert.equal(await page.locator(".search-results").getByRole("button", { name: "CartStatus query", exact: true }).count(), 1, "search retains nodes hidden by the Actor filter");
    await timeline.selectOption("");
    assert.equal(await page.locator(".search-results").getByRole("button", { name: "CartStatus query", exact: true }).count(), 1, "All stories search retains Actor-filtered nodes");
  } finally { await context.close(); }
});
