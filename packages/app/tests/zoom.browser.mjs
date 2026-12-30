import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { clickStoryAction, clickWhereShown, shownText } from "./pointer.mjs";

const root = resolve(import.meta.dirname, "../../..");
const project = await mkdtemp(join(tmpdir(), "emviz-zoom-"));
let browser, cli, url;

before(async () => {
  for (const dir of ["event-model", ".event-modeling"]) await cp(join(root, dir), join(project, dir), { recursive: true });
  cli = fork(join(root, "packages/cli/dist/index.js"), ["serve", project], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  [{ url }] = await once(cli, "message", { signal: AbortSignal.timeout(5000) });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (cli?.exitCode === null) {
    const exit = once(cli, "exit");
    cli.kill();
    await exit;
  }
  await rm(project, { recursive: true });
});

async function camera(page) {
  return page.locator(".react-flow__viewport").evaluate((view) => new Promise((resolve) => {
    let previous, stable = 0;
    requestAnimationFrame(function frame() {
      const value = view.style.transform;
      stable = value === previous ? stable + 1 : 0;
      previous = value;
      if (stable < 6) return requestAnimationFrame(frame);
      const { a, e, f } = new DOMMatrix(value);
      resolve({ zoom: a, x: e, y: f });
    });
  }));
}

async function open(t, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  t.after(() => page.close());
  page.setDefaultTimeout(3500);
  await page.goto(url);
  await page.locator(".slice-header").first().waitFor();
  await camera(page);
  return page;
}

// The pinch contract concerns the diagram point between the fingers, including when one finger lifts first.
test("two touches zoom once around their moving midpoint, then one finger pans without selecting", async (t) => {
  const page = await open(t, 390);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const pane = await page.locator(".react-flow").boundingBox();
  // The second finger can land on a connection, where React Flow normally ignores pan input.
  const x = Math.round(pane.x + pane.width * 0.53), y = Math.round(pane.y + pane.height * 0.45);
  const start = await camera(page);
  const pair = (r, dx, dy) => [{ id: 1, x: x - r + dx, y: y + dy }, { id: 2, x: x + r + dx, y: y + dy }];
  await touch("touchStart", ...pair(35, 0, 0));
  await touch("touchMove", ...pair(70, 20, -10));
  const zoomed = await camera(page);
  assert.ok(Math.abs(zoomed.zoom / start.zoom - 2) < 0.001);
  assert.ok(Math.abs(zoomed.x + 2 * (x - pane.x - start.x) - (x + 20 - pane.x)) < 1);
  assert.ok(Math.abs(zoomed.y + 2 * (y - pane.y - start.y) - (y - 10 - pane.y)) < 1);
  await page.locator(".react-flow__pane").dispatchEvent("wheel", { deltaY: 120, ctrlKey: true });
  assert.deepEqual(await camera(page), zoomed);
  await touch("touchMove", ...pair(35, 0, 0));
  await touch("touchEnd", pair(35, 0, 0)[0]);
  assert.deepEqual(await camera(page), start);
  await touch("touchMove", { id: 2, x: x + 65, y });
  await touch("touchEnd");
  const end = await camera(page);
  assert.ok(Math.abs(end.x - start.x - 30) < 1);
  assert.equal(end.zoom, start.zoom);
  assert.equal(await page.locator(".em-node.selected, .group-node.selected").count(), 0);
  await page.locator(".em-node").first().tap();
  assert.equal(await page.locator(".em-node.selected").count(), 1);
});

// Fit is a trip in its own right. Ordinary zoom, reset and the focus shortcut are not.
test("Fit returns to the last camera while zoom controls keep the chosen Slice in view", async (t) => {
  const page = await open(t, 320);
  const keys = page.keyboard;
  const start = await camera(page);
  await keys.press("/");
  await keys.insertText("View Subscription Status");
  await keys.press("Enter");
  const landing = await camera(page);
  const fit = page.getByRole("button", { name: "Fit View", exact: true });
  await fit.click();
  const overview = await camera(page);
  const plus = page.locator(".react-flow__controls-zoomin");
  const pane = await page.locator(".react-flow").boundingBox();
  let view = overview;
  for (let i = 0; i < 6 && view.zoom < 0.75; i++) {
    await plus.click();
    view = await camera(page);
    const title = await page.locator(".group-slice.selected .group-title").evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.firstChild);
      return range.getBoundingClientRect().toJSON();
    });
    assert.ok(title.left >= pane.x && title.right <= pane.x + pane.width && title.top >= pane.y && title.bottom <= pane.y + pane.height);
  }
  assert.ok(view.zoom >= 0.75);
  const reset = page.getByRole("button", { name: /Reset zoom/ });
  assert.equal(await reset.textContent(), `${Math.round(view.zoom * 100)}%`);
  await reset.click();
  assert.equal((await camera(page)).zoom, 1);
  await keys.press("-");
  assert.ok((await camera(page)).zoom < 1);
  await keys.press("+");
  assert.equal((await camera(page)).zoom, 1);
  const unclaimed = await reset.evaluate((button) => [
    { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }
  ].every((init) => button.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true, ...init }))));
  assert.ok(unclaimed);
  assert.equal((await camera(page)).zoom, 1);
  const beforeShortcut = await camera(page);
  await keys.press("Shift+1");
  assert.deepEqual(await camera(page), overview);
  await keys.press("Shift+2");
  assert.deepEqual(await camera(page), landing);
  await page.getByLabel("Search event model").fill("-");
  await keys.press("+");
  await keys.press("Shift+1");
  assert.deepEqual(await camera(page), landing);
  await page.getByRole("button", { name: "Focus selected node" }).focus();
  await keys.press("-");
  assert.deepEqual(await camera(page), landing);
  const back = page.getByLabel("Back", { exact: true });
  await back.click();
  assert.deepEqual(await camera(page), beforeShortcut);
  await back.click();
  assert.deepEqual(await camera(page), landing);
  await back.click();
  assert.deepEqual(await camera(page), start);
});

