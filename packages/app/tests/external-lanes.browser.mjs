import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProject } from "@emviz/parser";

test("approved external lanes keep Processor selection and existing graph separate", async () => {
  const project = loadEventModelProject(resolve("../.."));
  const email = project.slices.find((slice) => slice.title === "Send Welcome Email");
  const payment = project.slices.find((slice) => slice.title === "Collect Payment");
  email.screen.externalIO = [{ direction: "in", system: "mail-provider", signal: "DeliveryStatusReceived" }, { direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" }];
  payment.screen.externalIO = [{ direction: "out", system: "payment-provider", signal: "CollectPaymentRequest" }];
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? project : { findings: [], errors: 0, warnings: 0 } }));
    await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    await page.locator(".react-flow__node").first().waitFor();
    assert.equal(await page.locator(".external-marker").count(), 0);
    await page.getByRole("button", { name: "集約", exact: true }).click();
    await page.locator(".external-marker").first().waitFor();
    await page.evaluate(() => new Promise((resolve) => {
      let last = "", stable = 0;
      function frame() {
        const value = document.querySelector(".react-flow__viewport").style.transform;
        stable = value === last ? stable + 1 : 0;
        last = value;
        if (stable >= 12) resolve(); else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }));
    assert.equal(await page.locator(".external-marker").count(), 3);
    assert.equal(await page.locator(".external-connections > path").count(), 3);
    const overlap = await page.evaluate(() => {
      const boxes = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      const markers = boxes(".external-marker");
      const cards = boxes(".react-flow__node:has(.em-node)");
      const labels = boxes(".lane-label");
      const intersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return markers.some((marker) => [...cards, ...labels].some((box) => intersects(marker, box)));
    });
    assert.equal(overlap, false, "external markers must not cover cards or lane labels");
    await page.getByLabel("Search event model").fill("Welcome Email Processor");
    await page.locator(".search-results button").filter({ hasText: "Welcome Email Processor" }).click();
    await page.getByRole("heading", { name: "Welcome Email Processor" }).waitFor();
    assert.match(await page.locator(".panel-right").innerText(), /SendWelcomeEmailRequest/);
    const selection = await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id");
    const viewport = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: "展開", exact: true }).click();
    await page.locator('[data-lane="external:out:payment-provider"]').waitFor();
    assert.equal(await page.locator(".external-marker").count(), 3);
    assert.equal(await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id"), selection);
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), viewport);
    await page.getByRole("button", { name: "Collapse all stories" }).click();
    assert.equal(await page.locator(".external-marker").count(), 0);
  } finally {
    await browser?.close();
    await server.close();
  }
});
