import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProject, loadEventModelProjectFromFiles } from "@emviz/parser";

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

async function openPage(model = project, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? model : { findings: [], errors: 0, warnings: 0 } }));
  await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  return { page, context };
}

// The lane section of skills/emviz/SKILL.md promises this first view and that a choice is kept.
test("a first visit shows every expanded lane by name beside the first Story, at each window width", async () => {
  for (const width of [1440, 680, 390]) {
    const { page, context } = await openPage(project, width);
    try {
      await settleCamera(page);
      assert.equal(await page.getByRole("button", { name: "Expanded", exact: true }).getAttribute("aria-pressed"), "true");
      assert.deepEqual(await page.locator(".lane-label").allTextContents(), ["Visitor", "Customer", "Operator", "Shared", "Processors", "Commands / Queries", "payments", "Unassigned domain", "Examples"], `lane names at ${width}px`);
      const { card, pane, names } = await page.evaluate(() => {
        const box = (element) => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; };
        const cards = [...document.querySelectorAll(".react-flow__node")].filter((node) => node.querySelector(".em-node")).map(box);
        return { card: cards.sort((a, b) => a.left - b.left)[0], pane: box(document.querySelector(".react-flow__pane")), names: Math.max(...[...document.querySelectorAll(".lane-label")].map((label) => box(label).right)) };
      });
      assert.ok(card.left >= names && card.right <= pane.right && card.top >= pane.top && card.bottom <= pane.bottom, `the first card at ${width}px: ${JSON.stringify({ card, pane, names })}`);
    } finally { await context.close(); }
  }
});

// Intent: every Event name can be read in Story overview, and the lane name beside it says its domain.
test("Story overview opens with every Event outside a Story in its lane and every lane named beside it, at each window width", async () => {
  const names = ["Order", "Pick", "Pack", "Ship", "Deliver", "Restock"];
  const path = (name) => `event-model/features/${name.toLowerCase()}.slice.yaml`;
  const model = loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/actors.yaml", content: "actors:\n  - { id: clerk, name: Clerk }\n" },
    { path: "event-model/events.yaml", content: "events:\n" + names.map((name) => `  ${name}Done: { domain: ${name === "Order" ? "ordering" : "fulfillment"}, fields: 'id: uuid' }\n`).join("") },
    { path: "event-model/stories/buy.yaml", content: `name: Buy\nslices: [${path("Order")}]\n` },
    ...names.map((name) => ({ path: path(name), content: `slice: ${name}\nscreen: { name: ${name} form, type: user, actors: [clerk], executes: [Do${name}] }\ncommands:\n  - { name: Do${name}, fields: 'id: uuid', produces: [${name}Done] }\n` }))
  ]);
  for (const width of [1440, 1024, 680, 390]) {
    const { page, context } = await openPage(model, width);
    try {
      await settleCamera(page);
      await page.locator(".story-navigation summary").click();
      await page.getByRole("button", { name: "Story overview" }).click();
      await page.locator(".em-chip").first().waitFor();
      await settleCamera(page);
      const cards = await page.locator('.react-flow__node:not(.react-flow__node-groupNode)', { hasText: "Done" }).allInnerTexts();
      assert.deepEqual(cards.map((text) => text.match(/\w+Done/)[0]).sort(), names.map((name) => `${name}Done`).sort(), `Event names at ${width}px`);
      const lanes = await page.evaluate(() => {
        const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
        const labels = [...document.querySelectorAll(".lane-label")].map((label) => label.getBoundingClientRect());
        return [...document.querySelectorAll(".lane-band")].map((band) => band.getBoundingClientRect())
          .filter((band) => Math.min(band.bottom, pane.bottom) - Math.max(band.top, pane.top) >= 30)
          .map((band) => labels.some((label) => label.top >= band.top && label.bottom <= band.bottom && label.right <= band.left));
      });
      assert.ok(lanes.length >= 5 && lanes.every(Boolean), `each lane on screen has its name beside it at ${width}px: ${lanes}`);
    } finally { await context.close(); }
  }
});

