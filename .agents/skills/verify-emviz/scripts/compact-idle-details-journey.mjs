#!/usr/bin/env node
// Real-CLI journey for the one-row Details panel on a narrow CLI Current view: idle, and folded over a
// selected node.
// EMVIZ_CLI runs another checkout's built CLI. EMVIZ_RECORD_ONLY=1 records that build without the
// idle-row, fold and lane-name checks; EMVIZ_BASELINE=<its geometry.json> then holds unchanged views to it.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { closeVerificationSession } from "../../../../scripts/verify-emviz-session.mjs";
import { orderingFiles } from "../../../../packages/app/tests/fixtures/ordering.mjs";

const execute = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const cliPath = resolve(process.env.EMVIZ_CLI ?? join(repo, "packages/cli/dist/index.js"));
const recordOnly = process.env.EMVIZ_RECORD_ONLY === "1";
const baseline = process.env.EMVIZ_BASELINE ? JSON.parse(await readFile(process.env.EMVIZ_BASELINE, "utf8")) : undefined;
const evidence = join(resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/compact-idle-details")),
  new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));

const scratch = await mkdtemp(join(tmpdir(), "emviz-idle-details-"));
const orderingRoot = join(scratch, "ordering");
const modelRoot = join(scratch, "model");
const checks = [];
const pageErrors = [];
const record = {};
const sessions = [];
const pass = (name) => { checks.push(name); console.log("ok - " + name); };
let browser, diffServer, importServer;