test("the overview shows the selection, names nearby Stories and opens them without changing other folds", async (t) => {
  const page = await open(t, 390);
  const keys = page.keyboard;
  await keys.press("/");
  await keys.insertText("View Subscription Status");
  await keys.press("Enter");
  const reading = await camera(page);
  const fit = page.getByRole("button", { name: "Fit View", exact: true });
  await fit.tap();
  const overview = await camera(page);
  const selected = page.getByRole("button", { name: "Focus View Subscription Status", exact: true });
  assert.ok(await selected.isVisible());
  assert.equal(await page.locator(".story-guide-segment").count(), 3);
  await selected.tap();
  assert.deepEqual(await camera(page), reading);
  assert.equal(await page.locator(".story-guide-name").count(), 0);
  const back = page.getByLabel("Back", { exact: true });
  await back.click();
  assert.deepEqual(await camera(page), overview);
  await selected.focus();
  await keys.press("ArrowLeft");
  await keys.press("Escape");
  assert.ok(await selected.isVisible());
  await keys.press("ArrowLeft");
  await keys.press("Enter");
  await camera(page);
  const heading = page.getByRole("button", { name: "Collapse Layout Stress Test", exact: true });
  const pane = await page.locator(".react-flow").boundingBox();
  const box = await heading.boundingBox();
  assert.ok(box.x >= pane.x && box.x + box.width <= pane.x + pane.width);
  assert.ok(box.y >= pane.y && box.y + box.height <= pane.y + pane.height);
  await back.click();
  assert.deepEqual(await camera(page), overview);
  await clickStoryAction(page, "Collapse all stories");
  assert.deepEqual(await camera(page), overview);
  await fit.click();
  const folded = await camera(page);
  const segments = page.locator(".story-guide-segment");
  await segments.last().tap();
  assert.ok(await page.getByRole("button", { name: "Open Story Subscription Checkout", exact: true }).isVisible());
  await segments.first().hover();
  await page.getByRole("button", { name: "Open Story Customer Onboarding", exact: true }).click();
  await camera(page);
  assert.equal(await page.locator(".story-toggle[aria-expanded=true]").count(), 1);
  await back.click();
  assert.deepEqual(await camera(page), folded);
  assert.equal(await page.locator(".story-toggle[aria-expanded=true]").count(), 0);
});