test("a Timeline without a chosen layout opens with every expanded lane named on a phone-width window", async () => {
  const { page, context } = await openPage(loadEventModelProjectFromFiles(JSON.parse(readFileSync(resolve("src/repositoryModel.inputs.json"), "utf8"))[1]), 390);
  try {
    const timeline = page.getByLabel("Timeline", { exact: true });
    await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Onboarding overview" }).getAttribute("value"));
    await settleCamera(page);
    assert.equal(await page.getByRole("button", { name: "Expanded", exact: true }).getAttribute("aria-pressed"), "true");
    assert.deepEqual(await page.locator(".lane-label").allTextContents(), ["Visitor", "Processors", "Commands / Queries", "Unassigned domain", "Examples", "Customer", "Commands / Queries"]);
  } finally { await context.close(); }
});

// Intent: the user's ask to drop レーンなし, the layout without lanes, from Current.
test("Current offers Compact and Expanded only, keeps the chosen one over a reload, and opens in Expanded where 0.27 saved レーンなし", async () => {
  const { page, context } = await openPage();
  try {
    const lanes = page.getByRole("group", { name: "Lanes" }).getByRole("button");
    const reloaded = async (name) => {
      await page.reload();
      await page.locator(".react-flow__node").first().waitFor();
      assert.deepEqual(await lanes.allTextContents(), ["Compact", "Expanded"]);
      assert.equal(await page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed"), "true", name);
      assert.ok(await page.locator(".lane-band").count() > 0, `${name} draws lanes`);
    };
    for (const name of ["Expanded", "Compact"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await reloaded(name);
    }
    // The value 0.27.12 wrote for レーンなし, under the key that Compact was just read back from.
    await page.evaluate(() => localStorage.setItem(Object.keys(localStorage).find((key) => key.startsWith("emviz:lane-view:")), "off"));
    await reloaded("Expanded");
  } finally { await context.close(); }
});

test("lane views preserve selection and camera and fit the repository model", async () => {
  const { page, context } = await openPage();
  try {
    assert.equal(await page.locator(".react-flow__controls-fitview").count(), 1, "a model without branches retains the standard Fit View control");
    const toolbarRow = await page.evaluate(() => {
      const search = document.querySelector(".search-box").getBoundingClientRect();
      const menu = document.querySelector(".toolbar-menu").getBoundingClientRect();
      return Math.abs(search.top - menu.top);
    });
    assert.ok(toolbarRow < 12, "the lane controls should not strand the toolbar menu on a separate row at desktop width");
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await page.locator(".lane-band").first().waitFor();
    await settleCamera(page);
    await page.getByLabel("Search event model").fill("Subscription Status");
    await page.locator(".search-results button").filter({ hasText: "Subscription Status", has: page.locator("small", { hasText: "screen" }) }).click();
    const selected = await page.locator(".react-flow__node:has(.em-node.selected)").first().getAttribute("data-id");
    assert.ok(selected);
    const before = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: "Expanded", exact: true }).click();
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
    assert.equal(await page.getByRole("button", { name: "Expanded", exact: true }).getAttribute("aria-pressed"), "true");
    await settleCamera(page);
    const restored = await page.evaluate(() => {
      const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
      const nodes = [...document.querySelectorAll(".react-flow__node")].map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
      return { left: Math.min(...nodes.map((box) => box.left)) - pane.left, width: pane.width };
    });
    assert.ok(restored.left >= 160 && restored.left < restored.width / 2, `a reload opens at the first Story, beside the lane names: ${JSON.stringify(restored)}`);
    for (const width of [1440, 680, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole("button", { name: "Fit View", exact: true }).click();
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

test("lane labels remain readable beside Canvas controls and between Branch/Join cards", async () => {
  const input = JSON.parse(readFileSync(resolve("src/repositoryModel.inputs.json"), "utf8"))[1];
  const feature = input.find((file) => file.path === "event-model/features/customer-onboarding/customer-onboarding.feature.yaml");
  feature.content = feature.content.replace("timelines:\n", "  - id: subscription\n    name: Start subscription\n    slices:\n      - event-model/features/subscription-checkout/start-subscription/start-subscription.slice.yaml\ntimelines:\n").replace("  - id: customer-view\n", "      - id: subscribe\n        story: subscription\n        after: [email, dashboard]\n  - id: customer-view\n");
  const model = loadEventModelProjectFromFiles(input);
  model.events = model.events.map((event) => event.name === "PaymentCollected" ? { ...event, domain: "payments" } : event);
  const { page, context } = await openPage(model);
  const standard = await openPage();
  try {
    for (const [testPage, width] of [[page, 1440], [standard.page, 1024]]) {
      await testPage.setViewportSize({ width, height: 900 });
      for (const mode of ["Compact", "Expanded"]) {
        await testPage.getByRole("button", { name: mode, exact: true }).click();
        const search = testPage.getByLabel("Search event model");
        await search.fill("PaymentCollected");
        await testPage.locator(".search-results button").filter({ has: testPage.locator("small", { hasText: "event" }), hasText: "PaymentCollected" }).click();
        assert.equal(await testPage.locator(".panel-right").getByRole("heading", { name: "PaymentCollected", exact: true }).count(), 1);
        await search.fill("PendingPaymentCollectionsForBillingProcessor");
        const result = testPage.locator(".search-results button").filter({ has: testPage.locator("small", { hasText: "query" }), hasText: "PendingPaymentCollectionsForBillingProcessor" });
        await result.waitFor();
        const bounds = await testPage.evaluate(() => {
          const input = document.querySelector(".search-box input").getBoundingClientRect();
          const menu = document.querySelector(".search-results").getBoundingClientRect();
          const first = document.querySelector(".model-summary").getBoundingClientRect();
          return { inputLeft: input.left, inputTop: input.top, firstTop: first.top, left: menu.left, right: menu.right, width: innerWidth };
        });
        assert.ok(bounds.inputTop > bounds.firstTop + 20 && bounds.inputLeft < 50, JSON.stringify({ mode, ...bounds }));
        assert.ok(bounds.left >= 0 && bounds.right <= bounds.width, JSON.stringify({ mode, ...bounds }));
        const label = await result.locator("span").evaluate((el) => {
          const box = el.getBoundingClientRect();
          const menu = el.closest(".search-results").getBoundingClientRect();
          const type = el.parentElement.querySelector("small").getBoundingClientRect();
          return { left: box.left, right: box.right, height: box.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, menuLeft: menu.left, menuRight: menu.right, typeRight: type.right };
        });
        assert.ok(label.left >= label.menuLeft && label.right <= label.menuRight && label.typeRight <= label.menuRight && label.scrollWidth <= label.clientWidth && label.height > 20, JSON.stringify(label));
        await result.click();
        assert.equal(await testPage.locator(".panel-right").getByRole("heading", { name: "PendingPaymentCollectionsForBillingProcessor", exact: true }).count(), 1);
      }
    }
    await page.getByRole("button", { name: "Expanded", exact: true }).click();
    const timeline = page.getByLabel("Timeline", { exact: true });
    const overview = await timeline.locator("option").filter({ hasText: "Onboarding overview" }).getAttribute("value");
    await timeline.selectOption(overview);
    await page.getByRole("button", { name: "Expanded", exact: true }).click();
    await settleCamera(page);
    assert.equal(await page.locator(".lane-label").filter({ hasText: "Unassigned domain" }).count(), 1);

    await timeline.selectOption("");
    await page.getByLabel("Search event model").fill("PaymentCollected");
    await page.locator(".search-results button").filter({ has: page.locator("small", { hasText: "event" }), hasText: "PaymentCollected" }).click();
    await page.getByRole("button", { name: "Focus selected node" }).click();
    await settleCamera(page);
    for (const selector of [".react-flow__controls", ".validation-fab", ".canvas-navigation-help"]) {
      const movement = await page.evaluate((target) => {
        const band = document.querySelector('[data-lane="examples"]').getBoundingClientRect();
        const overlay = document.querySelector(target).getBoundingClientRect();
        return band.top - overlay.top - 2;
      }, selector);
      await page.locator(".react-flow__pane").dispatchEvent("wheel", { deltaY: movement, clientX: 400, clientY: 400 });
      const label = page.locator(".lane-label").filter({ hasText: "Examples" });
      assert.equal(await label.count(), 1, `Examples label missing beside ${selector}`);
      const collisions = await page.evaluate(() => {
        const rect = [...document.querySelectorAll(".lane-label")].find((el) => el.textContent === "Examples").getBoundingClientRect();
        return [...document.querySelectorAll(".react-flow__controls, .validation-fab, .canvas-navigation-help")].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height).some((r) => rect.left < r.right && r.left < rect.right && rect.top < r.bottom && r.top < rect.bottom);
      });
      assert.equal(collisions, false, `Examples label overlaps ${selector}`);
    }
  } finally { await standard.context.close(); await context.close(); }
});
