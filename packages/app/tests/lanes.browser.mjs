import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProject } from "@emviz/parser";

let server, browser, url;
const project = loadEventModelProject(resolve("../.."));
project.events = project.events.map((event) => event.name === "PaymentCollected" ? { ...event, domain: "payments" } : event);

before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

async function settleCamera(page) {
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
}

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? project : { findings: [], errors: 0, warnings: 0 } }));
  await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  return { page, context };
}

test("lane views preserve selection and camera and fit the repository model", async () => {
  const { page, context } = await openPage();
  try {
    assert.equal(await page.getByRole("button", { name: "現行配置", exact: true }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "集約", exact: true }).click();
    await page.locator(".lane-band").first().waitFor();
    await settleCamera(page);
    await page.getByLabel("Search event model").fill("Subscription Status");
    await page.locator(".search-results button").filter({ hasText: "Subscription Status", has: page.locator("small", { hasText: "screen" }) }).click();
    const selected = await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id");
    assert.ok(selected);
    const before = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: "展開", exact: true }).click();
    assert.match(await page.locator(".lane-labels").ariaSnapshot(), /Operator|Examples/);
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), before);
    assert.equal(await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id"), selected);
    await page.getByLabel("Search event model").fill("PaymentCollected");
    await page.locator(".search-results button").filter({ has: page.locator("small", { hasText: "event" }), hasText: "PaymentCollected" }).click();
    await page.getByRole("button", { name: "Focus selected node" }).click();
    await settleCamera(page);
    const beforePan = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.locator(".react-flow__pane").dispatchEvent("wheel", { deltaX: 250, clientX: 400, clientY: 400 });
    assert.notEqual(await page.locator(".react-flow__viewport").getAttribute("style"), beforePan);
    const visibleBand = await page.evaluate(() => {
      const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
      const band = document.querySelector('[data-lane="domain:payments"]').getBoundingClientRect();
      return band.left < pane.left && band.right > pane.left;
    });
    assert.equal(visibleBand, true);
    assert.equal(await page.locator(".lane-label").filter({ hasText: "payments" }).count(), 1);
    const coversCard = await page.evaluate(() => {
      const label = [...document.querySelectorAll(".lane-label")].find((element) => element.textContent === "payments").getBoundingClientRect();
      return [...document.querySelectorAll(".react-flow__node")].filter((node) => node.querySelector(".em-node")).map((node) => node.getBoundingClientRect()).some((card) => label.left < card.right && card.left < label.right && label.top < card.bottom && card.top < label.bottom);
    });
    assert.equal(coversCard, false);
    await page.reload();
    assert.equal(await page.getByRole("button", { name: "展開", exact: true }).getAttribute("aria-pressed"), "true");
    await settleCamera(page);
    const restored = await page.evaluate(() => {
      const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
      const nodes = [...document.querySelectorAll(".react-flow__node")].map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
      return { left: Math.min(...nodes.map((box) => box.left)) - pane.left, right: Math.max(...nodes.map((box) => box.right)) - pane.left, width: pane.width };
    });
    assert.ok(restored.left >= 160 && restored.right <= restored.width, JSON.stringify(restored));
    for (const width of [1440, 680, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator(".react-flow__controls-fitview").click();
      await settleCamera(page);
      const bounds = await page.evaluate(() => {
        const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
        const nodes = [...document.querySelectorAll(".react-flow__node")].map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
        return { left: pane.left, right: pane.right, top: pane.top, bottom: pane.bottom, nodeLeft: Math.min(...nodes.map((box) => box.left)), nodeRight: Math.max(...nodes.map((box) => box.right)), nodeTop: Math.min(...nodes.map((box) => box.top)), nodeBottom: Math.max(...nodes.map((box) => box.bottom)) };
      });
      assert.ok(bounds.nodeLeft >= bounds.left - 1 && bounds.nodeRight <= bounds.right + 1 && bounds.nodeTop >= bounds.top - 1 && bounds.nodeBottom <= bounds.bottom + 1, JSON.stringify({ width, ...bounds }));
      if (width === 1440) {
        await page.locator(".react-flow__pane").dispatchEvent("wheel", { deltaY: 75, ctrlKey: true, clientX: 400, clientY: 400 });
      }
      const overlap = await page.evaluate(() => {
        const labels = [...document.querySelectorAll(".lane-label")].map((label) => label.getBoundingClientRect());
        return labels.some((a, index) => labels.slice(index + 1).some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      });
      assert.equal(overlap, false, `lane labels overlap at ${width}px`);
      if (width === 390) {
        const pane = await page.locator(".react-flow__pane").boundingBox();
        const panel = await page.locator(".panel-right").boundingBox();
        assert.ok(pane.y + pane.height <= panel.y + 1);
        const viewport = page.locator(".react-flow__viewport");
        const scale = async () => Number((await viewport.getAttribute("style")).match(/scale\(([^)]+)\)/)[1]);
        const beforeZoom = await scale();
        await page.locator(".react-flow__pane").dispatchEvent("wheel", { deltaY: 50, ctrlKey: true, clientX: 200, clientY: 400 });
        assert.ok(await scale() < beforeZoom);
        const beforePinch = await scale();
        await page.locator(".react-flow__pane").evaluate((pane) => {
          pane.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));
          const change = new Event("gesturechange", { bubbles: true, cancelable: true });
          Object.defineProperty(change, "scale", { value: 0.8 });
          pane.dispatchEvent(change);
          pane.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true }));
        });
        assert.ok(await scale() < beforePinch);
      }
      const search = await page.getByLabel("Search event model").boundingBox();
      const actors = await page.getByText("Actors · All").boundingBox();
      assert.ok(search && actors && (search.x + search.width <= actors.x || actors.x + actors.width <= search.x || search.y + search.height <= actors.y || actors.y + actors.height <= search.y));
    }
  } finally { await context.close(); }
});
