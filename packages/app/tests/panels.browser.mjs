// Intent (user's request): from 320 to 1280 px wide, at 600 and 844 px high, no two parts of the Viewer overlap unless
// Validation is opened over one on purpose, in Current, Session diff, saved HTML, with Validation open and with a failed reload.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { shownText } from "./pointer.mjs";

const repo = resolve(import.meta.dirname, "../../..");
// The default widths sit on both sides of every width panels.css changes at. EMVIZ_EVERY_WIDTH runs all 961 instead,
// which takes too long for every change.
const widths = process.env.EMVIZ_EVERY_WIDTH ? Array.from({ length: 961 }, (_, index) => 320 + index)
  : [320, 360, 390, 450, 600, 650, 651, 661, 662, 700, 701, 768, 850, 851, 991, 992, 1024, 1280];
const sizes = widths.flatMap((width) => [600, 844].map((height) => ({ width, height })));

// Every part on screen, the pairs that overlap, and what is lost off the window.
function measure() {
  const selectors = {
    toolbar: ".toolbar", notices: ".canvas-notice", validation: ".validation-drawer", diff: ".diff-panel",
    inspector: ".panel-right", button: ".validation-fab, .validation-fab strong", guide: ".canvas-navigation-help"
  };
  const parts = Object.entries(selectors).map(([name, selector]) => {
    const elements = [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility({ visibilityProperty: true }));
    return { name, elements, boxes: elements.map((element) => element.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0) };
  }).filter((part) => part.boxes.length > 0);
  const overlaps = [];
  for (const [index, a] of parts.entries()) for (const b of parts.slice(index + 1)) {
    if (a.elements[0].contains(b.elements[0]) || b.elements[0].contains(a.elements[0])) continue;
    for (const one of a.boxes) for (const other of b.boxes) {
      const left = Math.max(one.left, other.left), right = Math.min(one.right, other.right);
      const top = Math.max(one.top, other.top), bottom = Math.min(one.bottom, other.bottom);
      if (right - left < 0.5 || bottom - top < 0.5) continue;
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      overlaps.push({ pair: [a.name, b.name], onTop: parts.find((part) => part.elements.some((element) => element.contains(hit)))?.name });
    }
  }
  // Under 40px a panel shows no line of its content, so it would pass the overlap check by being gone.
  const lost = parts.flatMap((part) => part.boxes.filter((box) => box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5
    || (["validation", "diff", "inspector"].includes(part.name) && box.height < 40)).map((box) => `${part.name} ${JSON.stringify(box)}`));
  return { names: parts.map((part) => part.name), overlaps, lost };
}

// Validation is opened over these on purpose: the Diff list where they cannot sit side by side, Details and Agent on a
// narrow Current, and the "!" button that opened it.
function meantToCover(under, width, diff) {
  if (under === "button" || under === "guide") return true;
  if (under === "diff") return width <= 991;
  return under === "inspector" && !diff && width <= 650;
}