const git = (root, ...args) => execute("git", ["-C", root, "-c", "user.name=emviz verification", "-c", "user.email=verification@example.invalid",
  "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args]);
const cli = async (...args) => JSON.parse((await execute(process.execPath, [cliPath, ...args], { cwd: scratch, timeout: 60_000 })).stdout);
async function open(root) {
  const session = await cli("open", root);
  sessions.push(session);
  return session;
}
async function seed(root) {
  await git(root, "init", "--quiet");
  await git(root, "add", ".");
  await git(root, "commit", "--quiet", "-m", "Seed disposable fixture");
}

async function checkout(directory) {
  const run = async (...args) => (await execute("git", ["-C", directory, ...args])).stdout.trim();
  return { sourceSha: await run("rev-parse", "HEAD"), modified: await run("status", "--porcelain") !== "" };
}

async function settle(page) {
  await page.evaluate(() => new Promise((done) => {
    let last = "", stable = 0;
    const frame = () => {
      const current = document.querySelector(".react-flow__viewport").style.transform;
      stable = current === last ? stable + 1 : 0;
      last = current;
      if (stable >= 20) done(); else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
}

const measure = (page) => page.evaluate(() => {
  const box = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const { left, top, width, height, bottom } = element.getBoundingClientRect();
    return { left, top, width, height, bottom };
  };
  const tabs = [...document.querySelectorAll(".inspector-tabs button")];
  return {
    workspace: box(".workspace"),
    canvas: box(".canvas"),
    panel: box(".panel-right"),
    tabs: box(".inspector-tabs"),
    toggle: box(".inspector-toggle"),
    controls: box(".react-flow__controls"),
    validation: box(".validation-fab"),
    heading: document.querySelector(".panel-right h2")?.textContent ?? null,
    guidanceShown: [...document.querySelectorAll(".panel-right p.muted")].some((element) => element.getClientRects().length > 0),
    tabsReachable: tabs.length === 2 && tabs.every((tab) => {
      const { left, top, width, height } = tab.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2) === tab;
    }),
    camera: document.querySelector(".react-flow__viewport").getAttribute("style")
  };
});

async function observe(page, name) {
  const state = await measure(page);
  record[name] = state;
  await page.screenshot({ path: join(evidence, name + ".png") });
  return state;
}

function assertRow(state, at) {
  if (recordOnly) return;
  const extra = state.panel.height - state.tabs.height;
  assert.ok(extra >= 0 && extra <= 2.5, `${at}: the panel is not one tab row: ${JSON.stringify(state)}`);
  assert.ok(Math.abs(state.canvas.bottom - state.panel.top) <= 0.5, `${at}: the canvas does not end at the row: ${JSON.stringify(state)}`);
  assert.equal(state.guidanceShown, false, `${at}: guidance is shown in the row`);
  assert.ok(state.tabsReachable, `${at}: a tab is covered or clipped`);
  for (const control of [state.controls, state.validation]) {
    assert.ok(control.bottom <= state.panel.top, `${at}: a canvas control reaches under the row: ${JSON.stringify(state)}`);
  }
}

/** The height comes from the panel alone: the toolbar above the workspace must not grow. */
function assertReturnedHeight(name) {
  if (!baseline) return;
  assert.ok(Math.abs(record[name].workspace.height - baseline[name].workspace.height) <= 1,
    `${name}: the workspace is ${record[name].workspace.height} high, was ${baseline[name].workspace.height}`);
  const gained = record[name].canvas.height - baseline[name].canvas.height;
  assert.ok(Math.abs(gained - (baseline[name].panel.height - record[name].panel.height)) <= 1,
    `${name}: the canvas gained ${gained}`);
}

function assertFullPanel(state, at) {
  assert.ok(Math.abs(state.panel.height - state.workspace.height * 0.3) <= 2.5, `${at}: the panel does not use its full height: ${JSON.stringify(state)}`);
  assert.ok(state.tabsReachable, `${at}: a tab is covered or clipped`);
}

function assertSameBoxes(name, parts = ["canvas", "panel"]) {
  if (!baseline) return;
  for (const part of parts) {
    for (const key of ["left", "top", "width", "height"]) {
      assert.ok(Math.abs(record[name][part][key] - baseline[name][part][key]) <= 1,
        `${name}: ${part} ${key} is ${record[name][part][key]}, was ${baseline[name][part][key]}`);
    }
  }
}

async function load(url, viewport) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  await settle(page);
  return { context, page };
}

async function selectOrdering(page) {
  const timeline = page.getByLabel("Timeline", { exact: true });
  await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Ordering" }).getAttribute("value"));
  await settle(page);
}

/** Drags empty canvas, which pans without selecting anything. */
async function panAway(page) {
  const pane = await page.locator(".react-flow__pane").boundingBox();
  await page.mouse.move(pane.x + pane.width - 20, pane.y + 20);
  await page.mouse.down();
  await page.mouse.move(pane.x + 20, pane.y + pane.height - 20, { steps: 8 });
  await page.mouse.up();
  await settle(page);
}

/** What is drawn outside the canvas: cards and branch arrows, counted so that an empty drawing cannot pass. */
const drawing = (page) => page.evaluate(() => {
  const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
  const boxes = (selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
  const cards = boxes(".react-flow__node .em-node");
  const branches = boxes(".react-flow__edge.scene-branch .react-flow__edge-path");
  const outside = [...cards, ...branches].filter((box) =>
    box.left < pane.left - 1 || box.right > pane.right + 1 || box.top < pane.top - 1 || box.bottom > pane.bottom + 1).length;
  return { cards: cards.length, branches: branches.length, outside };
});

/** The command card nearest the bottom of the canvas, the one a reopened panel is most likely to cover. */
async function lowestCommand(page) {
  return page.evaluate(() => {
    const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
    return [...document.querySelectorAll(".react-flow__node")].filter((node) => node.querySelector(".em-node-command"))
      .map((node) => ({ id: node.dataset.id, box: node.getBoundingClientRect() }))
      .filter(({ box }) => box.left >= pane.left && box.right <= pane.right && box.bottom <= pane.bottom - 60)
      .sort((a, b) => b.box.bottom - a.box.bottom)[0]?.id;
  });
}

const insideCanvas = (page, id) => page.evaluate((nodeId) => {
  const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
  const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`).getBoundingClientRect();
  return node.top >= pane.top && node.bottom <= pane.bottom && node.left >= pane.left && node.right <= pane.right;
}, id);

async function search(page, text, type) {
  await page.getByLabel("Search event model").fill(text);
  await page.locator(".search-results button").filter({ has: page.locator("small", { hasText: type }) }).first().click();
}

const toggle = (page) => page.locator(".inspector-toggle");
const expanded = (page) => toggle(page).getAttribute("aria-expanded");

/** Every PlaceOrder card, lowest first. The first is the reject step's, which the opened panel covers. */
const commandCards = (page) => page.evaluate(() => [...document.querySelectorAll(".react-flow__node")]
  .filter((node) => node.querySelector(".em-node-command")?.textContent.includes("PlaceOrder"))
  .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)
  .map((node) => node.dataset.id));

const visibleHeight = (page, id) => page.evaluate((nodeId) => {
  const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
  const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`).getBoundingClientRect();
  return Math.max(0, Math.min(node.bottom, pane.bottom) - Math.max(node.top, pane.top));
}, id);

/** A real pointer click on whatever part of the card the canvas shows. */
async function clickCard(page, id) {
  const point = await page.evaluate((nodeId) => {
    const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
    const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`).getBoundingClientRect();
    const left = Math.max(node.left, pane.left), right = Math.min(node.right, pane.right);
    const top = Math.max(node.top, pane.top), bottom = Math.min(node.bottom, pane.bottom);
    return right > left && bottom > top ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null;
  }, id);
  assert.ok(point, `card ${id} is not on the canvas`);
  await page.mouse.click(point.x, point.y);
  await settle(page);
}

const selectedCards = (page) => page.evaluate(() => [...document.querySelectorAll(".react-flow__node")]
  .filter((node) => node.querySelector(".em-node.selected")).map((node) => node.dataset.id));

const orderingOccurrence = (step) => JSON.stringify(["order", "ordering", step]);

const panelBody = (page) => page.evaluate(() => {
  const panel = document.querySelector("#inspector-details");
  return {
    heading: panel.querySelector(".panel-heading h2")?.textContent ?? null,
    occurrence: panel.querySelector(".occurrence-panel .meta-row code")?.textContent ?? null,
    shown: [...panel.querySelectorAll("h2, h3, button, summary, a, input")]
      .filter((element) => !element.closest(".inspector-bar") && element.getClientRects().length > 0).length,
    focusInBody: panel.contains(document.activeElement) && !document.activeElement.closest(".inspector-bar")
  };
});

const storage = (page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
const toggleFocused = (page) => page.evaluate(() => document.activeElement === window.foldButton);
const toggleReachable = (page) => page.evaluate(() => {
  const button = document.querySelector(".inspector-toggle");
  const { left, top, width, height } = button.getBoundingClientRect();
  return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
});

/** Folded is the idle row again: same panel and canvas height as with nothing selected. */
function assertFolded(state, idle, at) {
  assert.ok(Math.abs(state.panel.height - idle.panel.height) <= 1, `${at}: folded panel is ${state.panel.height}, idle row is ${idle.panel.height}`);
  assert.ok(Math.abs(state.canvas.height - idle.canvas.height) <= 1, `${at}: folded canvas is ${state.canvas.height}, idle canvas is ${idle.canvas.height}`);
  assert.ok(Math.abs(state.canvas.bottom - state.panel.top) <= 0.5, `${at}: the canvas does not end at the row`);
  assert.ok(state.tabsReachable, `${at}: a tab is covered or clipped`);
}

async function fold(viewport, url) {
  const at = String(viewport.width);
  const { context, page } = await load(url, viewport);
  await selectOrdering(page);
  const idle = await measure(page);
  const [reject, place] = await commandCards(page);
  const before = await visibleHeight(page, reject);
  assert.ok(before > 0, `${at}: the reject PlaceOrder is not on the idle canvas`);
  await clickCard(page, reject);
  const open = await observe(page, `${at}-reject-open`);
  const after = await visibleHeight(page, reject);
  record[`${at}-reject`] = { visibleIdle: before, visibleSelected: after };
  assert.equal(after, 0, `${at}: the open panel no longer covers the card, so this checks nothing`);
  assert.equal(open.camera, idle.camera);
  if (recordOnly) { await context.close(); return; }

  const body = await panelBody(page);
  assert.equal(body.heading, "PlaceOrder");
  assert.equal(body.occurrence, orderingOccurrence("reject"), `${at}: the click did not select the reject step's occurrence`);
  assert.equal(await expanded(page), "true", `${at}: Details does not start open`);
  assert.ok(open.toggle.left >= open.tabs.left + open.tabs.width && open.toggle.left + open.toggle.width <= open.panel.left + open.panel.width
    && Math.abs(open.toggle.top - open.tabs.top) <= 0.5 && Math.abs(open.toggle.height - open.tabs.height) <= 0.5,
  `${at}: the button is not beside the tabs: ${JSON.stringify(open)}`);
  assert.equal(await page.locator('[role="tablist"] .inspector-toggle').count(), 0, "the button is inside the tablist");
  const stored = await storage(page);
  await page.getByRole("tab", { name: "Details" }).focus();
  await page.keyboard.press("Tab");
  await toggle(page).evaluate((button) => { window.foldButton = button; });
  assert.ok(await toggleFocused(page), `${at}: Tab from the tab does not reach the button`);
  await page.keyboard.press("Enter");
  await settle(page);
  const folded = await observe(page, `${at}-reject-folded`);
  record[`${at}-reject`].visibleFolded = await visibleHeight(page, reject);
  assert.equal(await expanded(page), "false");
  assert.ok(await toggleFocused(page), `${at}: Enter moved focus off the button`);
  assertFolded(folded, idle, `${at} folded`);
  assert.equal(folded.camera, idle.camera, `${at}: folding moved the camera`);
  assert.equal(record[`${at}-reject`].visibleFolded, before, `${at}: folding does not show the card as before`);
  assert.equal((await panelBody(page)).shown, 0, `${at}: the folded body is shown`);
  assert.deepEqual(await selectedCards(page), [reject], `${at}: the folded card lost its selected highlight`);
  await page.keyboard.press("Tab");
  assert.equal((await panelBody(page)).focusInBody, false, `${at}: Tab reaches the folded body`);
  await page.keyboard.press("Shift+Tab");
  assert.ok(await toggleFocused(page));

  await page.keyboard.press("Space");
  await settle(page);
  const reopened = await observe(page, `${at}-reject-reopened`);
  assert.equal(await expanded(page), "true");
  assert.ok(await toggleFocused(page), `${at}: Space moved focus off the button`);
  assert.equal(reopened.camera, idle.camera, `${at}: opening moved the camera`);
  assert.deepEqual(await panelBody(page).then(({ heading, occurrence }) => ({ heading, occurrence })),
    { heading: body.heading, occurrence: body.occurrence }, `${at}: a different body came back`);
  assertFullPanel(reopened, `${at} reopened`);
  await page.keyboard.press("Space");
  await settle(page);
  assert.equal(await expanded(page), "false");
  assert.equal(await storage(page), stored, `${at}: folding wrote to browser storage`);

  await page.locator(".validation-fab").click();
  await page.locator(".validation-drawer").waitFor();
  await page.locator(".validation-drawer .panel-close").click();
  await page.locator(".validation-drawer").waitFor({ state: "detached" });
  assert.equal(await expanded(page), "false", `${at}: Validation opened Details`);
  await page.getByRole("tab", { name: "Details" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.locator("#inspector-agent").waitFor();
  await page.waitForFunction(() => document.activeElement.id === "inspector-tab-agent");
  assert.equal(await toggle(page).count(), 0, "the Agent tab has the button");
  assertFullPanel(await measure(page), `${at} Agent with a selection`);
  await page.keyboard.press("ArrowLeft");
  await page.locator("#inspector-details").waitFor();
  await page.waitForFunction(() => document.activeElement.id === "inspector-tab-details");
  assert.equal(await expanded(page), "false", `${at}: the same selection lost its fold on the Agent tab`);

  const large = await page.addStyleTag({ content: ".inspector-tabs button, .inspector-toggle { font-size: 32px; }" });
  await settle(page);
  const grown = await observe(page, `${at}-reject-folded-large`);
  assert.ok(grown.tabs.height > 45, `${at}: the larger font did not grow the tabs`);
  assert.ok(Math.abs(grown.canvas.bottom - grown.panel.top) <= 0.5, `${at}: the canvas does not end at the grown row`);
  assert.ok(grown.tabsReachable && await toggleReachable(page), `${at}: the grown row clips a control`);
  for (const control of [grown.controls, grown.validation]) assert.ok(control.bottom <= grown.panel.top);
  await large.evaluate((style) => style.remove());
  await settle(page);

  await clickCard(page, place);
  assert.equal(await expanded(page), "true", `${at}: another occurrence did not open Details`);
  const other = await panelBody(page);
  assert.equal(other.heading, "PlaceOrder");
  assert.equal(other.occurrence, orderingOccurrence("place"), `${at}: the second click did not select the place step's occurrence`);
  assert.deepEqual(await selectedCards(page), [place], `${at}: the highlight did not move to the second card`);
  await toggle(page).click();
  await settle(page);
  await clickCard(page, reject);
  assert.equal(await expanded(page), "true", `${at}: the next selection did not open Details`);
  await clickCard(page, place);
  assert.equal(await expanded(page), "true", `${at}: returning to an earlier selection kept its fold`);

  await toggle(page).click();
  await settle(page);
  await page.keyboard.press("Escape");
  await settle(page);
  assertRow(await measure(page), `${at} Escape from folded`);
  assert.equal(await toggle(page).count(), 0, "the idle row has the button");
  await clickCard(page, place);
  assert.equal(await expanded(page), "true", `${at}: reselecting after Escape stayed folded`);
  await context.close();
  pass(`${at}px: fold shows the reject PlaceOrder at the same camera; keyboard, selection, Escape, Agent, large text and Validation`);
}

/** The button exists up to 700 pixels, and a fold made there has no effect on a wider window. */
async function foldBoundary(url) {
  const { context, page } = await load(url, { width: 700, height: 900 });
  await selectOrdering(page);
  await search(page, "PlaceOrder", "command");
  await settle(page);
  assert.ok(await toggle(page).isVisible(), "700: no button");
  await toggle(page).click();
  await settle(page);
  assert.equal((await panelBody(page)).shown, 0);
  await observe(page, "700-folded");
  await page.setViewportSize({ width: 701, height: 900 });
  await settle(page);
  const wide = await observe(page, "701-after-fold");
  assert.equal(await toggle(page).isVisible(), false, "701: the button is shown");
  assert.ok((await panelBody(page)).shown > 0 && wide.panel.width === 330 && wide.panel.height > 600, JSON.stringify(wide));
  await page.setViewportSize({ width: 700, height: 900 });
  await settle(page);
  assert.equal(await expanded(page), "false", "back at 700 the same selection is still folded");
  await context.close();
  pass("700px has the button, 701px shows the whole right panel, also after folding");
}

async function assertNoFold(page, name, parts) {
  await search(page, "RegisterCustomer", "command");
  await settle(page);
  assert.equal((await observe(page, name)).heading, "RegisterCustomer");
  assert.equal(await toggle(page).count(), 0, `${name}: has the button`);
  assertSameBoxes(name, parts);
}

/** A saved view and an import fold like CLI Current: a selected node opens Details with the button. */
async function assertOpensFoldable(page, name) {
  await search(page, "RegisterCustomer", "command");
  await settle(page);
  const state = await observe(page, name);
  assert.equal(state.heading, "RegisterCustomer");
  if (recordOnly) return;
  assertFullPanel(state, name);
  assert.equal(await toggle(page).count(), 1, `${name}: has no button`);
}

await mkdir(evidence, { recursive: true });
try {
  for (const file of orderingFiles) {
    await mkdir(dirname(join(orderingRoot, file.path)), { recursive: true });
    await writeFile(join(orderingRoot, file.path), file.content);
  }
  await seed(orderingRoot);
  await cp(join(repo, "event-model"), join(modelRoot, "event-model"), { recursive: true });
  await cp(join(repo, ".event-modeling/config.yaml"), join(modelRoot, ".event-modeling/config.yaml"));
  await seed(modelRoot);

  const ordering = await open(orderingRoot);
  browser = await chromium.launch({ headless: process.env.EMVIZ_HEADED !== "1" });

  for (const viewport of [{ width: 390, height: 844 }, { width: 680, height: 900 }]) {
    const at = String(viewport.width);
    const { context, page } = await load(ordering.url, viewport);
    await selectOrdering(page);
    const idle = await observe(page, `${at}-idle`);
    assertRow(idle, `${at} idle`);
    if (!recordOnly) assertReturnedHeight(`${at}-idle`);

    const command = await lowestCommand(page);
    assert.ok(command, "a command card to select");
    await page.locator(`.react-flow__node[data-id="${command}"]`).click();
    await settle(page);
    const selected = await observe(page, `${at}-selected`);
    assertFullPanel(selected, `${at} selected`);
    assert.equal(selected.camera, idle.camera, `${at}: selecting keeps the camera`);
    assert.notEqual(selected.heading, "Selection");
    record[`${at}-selected`].selectedCardInsideCanvas = await insideCanvas(page, command);
    await page.getByRole("button", { name: "Focus selected node" }).click();
    await settle(page);
    assert.ok(await insideCanvas(page, command), `${at}: Focus selected node shows the card`);
    const focused = await measure(page);

    await page.keyboard.press("Escape");
    await settle(page);
    const cleared = await observe(page, `${at}-cleared`);
    assertRow(cleared, `${at} cleared`);
    assert.equal(cleared.camera, focused.camera, `${at}: clearing keeps the camera`);
    assert.ok(recordOnly || cleared.canvas.height > selected.canvas.height);

    await page.getByRole("tab", { name: "Details" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.locator("#inspector-agent").waitFor();
    const agent = await observe(page, `${at}-agent`);
    assertFullPanel(agent, `${at} Agent`);
    // InspectorTabs moves focus on the next frame.
    await page.waitForFunction(() => document.activeElement.id === "inspector-tab-agent");
    await page.keyboard.press("ArrowLeft");
    await page.locator("#inspector-details").waitFor();
    // InspectorTabs moves focus on the next frame.
    await page.waitForFunction(() => document.activeElement.id === "inspector-tab-details");
    assertRow(await measure(page), `${at} back from Agent`);
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), cleared.camera, `${at}: tabs keep the camera`);
    pass(`${at}px: idle, select, Focus selected node, clear and the Agent tab by keyboard`);

    await panAway(page);
    const away = await drawing(page);
    assert.ok(away.outside > 0, `${at}: the drag moved nothing out of view`);
    await page.getByRole("button", { name: "Fit View", exact: true }).click();
    await settle(page);
    await observe(page, `${at}-fit`);
    const fitted = await drawing(page);
    record[`${at}-fit`].drawing = fitted;
    assert.ok(fitted.cards > 0 && fitted.branches === 2 && fitted.outside === 0, `${at}: Fit View leaves ${JSON.stringify(fitted)}`);
    await page.locator(".validation-fab").click();
    await page.locator(".validation-drawer").waitFor();
    await page.locator(".validation-drawer .panel-close").click();
    await page.locator(".validation-drawer").waitFor({ state: "detached" });
    await page.getByRole("tab", { name: "Agent" }).click();
    await page.locator("#inspector-agent").waitFor();
    assertFullPanel(await measure(page), `${at} Agent by pointer`);
    await page.getByRole("tab", { name: "Details" }).click();
    await page.locator("#inspector-details").waitFor();
    assertRow(await measure(page), `${at} back to Details by pointer`);

    if (!recordOnly) {
      await page.addStyleTag({ content: ".inspector-tabs button { font-size: 32px; }" });
      const large = await measure(page);
      assert.ok(large.tabs.height > idle.tabs.height + 20, `${at}: the larger font did not grow the tabs`);
      assertRow(large, `${at} with larger tabs`);
    }
    pass(`${at}px: Fit View shows the whole Ordering drawing, Validation and both tabs take normal clicks`);
    await context.close();
  }

  for (const viewport of [{ width: 390, height: 844 }, { width: 680, height: 900 }]) await fold(viewport, ordering.url);
  if (!recordOnly) await foldBoundary(ordering.url);

  {
    const { context, page } = await load(ordering.url, { width: 1200, height: 850 });
    const idle = await observe(page, "1200-idle");
    assert.ok(idle.guidanceShown && idle.panel.width === 330 && idle.panel.height > 600, JSON.stringify(idle));
    assertSameBoxes("1200-idle");
    await selectOrdering(page);
    await search(page, "PlaceOrder", "command");
    await settle(page);
    await observe(page, "1200-selected");
    assertSameBoxes("1200-selected");
    assert.equal(await toggle(page).isVisible(), false, "1200: the button is shown");
    await context.close();
    pass("1200px keeps the right panel and its guidance");
  }

  {
    const { context, page } = await load(ordering.url, { width: 390, height: 844 });
    const lanes = page.getByRole("group", { name: "Lanes" }).getByRole("button");
    const names = await lanes.allInnerTexts();
    const compact = page.getByRole("button", { name: "Compact", exact: true });
    const expanded = page.getByRole("button", { name: "Expanded", exact: true });
    if (!recordOnly) assert.deepEqual(names, ["Compact", "Expanded"]);
    if (!recordOnly) assert.equal(await expanded.getAttribute("aria-pressed"), "true", "the first view of a new browser is Expanded");
    await compact.click();
    await page.reload();
    await page.locator(".lane-band").first().waitFor();
    await settle(page);
    assert.equal(await compact.getAttribute("aria-pressed"), "true", "the stored choice survives a reload");
    assertRow(await observe(page, "390-compact-idle"), "390 compact lanes");
    if (!recordOnly) {
      // What emviz 0.27 stored for レーンなし.
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage)) if (key.includes("lane-view")) localStorage.setItem(key, "off");
      });
      await page.reload();
      await page.locator(".lane-band").first().waitFor();
      assert.equal(await expanded.getAttribute("aria-pressed"), "true", "a stored レーンなし opens Expanded");
    }
    record.lanes = { names };
    await context.close();
    pass(`lane buttons ${names.join(" / ")}: the first view, and choices kept over a reload`);
  }

  const model = await open(modelRoot);
  {
    const { context, page } = await load(model.url, { width: 390, height: 844 });
    assertRow(await observe(page, "model-idle"), "repository model idle");
    await search(page, "RegisterCustomer", "command");
    await settle(page);
    const details = await observe(page, "model-details");
    assert.equal(details.heading, "RegisterCustomer");
    assertFullPanel(details, "searched command");
    if (!recordOnly) assert.ok(await toggle(page).isVisible(), "a searched command has no button");
    await search(page, "gwt", "gwt");
    await settle(page);
    assertFullPanel(await observe(page, "model-scenario"), "scenario details");
    assert.equal(await toggle(page).count(), 0, "scenario details have the button");
    await page.getByRole("tab", { name: "Agent" }).click();
    await page.locator(".scenario-consultation").waitFor();
    const consultation = await observe(page, "model-consultation");
    assert.ok(Math.abs(consultation.panel.height - consultation.workspace.height * 0.6) <= 2.5, `consultation height: ${JSON.stringify(consultation)}`);
    assert.ok(consultation.tabsReachable, "consultation: a tab is covered or clipped");
    assertSameBoxes("model-consultation");
    await page.getByRole("tab", { name: "Details" }).click();
    assertFullPanel(await measure(page), "scenario details after consultation");
    await page.getByRole("button", { name: "All scenarios" }).click();
    await page.locator(".gwt-all-list").waitFor();
    assertFullPanel(await observe(page, "model-scenario-list"), "scenario list");
    assert.equal(await toggle(page).count(), 0, "the scenario list has the button");
    await page.locator(".panel-right").getByRole("button", { name: "Close", exact: true }).click();
    await settle(page);
    assertRow(await measure(page), "after closing the scenario list");
    pass("repository model: search to details, scenario details, scenario list, close back to one row");

    await page.getByRole("button", { name: "Open menu" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export" }).click()]);
    const exported = join(evidence, "export.html");
    await download.saveAs(exported);
    await context.close();

    const offline = await load(pathToFileURL(exported).href, { width: 390, height: 844 });
    const state = await observe(offline.page, "export-idle");
    assertRow(state, "offline export idle");
    assertSameBoxes("export-idle");
    await assertOpensFoldable(offline.page, "export-selected");
    await offline.context.close();
    pass("offline export: one tab row, a selected node opens Details with the button");
  }

  {
    const appRoot = join(dirname(cliPath), "app");
    const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
    importServer = createServer((request, response) => {
      const path = new URL(request.url, "http://localhost").pathname;
      const file = join(appRoot, path === "/" ? "index.html" : path);
      if (path.startsWith("/api/") || !file.startsWith(appRoot) || !existsSync(file) || !statSync(file).isFile()) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
      createReadStream(file).pipe(response);
    });
    await new Promise((done) => importServer.listen(0, "127.0.0.1", done));
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${importServer.address().port}`);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("Import folder", { exact: true }).click()]);
    await chooser.setFiles(modelRoot);
    await page.locator(".react-flow__node").first().waitFor();
    await settle(page);
    const state = await observe(page, "import-idle");
    assertRow(state, "manual import idle");
    assertSameBoxes("import-idle");
    await assertOpensFoldable(page, "import-selected");
    await context.close();
    pass("manual import: one tab row, a selected node opens Details with the button");
  }

  {
    await appendFile(join(modelRoot, "event-model/events.yaml"), "\n  CompactRowChecked:\n    fields: 'at: string'\n");
    diffServer = spawn(process.execPath, [cliPath, "diff", "HEAD", modelRoot], { cwd: modelRoot });
    const url = await new Promise((done, fail) => {
      let output = "";
      const timer = setTimeout(() => fail(new Error("diff server printed no URL: " + output)), 30_000);
      for (const stream of [diffServer.stdout, diffServer.stderr]) stream.on("data", (chunk) => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+\S*/);
        if (match) { clearTimeout(timer); done(match[0]); }
      });
      diffServer.on("exit", (code) => fail(new Error(`diff server exited ${code}: ${output}`)));
    });
    const { context, page } = await load(url, { width: 390, height: 844 });
    await page.locator(".app-shell.diff-mode").waitFor();
    const state = await observe(page, "diff-idle");
    assert.ok(state.guidanceShown, "diff keeps the guidance");
    assertSameBoxes("diff-idle", ["canvas"]);
    if (!recordOnly) {
      assertFullPanel(state, "diff idle");
      await page.locator(".diff-list-item").filter({ hasText: "CompactRowChecked" }).click();
      await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: "CompactRowChecked", exact: true }).click({ trial: true });
    }
    await assertNoFold(page, "diff-selected", ["canvas"]);
    await context.close();
    pass("diff view keeps the Diff list above a lower Details panel");
  }

  assert.deepEqual(pageErrors, []);
  await writeFile(join(evidence, "geometry.json"), JSON.stringify(record, null, 2));
  await writeFile(join(evidence, "verification.json"), JSON.stringify({
    script: await checkout(repo),
    cli: { path: cliPath, version: JSON.parse(await readFile(join(dirname(cliPath), "../package.json"), "utf8")).version },
    recordOnly, checks
  }, null, 2));
} finally {
  console.log("evidence: " + evidence);
  diffServer?.kill();
  importServer?.closeAllConnections();
  importServer?.close();
  await browser?.close().catch((error) => { console.error(error); process.exitCode = 1; });
  let closed = true;
  for (const session of sessions) {
    await closeVerificationSession(session.pid, () => cli("close", "--url", session.url, "--token", session.token)).catch((error) => {
      closed = false;
      console.error(error.message);
      process.exitCode = 1;
    });
  }
  // A server that will not close keeps its project.
  if (closed) await rm(scratch, { recursive: true, force: true });
}
