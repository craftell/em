#!/usr/bin/env node
// Real-CLI journey for lane names on a narrow view, on the Ordering fixture of the scene links test.
// EMVIZ_CLI runs another checkout's built CLI. EMVIZ_RECORD_ONLY=1 records that build's views without
// the narrow-view checks; EMVIZ_BASELINE=<its geometry.json> then holds the unchanged views to it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { closeVerificationSession } from "../../../../scripts/verify-emviz-session.mjs";
import { orderingFiles as files } from "../../../../packages/app/tests/fixtures/ordering.mjs";

const execute = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const cliPath = resolve(process.env.EMVIZ_CLI ?? join(repo, "packages/cli/dist/index.js"));
const recordOnly = process.env.EMVIZ_RECORD_ONLY === "1";
const baseline = process.env.EMVIZ_BASELINE ? JSON.parse(await readFile(process.env.EMVIZ_BASELINE, "utf8")) : undefined;
const evidence = join(resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/narrow-lane-labels")),
  new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));

const projectRoot = await mkdtemp(join(tmpdir(), "emviz-lane-labels-"));
const run = (command, args) => execute(command, args, { cwd: projectRoot, timeout: 60_000 });
const cli = async (...args) => JSON.parse((await run(process.execPath, [cliPath, ...args])).stdout);
const checks = [];
const pass = (name) => { checks.push(name); console.log("ok - " + name); };
let session, browser;

/** The source a build or this script came from; `modified` means the SHA alone does not identify it. */
async function checkout(directory) {
  const git = async (...args) => (await execute("git", ["-C", directory, ...args])).stdout.trim();
  return { sourceSha: await git("rev-parse", "HEAD"), modified: await git("status", "--porcelain") !== "" };
}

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
    arrows: [...document.querySelectorAll(".react-flow__edge.scene-branch .react-flow__edge-path")].map((path) => path.getAttribute("d")),
    linePoints: [...document.querySelectorAll(".react-flow__edge-path")].flatMap((path) => {
      const length = path.getTotalLength(), matrix = path.getScreenCTM();
      return Array.from({ length: Math.ceil(length / 2) + 1 }, (_, index) => {
        const { x, y } = path.getPointAtLength(Math.min(length, index * 2)).matrixTransform(matrix);
        return { x, y };
      });
    })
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

/** Only the narrow compact view moves names, and a moved name sits beside its band, over no drawn line. */
function assertMovedClearOfLines(state, at) {
  const bandLeft = Math.min(...state.bands.map((band) => band.left));
  for (const label of state.labels.filter((label) => label.left < bandLeft)) {
    const hit = state.linePoints.find((point) => point.x > label.left && point.x < label.right && point.y > label.top && point.y < label.bottom);
    assert.equal(hit, undefined, `${at}: ${label.text} covers a drawn line at ${JSON.stringify(hit)}`);
  }
}

/** The same numbers within what Fit View and edge measurement already vary by from run to run. */
function assertSameDrawing(actual, expected, at) {
  const near = (a, b, what) => {
    assert.equal(a.length, b.length, `${at}: ${what} count`);
    a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= 2, `${at}: ${what} ${a} differs from ${b}`));
  };
  assert.deepEqual(actual.labels.map((label) => label.text), expected.labels.map((label) => label.text), `${at}: names`);
  actual.labels.forEach((label, index) => near([label.left, label.top], [expected.labels[index].left, expected.labels[index].top], label.text));
  assert.equal(actual.arrows.length, 2, `${at}: both branch arrows`);
  actual.arrows.forEach((path, index) => near(path.match(/-?[\d.]+/g).map(Number), expected.arrows[index].match(/-?[\d.]+/g).map(Number), "arrow " + index));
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

const transform = (camera) => camera.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/).slice(1).map(Number);