test("Viewer parts do not overlap", async (t) => {
  const project = await mkdtemp(join(tmpdir(), "emviz-panels-"));
  let cli;
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      if (cli && cli.exitCode === null && cli.signalCode === null) {
        const exit = once(cli, "exit");
        cli.kill("SIGTERM");
        await exit;
      }
      await rm(project, { recursive: true, force: true });
    }
  });
  await mkdir(join(project, ".event-modeling"));
  await cp(join(repo, ".event-modeling/config.yaml"), join(project, ".event-modeling/config.yaml"));
  await cp(join(repo, "event-model"), join(project, "event-model"), { recursive: true });
  cli = fork(join(repo, "packages/cli/dist/index.js"), ["serve", project], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const [{ url }] = await Promise.race([
    once(cli, "message", { signal: AbortSignal.timeout(5000) }),
    once(cli, "exit").then(([code]) => assert.fail(`emviz serve exited before loading the model (${code})`))
  ]);
  browser = await chromium.launch();

  const slice = join(project, "event-model/features/subscription-checkout/start-subscription/start-subscription.slice.yaml");
  const valid = await readFile(slice, "utf8");
  const edited = valid.replace("      amountCents: int\n", "      amountCents: int\n      couponCode: string\n");
  assert.notEqual(edited, valid, "the sample slice must still have an amountCents field to edit after");

  async function open(sub, address) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    sub.after(() => page.close());
    await page.goto(address);
    await page.locator(".react-flow__node").first().waitFor({ timeout: 10000 });
    return page;
  }

  async function selectCommand(page) {
    await page.getByRole("textbox", { name: "Search event model" }).fill("StartSubscription");
    await page.getByRole("button", { name: "StartSubscription command", exact: true }).click();
    await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: "StartSubscription", exact: true }).waitFor({ timeout: 5000 });
  }

  // `expected` names the parts the state is about, so a part that stops rendering cannot pass as not overlapping.
  async function sweep(page, state, expected, diff = false) {
    const found = [];
    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const { names, overlaps, lost } = await page.evaluate(measure);
      const at = `${state} ${size.width}x${size.height}`;
      for (const name of expected) if (!names.includes(name)) found.push(`${at}: ${name} is not shown`);
      for (const box of lost) found.push(`${at}: off the window or too short: ${box}`);
      for (const { pair, onTop } of overlaps) {
        const under = pair[0] === "validation" ? pair[1] : pair[1] === "validation" ? pair[0] : undefined;
        if (under && onTop === "validation" && meantToCover(under, size.width, diff)) continue;
        found.push(`${at}: ${pair.join(" over ")}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.deepEqual([...new Set(found)], []);
  }

  async function withValidation(page, run) {
    await page.getByTitle("Open validation").click();
    await page.locator("#validation-panel .finding").first().waitFor({ timeout: 5000 });
    await run();
    await page.getByRole("button", { name: "Close validation" }).click();
  }

  async function failReload(page) {
    await writeFile(slice, `${await readFile(slice, "utf8")}\n  broken: [`);
    await page.getByRole("alert", { name: "Model reload failed" }).waitFor({ timeout: 9000 });
  }

  async function restore(page, content) {
    await writeFile(slice, content);
    await page.getByRole("alert", { name: "Model reload failed" }).waitFor({ state: "detached", timeout: 9000 });
  }

  async function saveHtml(page, name) {
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export", exact: true }).click();
    const file = join(project, name);
    await (await download).saveAs(file);
    return pathToFileURL(file).href;
  }

  async function sweepSaved(sub, address, state, diff) {
    const page = await open(sub, address);
    await selectCommand(page);
    const shown = diff ? ["diff", "inspector"] : ["inspector"];
    await sweep(page, state, shown, diff);
    await withValidation(page, () => sweep(page, `${state}, Validation`, ["validation"], diff));
  }

  await t.test("Current", async (sub) => {
    const page = await open(sub, url);
    await sweep(page, "Current, nothing selected", ["toolbar", "inspector", "button"]);
    await selectCommand(page);
    await sweep(page, "Current", ["toolbar", "inspector", "button"]);
    await withValidation(page, () => sweep(page, "Current, Validation", ["validation"]));
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await sweep(page, "Current, Agent", ["inspector"]);
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Node details", exact: true }).click();
    await sweep(page, "Current, Details folded", ["inspector"]);
  });

  // Intent (user's request): at 320 and 360 px wide and 600 px high, a reader who scrolls Details and Source in Current to the
  // end can read the last line, which the pinned Details and Agent tabs covered.
  for (const width of [320, 360]) {
    await t.test(`${width}x600 Current shows the last line of Source at the end of Details`, async (sub) => {
      const page = await open(sub, url);
      await selectCommand(page);
      await page.setViewportSize({ width, height: 600 });
      const details = page.getByRole("complementary", { name: "Node details" });
      const source = details.locator("pre").last();
      const box = await details.boundingBox();
      // Source is under this point once Details is at its end, so the second turn of the wheel scrolls Source.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 34);
      for (const scrolled of [details, source]) {
        await page.mouse.wheel(0, 20000);
        await page.waitForFunction((element) => element.scrollTop > 0 && element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
          await scrolled.elementHandle(), { timeout: 5000 });
      }
      assert.match(await shownText(source), /type: error\s*$/);
    });
  }

  await t.test("saved Current", async (sub) => {
    const source = await open(sub, url);
    await sweepSaved(sub, await saveHtml(source, "current.html"), "saved Current", false);
  });

  await t.test("Current after a failed reload", async (sub) => {
    const page = await open(sub, url);
    await selectCommand(page);
    await failReload(page);
    sub.after(() => writeFile(slice, valid));
    await sweep(page, "failed reload", ["notices", "inspector", "button"]);
    await withValidation(page, () => sweep(page, "failed reload, Validation", ["notices", "validation"]));
    await restore(page, valid);
  });

  await t.test("Session diff, live and saved", async (sub) => {
    const page = await open(sub, url);
    // The Viewer drops the update notice after 6 seconds, sooner than a sweep of many widths ends.
    await page.evaluate(() => {
      const timeout = window.setTimeout.bind(window);
      window.setTimeout = (handler, delay, ...rest) => delay === 6000 ? 0 : timeout(handler, delay, ...rest);
    });
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await page.getByRole("group", { name: "Model view" }).getByRole("button", { name: "Session diff", exact: true }).click();
    await page.locator(".diff-panel").waitFor({ timeout: 5000 });
    await writeFile(slice, edited);
    sub.after(() => writeFile(slice, valid));
    await page.locator(".diff-list-item").filter({ hasText: "StartSubscription" }).waitFor({ timeout: 5000 });
    await sweep(page, "Session diff, updated from disk", ["notices", "diff", "inspector", "button"], true);
    await page.getByRole("button", { name: "Dismiss update notice" }).click();
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    await selectCommand(page);
    await sweep(page, "Session diff", ["diff", "inspector", "button"], true);
    await withValidation(page, () => sweep(page, "Session diff, Validation", ["validation"], true));
    await sweepSaved(sub, await saveHtml(page, "diff.html"), "saved Session diff", true);
    await failReload(page);
    await sweep(page, "Session diff, failed reload", ["notices", "diff", "inspector", "button"], true);
    await withValidation(page, () => sweep(page, "Session diff, failed reload, Validation", ["notices", "validation"], true));
    await restore(page, edited);
  });
});
