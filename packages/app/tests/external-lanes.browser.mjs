import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProject } from "@emviz/parser";

async function waitForViewport(page) {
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
}

async function pathsAvoidOtherMarkers(page) {
  return page.evaluate(() => {
    const paths = [...document.querySelectorAll(".external-connections > path")];
    const markers = [...document.querySelectorAll(".external-marker")];
    return paths.every((path, index) => {
      const length = path.getTotalLength();
      const matrix = path.getScreenCTM();
      return Array.from({ length: 99 }, (_, step) => path.getPointAtLength(length * (step + 1) / 100).matrixTransform(matrix)).every((point) => markers.every((marker, markerIndex) => {
        if (markerIndex === index) return true;
        const rect = marker.getBoundingClientRect();
        return point.x <= rect.left || point.x >= rect.right || point.y <= rect.top || point.y >= rect.bottom;
      }));
    });
  });
}

async function graphPathsAvoidMarkers(page) {
  return page.evaluate(() => {
    const paths = [...document.querySelectorAll(".react-flow__edge path.react-flow__edge-path")];
    const markers = [...document.querySelectorAll(".external-marker")];
    return paths.every((path) => {
      const length = path.getTotalLength();
      const matrix = path.getScreenCTM();
      return Array.from({ length: 199 }, (_, step) => path.getPointAtLength(length * (step + 1) / 200).matrixTransform(matrix)).every((point) => markers.every((marker) => {
        const rect = marker.getBoundingClientRect();
        return point.x <= rect.left || point.x >= rect.right || point.y <= rect.top || point.y >= rect.bottom;
      }));
    });
  });
}

async function pathsHaveSeparateTrunks(page) {
  return page.evaluate(() => {
    function points(path) {
      const length = path.getTotalLength();
      const matrix = path.getScreenCTM();
      const steps = Math.max(1, Math.ceil(length * Math.hypot(matrix.a, matrix.b) / 2));
      return Array.from({ length: steps + 1 }, (_, i) => path.getPointAtLength(length * i / steps).matrixTransform(matrix));
    }
    const externalPaths = [...document.querySelectorAll(".external-connections > path")].map(points);
    return [...document.querySelectorAll(".react-flow__edge path.react-flow__edge-path")].every((path) => {
      const graphPoints = points(path);
      return externalPaths.every((external) => {
        let consecutive = 0;
        return graphPoints.every((point) => {
          const near = external.some((other) => Math.hypot(point.x - other.x, point.y - other.y) < 1.6);
          consecutive = near ? consecutive + 1 : 0;
          return consecutive < 5;
        });
      });
    });
  });
}