/** Drags empty canvas, which pans without selecting anything. */
async function pan(page, dx, dy) {
  const start = await page.evaluate(() => {
    const { left, right, top, bottom } = document.querySelector(".react-flow").getBoundingClientRect();
    for (let y = top + 40; y < bottom; y += 10) {
      for (let x = right - 30; x > left; x -= 10) {
        if (document.elementFromPoint(x, y)?.matches(".react-flow__pane")) return { x, y };
      }
    }
  });
  assert.ok(start, "the canvas has an empty point to drag");
  const [fromX, fromY] = transform((await geometry(page)).camera);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 8 });
  await page.mouse.up();
  await settle(page);
  const [toX, toY] = transform((await geometry(page)).camera);
  assert.ok(Math.abs(toX - fromX - dx) <= 1 && Math.abs(toY - fromY - dy) <= 1, `a drag of ${[dx, dy]} moved the canvas by ${[toX - fromX, toY - fromY]}`);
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
  /**
   * Holds where Fit View itself landed to the baseline, then removes its jitter so the drawings can be compared.
   * Twelve runs of one 0.18.2 build kept x and zoom and spread y over 2px.
   */
  const align = async (key) => {
    if (!baseline) return;
    const [x, y, zoom] = transform((await geometry(page)).camera), [toX, toY, toZoom] = transform(baseline[key].camera);
    assert.ok(zoom === toZoom && Math.abs(toX - x) <= 2 && Math.abs(toY - y) <= 2,
      `${key}: camera ${[x, y, zoom]} before aligning differs from the baseline ${[toX, toY, toZoom]}`);
    if (Math.round(toX - x) || Math.round(toY - y)) await pan(page, Math.round(toX - x), Math.round(toY - y));
  };
  const unchanged = async (key) => {
    const state = await observe(key);
    assertClear(state, key);
    if (baseline) {
      assert.equal(state.camera, baseline[key].camera, key + ": same camera as the baseline");
      assertSameDrawing(state, baseline[key], key);
    }
    return state;
  };
  /** Switches from the other layout, fitted, and checks that neither camera nor selection moved. */
  const switchTo = async (view, key) => {
    const before = await geometry(page);
    await layout(view);
    const state = await observe(key);
    assert.equal(state.camera, before.camera, view + " keeps the camera");
    assert.deepEqual(state.selected, before.selected, view + " keeps the selection");
    return state;
  };

  await layout("Expanded");
  await page.locator(".react-flow__node .em-node-command").first().click();
  await settle(page);
  // Fit with the command selected, so the drawing fits the canvas above the open panel.
  await fit();
  await align("1-expanded-fit");
  const fitted = await observe("1-expanded-fit");
  assert.equal(fitted.selected.length, 1, "a command is selected before switching");

  const switched = await switchTo("Compact", "2-compact-switch");
  if (!recordOnly) {
    assert.ok(names(switched).includes("Screens") && names(switched).includes("Commands / Queries"), `names at once: ${names(switched)}`);
    assertClear(switched, "compact switch");
    assertMovedClearOfLines(switched, "compact switch");
    pass(`Compact: ${switched.labels.length} names right after switching, camera and selection unchanged, nothing covered`);
  }
  await fit();
  await align("3-compact-fit");
  await unchanged("3-compact-fit");

  await switchTo("Expanded", "4-expanded-switch");
  await unchanged("4-expanded-switch");
  await fit();
  await align("5-expanded-fit");
  await unchanged("5-expanded-fit");

  if (!recordOnly) {
    await layout("Compact");
    let index = 0;
    for (const [dx, dy] of [[60, 0], [60, 0], [-40, -30], [-60, 40], [-100, 0]]) {
      await pan(page, dx, dy);
      const state = await observe("6-pan-" + ++index);
      assertClear(state, "pan " + index);
      assertMovedClearOfLines(state, "pan " + index);
    }
    pass("after five pans no name covers a card, control, condition or other name, and no moved name covers a line");

    // Push the bands against the left edge, where no name fits beside them and cards fill them.
    const bands = (await geometry(page)).bands;
    await pan(page, 8 - Math.min(...bands.map((band) => band.left)), 0);
    assert.deepEqual(names(await observe("7-no-room")), [], "a band with no free space gets no name");
    pass("with no free space beside or inside a band, no name is forced onto it");
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await layout("Compact");
  await fit();
  await align("8-wide-compact");
  await unchanged("8-wide-compact");
  await layout("Expanded");
  await unchanged("9-wide-expanded");
  if (baseline) pass("manual Fit View, narrow expanded and wide views match the baseline names, positions and both branch arrows");

  assert.deepEqual(pageErrors, []);
  await writeFile(join(evidence, "geometry.json"), JSON.stringify(record, null, 2));
  await writeFile(join(evidence, "verification.json"), JSON.stringify({
    script: await checkout(repo),
    cli: { version: JSON.parse(await readFile(join(dirname(cliPath), "../package.json"), "utf8")).version, ...await checkout(dirname(cliPath)) },
    checks
  }, null, 2));
  console.log("evidence: " + evidence);
} finally {
  // A browser that will not close must not leave the detached server running; a server that will not close keeps its project.
  await browser?.close().catch((error) => { console.error(error); process.exitCode = 1; });
  let closed = true;
  if (session) await closeVerificationSession(session.pid, () => cli("close", "--url", session.url, "--token", session.token)).catch((error) => {
    closed = false;
    console.error(error.message);
    process.exitCode = 1;
  });
  if (closed) await rm(projectRoot, { recursive: true, force: true });
}
