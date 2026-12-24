#!/usr/bin/env node
// Real-CLI journey for lane names on a narrow view. It opens the Ordering fixture that
// packages/app/tests/scene-links.browser.mjs defines, so the two cannot drift apart.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";

const execute = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const cliPath = join(repo, "packages/cli/dist/index.js");
const evidence = join(resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/narrow-lane-labels")),
  new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));

const testSource = await readFile(join(repo, "packages/app/tests/scene-links.browser.mjs"), "utf8");
const from = testSource.indexOf('  const stock = "event-model/features/stock/count.slice.yaml";');
const to = testSource.indexOf("  assert.deepEqual(inventory.modelIssues, []);");
assert.ok(from >= 0 && to > from, "the Ordering fixture must still be in scene-links.browser.mjs");
const files = new Function("loadEventModelProjectFromFiles", testSource.slice(from, to) + "return inventory;")((input) => input);

const projectRoot = await mkdtemp(join(tmpdir(), "emviz-lane-labels-"));
const run = (command, args) => execute(command, args, { cwd: projectRoot, timeout: 60_000 });
const cli = async (...args) => JSON.parse((await run(process.execPath, [cliPath, ...args])).stdout);
const checks = [];
const pass = (name) => { checks.push(name); console.log("ok - " + name); };
let session, browser;

/** Everything a lane name must not cover, plus the names themselves, as drawn. */
const geometry = (page) => page.evaluate(() => {
  const box = (element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return { text: element.textContent.trim().slice(0, 40), left, right, top, bottom };
  };
  const all = (selector) => [...document.querySelectorAll(selector)].map(box).filter((rect) => rect.right > rect.left && rect.bottom > rect.top);
  return {
    camera: document.querySelector(".react-flow__viewport").getAttribute("style"),
    selected: [...document.querySelectorAll(".react-flow__node .em-node.selected")].map((node) => node.closest(".react-flow__node").dataset.id),
    canvas: box(document.querySelector(".react-flow")),
    labels: all(".lane-label"),
    bands: all(".lane-band"),
    obstacles: all(".react-flow__node .em-node, .story-toggle, .scene-branch-label, .external-marker, .react-flow__panel, .validation-fab, .validation-fab strong, .canvas-navigation-help"),
    arrows: [...document.querySelectorAll(".react-flow__edge.scene-branch .react-flow__edge-path")].map((path) => path.getAttribute("d"))
  };
});

const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
function assertClear(state, at) {
  for (const [index, label] of state.labels.entries()) {
    const hit = [...state.obstacles, ...state.labels.slice(index + 1)].find((other) => meets(label, other));
    assert.equal(hit, undefined, `${at}: ${label.text} covers ${JSON.stringify(hit)}`);
    assert.ok(label.left >= state.canvas.left && label.right <= state.canvas.right && label.top >= state.canvas.top && label.bottom <= state.canvas.bottom,
      `${at}: ${label.text} is outside the canvas`);
  }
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

/** Drags empty canvas, which pans without selecting anything. */
async function pan(page, dx, dy) {
  const canvas = await page.locator(".react-flow").boundingBox();
  const start = { x: canvas.x + canvas.width - 30, y: canvas.y + 40 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 8 });
  await page.mouse.up();
  await settle(page);
}

await mkdir(evidence, { recursive: true });
try {
  for (const file of files) {
    await mkdir(dirname(join(projectRoot, file.path)), { recursive: true });
    await writeFile(join(projectRoot, file.path), file.content);
  }
  await run("git", ["init", "--quiet"]);
  await run("git", ["add", "."]);
  await run("git", ["-c", "user.name=emviz verification", "-c", "user.email=verification@example.invalid", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "Seed disposable ordering fixture"]);
  session = await cli("open", projectRoot);
  browser = await chromium.launch({ headless: process.env.EMVIZ_HEADED !== "1" });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(session.url);
  await page.locator(".react-flow__node").first().waitFor();
  const timeline = page.getByLabel("Timeline", { exact: true });
  await timeline.selectOption(await timeline.locator("option").filter({ hasText: "Ordering" }).getAttribute("value"));
  await settle(page);
  const fit = async () => { await page.getByRole("button", { name: "Fit View", exact: true }).click(); await settle(page); };
  const layout = async (name) => { await page.getByRole("button", { name, exact: true }).click(); await settle(page); };
  const record = {};
  const observe = async (name) => {
    record[name] = await geometry(page);
    await page.screenshot({ path: join(evidence, name + ".png") });
    return record[name];
  };
  const names = (state) => state.labels.map((label) => label.text);

  await fit();
  await page.locator(".react-flow__node .em-node-command").first().click();
  await settle(page);
  const current = await observe("1-current-fit");
  assert.equal(current.selected.length, 1, "a command is selected before switching");

  for (const [view, key, first] of [["集約", "2-compact-switch", "Screens"], ["展開", "4-expanded-switch", "Unassigned actor"]]) {
    // Fit View lands within a pixel of its last result, so the camera is read right before each switch.
    const before = await geometry(page);
    await layout(view);
    const switched = await observe(key);
    assert.equal(switched.camera, before.camera, view + " keeps the camera");
    assert.deepEqual(switched.selected, current.selected, view + " keeps the selection");
    assert.ok(names(switched).includes(first) && names(switched).includes("Commands / Queries"), `${view} shows names at once: ${names(switched)}`);
    assertClear(switched, key);
    pass(`${view}: ${switched.labels.length} names right after switching, camera and selection unchanged, nothing covered`);
    if (view === "集約") {
      await fit();
      const fitted = await observe("3-compact-fit");
      assert.ok(names(fitted).includes("Screens") && names(fitted).includes("Commands / Queries"));
      assertClear(fitted, "compact fit");
      pass("manual Fit View in the compact view still shows the names, nothing covered");
      await layout("現行配置");
      await fit();
    }
  }

  await layout("集約");
  await fit();
  await layout("現行配置");
  await fit();
  await layout("集約");
  let index = 0;
  for (const [dx, dy] of [[60, 0], [60, 0], [-40, -30], [-60, 40], [-100, 0]]) {
    await pan(page, dx, dy);
    assertClear(await observe("5-pan-" + ++index), "pan " + index);
  }
  pass("after five pans no name covers a card, control, condition or other name");

  // Push the bands against the left edge, where no name fits beside them and cards fill them.
  const bands = (await geometry(page)).bands;
  await pan(page, 8 - Math.min(...bands.map((band) => band.left)), 0);
  const crowded = await observe("6-no-room");
  assert.deepEqual(names(crowded), [], "a band with no free space gets no name");
  pass("with no free space beside or inside a band, no name is forced onto it");

  await page.setViewportSize({ width: 1440, height: 900 });
  await fit();
  const wideCompact = await observe("7-wide-compact");
  assertClear(wideCompact, "wide compact");
  await layout("展開");
  assertClear(await observe("8-wide-expanded"), "wide expanded");
  assert.equal(wideCompact.arrows.length, 2);
  pass("wide compact and expanded views show names with nothing covered; both branch arrows are drawn");

  assert.deepEqual(pageErrors, []);
  await writeFile(join(evidence, "geometry.json"), JSON.stringify(record, null, 2));
  await writeFile(join(evidence, "verification.json"), JSON.stringify({
    revision: (await execute("git", ["rev-parse", "HEAD"], { cwd: repo })).stdout.trim(), checks
  }, null, 2));
  console.log("evidence: " + evidence);
} finally {
  await browser?.close();
  if (session) await cli("close", "--url", session.url, "--token", session.token);
  await rm(projectRoot, { recursive: true, force: true });
}