test("approved external lanes keep Processor selection and existing graph separate", async () => {
  const project = loadEventModelProject(resolve("../.."));
  const email = project.slices.find((slice) => slice.title === "Send Welcome Email");
  const payment = project.slices.find((slice) => slice.title === "Collect Payment");
  email.screen.externalIO = [{ direction: "in", system: "mail-provider", signal: "DeliveryStatusReceived" }, { direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" }, { direction: "out", system: "backup-mail-provider", signal: "SendWelcomeEmailRequest" }];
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
    await page.getByRole("button", { name: "レーンなし", exact: true }).click();
    assert.equal(await page.locator(".external-marker").count(), 0);
    await page.getByRole("button", { name: "集約", exact: true }).click();
    await page.locator(".external-marker").first().waitFor();
    await waitForViewport(page);
    assert.equal(await page.locator(".external-marker").count(), 4);
    assert.equal(await page.locator(".external-connections > path").count(), 4);
    const overlap = await page.evaluate(() => {
      const boxes = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      const markers = boxes(".external-marker");
      const cards = boxes(".react-flow__node:has(.em-node)");
      const labels = boxes(".lane-label");
      const intersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return markers.some((marker) => [...cards, ...labels].some((box) => intersects(marker, box)));
    });
    assert.equal(overlap, false, "external markers must not cover cards or lane labels");
    const arrowTipsOnTargets = await page.evaluate(() => {
      const paths = [...document.querySelectorAll(".external-connections > path")];
      const markers = [...document.querySelectorAll(".external-marker")];
      return paths.every((path, index) => {
        const point = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        const target = path.dataset.direction === "in"
          ? [...document.querySelectorAll(".react-flow__node")].find((node) => node.dataset.id === path.dataset.processor)
          : markers[index];
        const rect = target.getBoundingClientRect();
        const insideX = point.x >= rect.left - 2 && point.x <= rect.right + 2;
        const insideY = point.y >= rect.top - 2 && point.y <= rect.bottom + 2;
        const edgeDistance = Math.min(Math.abs(point.x - rect.left), Math.abs(point.x - rect.right), Math.abs(point.y - rect.top), Math.abs(point.y - rect.bottom));
        return insideX && insideY && edgeDistance < 2;
      });
    });
    assert.equal(arrowTipsOnTargets, true, "each arrow must end at the target card boundary");
    assert.equal(await pathsAvoidOtherMarkers(page), true, "compact external paths must not run underneath other markers");
    const firstMarker = page.locator(".external-marker").first();
    for (let index = 0; index < 6; index++) {
      await page.locator(".react-flow__controls-zoomin").click();
      await waitForViewport(page);
    }
    const zoomedMarker = await firstMarker.boundingBox();
    const pane = await page.locator(".react-flow__pane").boundingBox();
    const dragX = pane.x + pane.width * 0.7;
    const dragY = pane.y + pane.height * 0.85;
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX + pane.x + 12 - zoomedMarker.x, dragY + pane.y + 300 - zoomedMarker.y, { steps: 5 });
    await page.mouse.up();
    await waitForViewport(page);
    const compactOverlap = await page.evaluate(() => {
      const boxes = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      return boxes(".lane-label").some((a) => boxes(".external-marker").some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    });
    assert.equal(compactOverlap, false, "compact lane labels must avoid markers at the left edge after pan and zoom");
    await page.getByLabel("Search event model").fill("Welcome Email Processor");
    await page.locator(".search-results button").filter({ hasText: "Welcome Email Processor" }).click();
    await page.getByRole("heading", { name: "Welcome Email Processor" }).waitFor();
    assert.match(await page.locator(".panel-right").innerText(), /SendWelcomeEmailRequest/);
    assert.equal(await graphPathsAvoidMarkers(page), true, "compact existing connections must not run underneath external markers");
    assert.equal(await pathsHaveSeparateTrunks(page), true, "compact graph and external connections must not share a trunk");
    const selection = await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id");
    const viewport = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: "展開", exact: true }).click();
    await page.locator('[data-lane="external:out:payment-provider"]').waitFor();
    assert.equal(await page.locator(".external-marker").count(), 4);
    assert.equal(await pathsAvoidOtherMarkers(page), true, "expanded external paths must not run underneath other markers");
    assert.equal(await graphPathsAvoidMarkers(page), true, "expanded existing connections must not run underneath external markers");
    assert.equal(await pathsHaveSeparateTrunks(page), true, "expanded graph and external connections must not share a trunk");
    assert.equal(await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id"), selection);
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), viewport);
    await page.mouse.move(250, 500);
    await page.mouse.wheel(0, 400);
    await page.mouse.down();
    await page.mouse.move(500, 500, { steps: 5 });
    await page.mouse.up();
    await waitForViewport(page);
    const labelsOverlapMarkers = await page.evaluate(() => {
      const rects = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      return rects(".lane-label").some((a) => rects(".external-marker").some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    });
    assert.equal(labelsOverlapMarkers, false, "lane labels must avoid external markers after panning and zooming");
    await page.getByRole("button", { name: "Collapse all stories" }).click();
    assert.equal(await page.locator(".external-marker").count(), 0);
  } finally {
    await browser?.close();
    await server.close();
  }
});
