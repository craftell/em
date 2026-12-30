import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { clickStoryAction } from "./pointer.mjs";

const root = resolve(import.meta.dirname, "../../..");
const project = await mkdtemp(join(tmpdir(), "emviz-jump-"));
let server, browser, url;
before(async () => {
  for (const folder of ["event-model", ".event-modeling"]) await cp(join(root, folder), join(project, folder), { recursive: true });
  const slice = "event-model/features/customer-onboarding/view-customer-home/view-customer-home.slice.yaml";
  const feature = await readFile(join(root, "docs/examples/customer-onboarding.feature.yaml"), "utf8");
  await rm(join(project, "event-model/stories/customer-onboarding.yaml"));
  await writeFile(join(project, "event-model/features/customer-onboarding/customer-onboarding.feature.yaml"), feature + `
  - id: visits
    name: Visits
    steps:
      - { id: first, story: home, slice: ${slice} }
      - { id: next, story: home, slice: ${slice}, after: [first] }
`);
  server = spawn(process.execPath, [join(root, "packages/cli/dist/index.js"), "serve", project], { cwd: project });
  for await (const line of createInterface({ input: server.stdout })) {
    const address = line.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+\/\S*)/);
    if (address) { url = address[1]; break; }
  }
  assert.ok(url, "the local CLI started");
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (server?.exitCode === null) {
    const done = once(server, "close");
    server.kill();
    await done;
  }
  await rm(project, { recursive: true });
});

async function camera(page, frames = 4) {
  return page.locator(".react-flow__viewport").evaluate((view, frames) => new Promise((resolve) => {
    let last, stable = 0;
    requestAnimationFrame(function frame() {
      const transform = view.style.transform;
      stable = last === transform ? stable + 1 : 0;
      last = transform;
      if (stable >= frames) resolve(transform);
      else requestAnimationFrame(frame);
    });
  }), frames);
}

// Search navigation must return to the exact place, including the first move with no prior selection.
test("Slice jumps round-trip through every fold and selection on a repeated Timeline", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(3500);
  try {
    await page.goto(url);
    const timeline = page.getByLabel("Timeline", { exact: true });
    const visits = await timeline.locator("option").filter({ hasText: "Visits" }).getAttribute("value");
    await timeline.selectOption(visits);
    await page.locator(".slice-header").nth(1).waitFor();
    const search = page.getByLabel("Search event model");
    await camera(page, 12);
    const folds = page.locator(".story-toggle");
    const snapshot = async () => ({
      camera: await camera(page), timeline: await timeline.inputValue(),
      expanded: await folds.evaluateAll((buttons) => buttons.map((button) => button.ariaExpanded)),
      selection: await page.locator(".occurrence-panel").allTextContents()
    });
    for (const mask of [0, 1, 2, 3]) {
      for (const selected of [null, 0, 1]) {
        for (const target of [0, 1]) {
          await page.keyboard.press("Escape");
          await clickStoryAction(page, "Expand all stories");
          for (const i of [0, 1]) if (mask & (1 << i)) await folds.nth(i).press("Enter");
          if (selected !== null) {
            await search.fill("View Customer Home");
            await page.locator(".search-results button").filter({ has: page.locator("small", { hasText: "slice" }) }).nth(selected).click();
          }
          const origin = await snapshot();
          assert.equal(origin.selection.length, Number(selected !== null));
          await page.keyboard.press("/");
          await page.keyboard.insertText("View Customer Home");
          if (target) await page.keyboard.press("ArrowDown");
          await page.keyboard.press("Enter");
          const arrival = await snapshot();
          assert.equal(arrival.timeline, visits);
          const pane = await page.locator(".react-flow").boundingBox();
          const title = await page.locator(".group-slice.selected .group-title").boundingBox();
          assert.ok(title.x >= pane.x && title.x < pane.x + pane.width && title.y >= pane.y && title.y + title.height <= pane.y + pane.height);
          assert.match(arrival.selection.join(), target ? /"next"/ : /"first"/);
          assert.deepEqual(arrival.expanded, origin.expanded.map((value, i) => i === target ? "true" : value));
          await page.getByRole("button", { name: "Back", exact: true }).click();
          assert.deepEqual(await snapshot(), origin);
          await page.getByRole("button", { name: "Forward", exact: true }).click();
          assert.deepEqual(await snapshot(), arrival);
        }
      }
    }
  } finally { await page.close(); }
});

