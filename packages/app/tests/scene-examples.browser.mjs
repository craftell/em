import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProjectFromFiles } from "@emviz/parser";

const payment = "event-model/features/checkout/payment.slice.yaml";
const status = "event-model/features/checkout/status.slice.yaml";
const files = [
  { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
  { path: "event-model/events.yaml", content: await readFile(resolve("../../event-model/events.yaml"), "utf8") },
  { path: payment, content: await readFile(resolve("../../event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml"), "utf8") },
  { path: status, content: await readFile(resolve("../cli/test-fixtures/subscription-status/existing.slice.yaml"), "utf8") },
  { path: "event-model/features/checkout/checkout.feature.yaml", content: `kind: feature
id: checkout
schema_version: 1
name: Checkout
stories:
  - id: checkout
    name: Checkout
    slices: [${payment}, ${status}]
timelines:
  - id: lifecycle
    name: Checkout lifecycle
    steps:
      - id: decline
        story: checkout
        slice: ${payment}
        examples: [Card declined]
      - id: retry
        story: checkout
        slice: ${payment}
        examples: []
        after: [decline]
      - id: status-declined
        story: checkout
        slice: ${status}
        examples: [Card declined]
        after: [retry]
      - id: status-success
        story: checkout
        slice: ${status}
        examples: [Later success]
        after: [status-declined]
` }
];
let project;
let server;
let browser;
before(async () => {
  project = loadEventModelProjectFromFiles(files);
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

test("approved scene examples retain their slice, selection, and camera", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? project : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    const timeline = page.getByLabel("Timeline", { exact: true });
    const id = await timeline.locator("option").filter({ hasText: "Checkout lifecycle" }).getAttribute("value");
    await timeline.selectOption(id);
    await page.locator(".group-slice").nth(3).waitFor();
    await page.evaluate(() => new Promise((resolve) => {
      let last = "", stable = 0;
      function frame() {
        const current = document.querySelector(".react-flow__viewport").style.transform;
        stable = current === last ? stable + 1 : 0;
        last = current;
        if (stable >= 12) resolve(); else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }));
    const summaries = page.locator(".em-node-gwt");
    assert.equal(await summaries.count(), 3);
    assert.deepEqual(await summaries.locator(".gwt-scenario-name").allTextContents(), ["Card declined", "Card declined", "Later success"]);
    const viewport = page.locator(".react-flow__viewport");
    const before = await viewport.getAttribute("style");
    const positions = () => page.locator(".react-flow__node[data-id]").evaluateAll((nodes) => nodes.map((node) => {
      const x = node.style.transform.match(/translate\(([-.0-9]+)px/);
      return [node.getAttribute("data-id"), x?.[1]];
    }).sort((a, b) => a[0].localeCompare(b[0])));
    const beforePositions = await positions();
    await page.getByLabel("Search event model").fill("Subscription Status");
    await page.locator(".search-results").getByRole("button", { name: "Subscription Status screen", exact: true }).first().click();
    await summaries.nth(1).getByRole("button", { name: "Card declined" }).click();
    const panel = page.getByRole("complementary", { name: "Node details" });
    await panel.getByRole("heading", { name: "Card declined" }).waitFor();
    assert.match(await panel.innerText(), /paymentStatus: 'pending'/);
    assert.match(await panel.innerText(), /1 slice scenario is not shown/);
    assert.equal(await viewport.getAttribute("style"), before);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await panel.getByRole("heading", { name: "Subscription Status", exact: true }).waitFor();
    assert.match(await panel.innerText(), /status-declined/);
    assert.equal(await viewport.getAttribute("style"), before);
    await summaries.nth(1).getByRole("button", { name: "Card declined" }).click();
    await panel.getByRole("heading", { name: "Card declined" }).waitFor();
    for (const mode of ["Compact", "Expanded"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      assert.equal(await viewport.getAttribute("style"), before);
      assert.deepEqual(await positions(), beforePositions);
      assert.equal(await panel.getByRole("heading", { name: "Card declined" }).count(), 1);
    }
    if (process.env.EMVIZ_EVIDENCE_DIR) {
      await mkdir(process.env.EMVIZ_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, "scene-examples.png") });
      await panel.locator(".scene-links").scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, "scene-examples-details.png") });
    }
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(await viewport.getAttribute("style"), before);
  } finally { await context.close(); }
});