// Narrow navigation request: measure the diagram itself, since the toolbar can wrap while the inspector also takes space.
test("the narrow toolbar leaves room for the diagram and keeps view options in tab order", async (t) => {
  const page = await open(t, 320);
  const pane = await page.locator(".react-flow").boundingBox();
  assert.ok(pane.height > page.viewportSize().height * 2 / 3, "the initial diagram needs more than two thirds of the window");
  const menu = page.getByRole("button", { name: "Open menu" });
  const edges = page.getByLabel("Edge visibility");
  assert.ok(await edges.isHidden());
  await menu.press("Enter");
  for (const control of [edges, page.getByRole("button", { name: "Expand all stories" }),
    page.getByRole("button", { name: "Collapse all stories" }), page.getByRole("menuitem", { name: "Export" })]) {
    await page.keyboard.press("Tab");
    assert.ok(await control.evaluate((element) => element === document.activeElement));
  }
  await page.keyboard.press("Escape");
  assert.ok(await menu.evaluate((element) => element === document.activeElement));
  await page.setViewportSize({ width: 1440, height: 900 });
  await edges.waitFor();
  assert.ok(await page.getByRole("button", { name: "Collapse all stories" }).isVisible());
});

// Reported clipping on the example Screen: the Actors filter has the same text but did not clip it.
test("the second Actor on Subscription Status is readable without scrolling", async (t) => {
  const page = await open(t, 1440);
  await page.getByLabel("Search event model").fill("View Subscription Status");
  await page.keyboard.press("Enter");
  await camera(page);
  const screen = page.locator(".em-node-screen").filter({ hasText: "Subscription Status" });
  assert.equal(await shownText(screen.getByText("Support Agent")), "Support Agent");
});

// The requested round trip must land on the expanded Screen, not the bounds of the summary it replaced.
test("a jump from Story overview shows the first Screen clear of zoom controls and returns in one step", async (t) => {
  const page = await open(t, 320);
  await page.locator(".story-navigation summary").click();
  await page.getByRole("button", { name: "Story overview" }).click();
  const overview = await camera(page);
  await page.getByLabel("Search event model").fill("View Subscription Status");
  await page.keyboard.press("Enter");
  await camera(page);
  const screen = page.locator(".em-node-screen").filter({ hasText: "Subscription Status" });
  const card = await screen.boundingBox();
  const controls = await page.locator(".react-flow__controls").boundingBox();
  const pane = await page.locator(".react-flow").boundingBox();
  assert.ok(card.y >= pane.y && card.y + card.height <= pane.y + pane.height);
  assert.ok(card.x >= controls.x + controls.width || card.y + card.height <= controls.y, "the zoom controls cover the Screen");
  await page.getByLabel("Back", { exact: true }).click();
  assert.deepEqual(await camera(page), overview);
  assert.equal(await page.locator(".story-toggle[aria-expanded=true]").count(), 0);
});

// The narrow-screen navigation request also applies in a diff, where the list and Details could intercept Fit View.
test("a narrow Session diff leaves Fit View and the destination between the toolbar and the panels", async (t) => {
  const page = await open(t, 320);
  await page.getByRole("tab", { name: "Agent", exact: true }).click();
  await page.getByRole("button", { name: "Session diff", exact: true }).click();
  await page.locator(".diff-panel").waitFor();
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  for (const width of [320, 680, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await camera(page);
    await clickWhereShown(page, page.getByRole("button", { name: "Fit View", exact: true }));
    await camera(page);
    await page.getByLabel("Search event model").fill("View Subscription Status");
    await page.keyboard.press("Enter");
    await camera(page);
    const screen = page.locator(".em-node-screen").filter({ hasText: "Subscription Status" });
    assert.equal(await shownText(screen.getByText("Support Agent")), "Support Agent", `Screen visible at ${width}px`);
    await page.getByRole("button", { name: "Back", exact: true }).click();
  }
});