// The search shortcut must not turn an IME confirmation or a Details selection into a camera move.
test("only explicit Slice navigation moves the canvas, and Actor exclusions explain why it cannot", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(3500);
  try {
    await page.goto(url);
    const search = page.getByLabel("Search event model");
    const results = page.locator(".search-results");
    const name = "View Subscription Status";
    await page.locator(".slice-header").first().waitFor();
    const origin = await camera(page, 12);
    await page.keyboard.press("/");
    await page.keyboard.insertText(name);
    await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await results.getByRole("button", { name: `${name} slice`, exact: true }).waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name, exact: true }).waitFor();
    await search.fill("slice");
    await search.press("/");
    assert.equal(await search.inputValue(), "slice/");
    await search.fill("slice");
    await search.press("ArrowUp");
    assert.ok(await results.evaluate((menu) => menu.scrollTop > 0 && menu.scrollHeight > menu.clientHeight));
    await search.press("Escape");
    assert.equal(await results.count(), 0);
    assert.equal(await page.getByRole("heading", { name, exact: true }).count(), 1);
    assert.equal(await camera(page), origin);
    await page.locator(".actor-filter summary").click();
    const actor = page.getByRole("checkbox", { name: "Visitor", exact: true });
    await actor.check();
    await page.locator(".actor-filter summary").click();
    await search.fill(name);
    await search.press("Enter");
    assert.match(await results.innerText(), /Actor filter/);
    assert.equal(await camera(page), origin);
    assert.equal(await page.getByLabel("Back", { exact: true }).isDisabled(), true);
    await search.press("Escape");
    await page.locator(".actor-filter summary").click();
    assert.equal(await actor.isChecked(), true);
  } finally { await page.close(); }
});

// On a short canvas, Slice navigation must keep the name visible even when only the first card fits.
test("jump and Focus show the same first card with its Slice name on a narrow screen", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(3500);
  try {
    await page.goto(url);
    await page.locator(".slice-header").first().waitFor();
    await camera(page, 12);
    const name = "View Subscription Status";
    const search = page.getByLabel("Search event model");
    await search.fill(name);
    // A long jump should not shrink the diagram below its starting overview on the way in.
    const scales = await page.locator(".react-flow__viewport").evaluateHandle((view) => {
      const scale = () => new DOMMatrix(view.style.transform).a;
      const start = scale();
      let minimum = start;
      const observer = new MutationObserver(() => { minimum = Math.min(minimum, scale()); });
      observer.observe(view, { attributes: true, attributeFilter: ["style"] });
      return () => {
        observer.disconnect();
        return { start, minimum, end: scale() };
      };
    });
    await page.getByRole("button", { name: `移動 ${name}` }).tap();
    const arrival = await camera(page);
    const { start, minimum, end } = await scales.evaluate((read) => read());
    assert.ok(end > start);
    assert.equal(minimum, start);
    const pane = await page.locator(".react-flow").boundingBox();
    const card = await page.locator(".em-node-screen").filter({ hasText: "Subscription Status" }).boundingBox();
    assert.ok(card.x >= pane.x && card.x + card.width <= pane.x + pane.width);
    assert.ok(card.y >= pane.y && card.y + card.height <= pane.y + pane.height);
    const heading = page.getByRole("heading", { name, exact: true });
    const title = await heading.boundingBox();
    assert.ok(title.y >= pane.y + pane.height && title.y + title.height <= page.viewportSize().height);
    await page.getByRole("button", { name: "Node details", exact: true }).click();
    await search.fill(name);
    await search.press("Enter");
    await heading.waitFor();
    assert.equal(await camera(page), arrival);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await search.fill(name);
    await page.getByRole("button", { name: `${name} slice`, exact: true }).click();
    await page.getByRole("button", { name: "Focus selected node" }).click();
    assert.equal(await camera(page), arrival);
  } finally { await page.close(); }
});
