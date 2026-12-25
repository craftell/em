import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { clickWhereShown } from "./pointer.mjs";

const repo = resolve(import.meta.dirname, "../../..");

function overlap(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(width, 0) * Math.max(height, 0);
}

// Scrolls the panel to its end and returns the text the button and its count still cover there.
async function textUnderButton(page, panel) {
  const button = await page.getByTitle("Open validation").elementHandle();
  return panel.evaluate((element, control) => {
    for (const part of [element, ...element.querySelectorAll("*")]) part.scrollTop = part.scrollHeight;
    const shown = element.getBoundingClientRect();
    const covers = [control, ...control.children].map((part) => part.getBoundingClientRect());
    const covered = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      // A line scrolled partly out of the panel shows only down to the panel's edge.
      const lines = [...range.getClientRects()].map(({ left, right, top, bottom }) => ({ left, right, top: Math.max(top, shown.top), bottom: Math.min(bottom, shown.bottom) }));
      if (lines.some((line) => line.bottom > line.top && covers.some((cover) => line.right > cover.left && line.left < cover.right && line.bottom > cover.top && line.top < cover.bottom))) covered.push(texts.currentNode.data.trim().slice(-60));
    }
    return covered.filter(Boolean);
  }, button);
}

test("Canvas validation controls", async (t) => {
  const project = await mkdtemp(join(tmpdir(), "emviz-validation-"));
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
  cli = fork(join(repo, "packages/cli/dist/index.js"), ["serve", project], {
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const [{ url }] = await Promise.race([
    once(cli, "message", { signal: AbortSignal.timeout(5000) }),
    once(cli, "exit").then(([code]) => assert.fail(`emviz serve exited before loading the model (${code})`))
  ]);
  browser = await chromium.launch();
  t.diagnostic(`Chromium ${browser.version()}`);

  for (const width of [1440, 1024]) {
    await t.test(`${width}px Canvas keeps the navigation guide readable`, async (sub) => {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: "light" });
      sub.after(() => page.close());
      await page.goto(url);
      const button = page.getByTitle("Open validation");
      const badge = button.getByLabel(/\d+ validation findings/);
      const guide = page.getByText(/^Space \+ drag to pan/);
      await badge.waitFor({ timeout: 5000 });
      const guideBounds = await guide.boundingBox();
      const buttonBounds = await button.boundingBox();
      const badgeBounds = await badge.boundingBox();
      assert.ok(guideBounds && buttonBounds && badgeBounds, "the guide, button, and count must be visible");
      assert.equal(overlap(guideBounds, buttonBounds), 0, "button covers the navigation guide (px²)");
      assert.equal(overlap(guideBounds, badgeBounds), 0, "count covers the navigation guide (px²)");

      await button.click({ timeout: 5000 });
      const warning = page.getByText(/events per command slice/);
      await warning.waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "Close validation" }).click({ timeout: 5000 });
      await warning.waitFor({ state: "hidden", timeout: 5000 });
      assert.equal(await guide.isVisible(), true);
    });
  }

  for (const width of [680, 390]) {
    await t.test(`${width}px Canvas can close Validation without closing Details`, async (sub) => {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: "light" });
      sub.after(() => page.close());
      await page.goto(url);
      const details = page.getByRole("complementary", { name: "Node details" });
      const detailsTab = details.getByRole("tab", { name: "Details", selected: true });
      await detailsTab.waitFor({ timeout: 5000 });

      await page.getByTitle("Open validation").click({ timeout: 5000 });
      const warning = page.getByText(/events per command slice/);
      await warning.waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "Close validation" }).click({ timeout: 5000 });
      await warning.waitFor({ state: "hidden", timeout: 5000 });
      assert.equal(await detailsTab.isVisible(), true, "Details is still the selected inspector tab");
    });
  }

  await t.test("Saved Current keeps the end of Details clear of the Validation button on a narrow window", async (sub) => {
    const page = await browser.newPage();
    sub.after(() => page.close());
    await page.goto(url);
    await page.getByRole("button", { name: "Open menu", exact: true }).click({ timeout: 5000 });
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export", exact: true }).click({ timeout: 5000 });
    const savedCurrent = join(project, "current.html");
    await (await download).saveAs(savedCurrent);
    await page.context().setOffline(true);

    const coveredAtEnd = {};
    for (const { width, height } of [{ width: 320, height: 390 }, ...[320, 390, 450].map((width) => ({ width, height: 844 }))]) {
      await page.setViewportSize({ width, height });
      await page.goto(pathToFileURL(savedCurrent).href);
      await page.getByRole("textbox", { name: "Search event model" }).fill("StartSubscription", { timeout: 5000 });
      const command = page.getByRole("button", { name: "StartSubscription command", exact: true });
      await command.waitFor({ timeout: 5000 });
      await clickWhereShown(page, command);
      const details = page.getByRole("complementary", { name: "Node details" });
      await details.getByRole("heading", { name: "StartSubscription", exact: true }).waitFor({ timeout: 5000 });
      const covered = await textUnderButton(page, details);
      const size = `${width}x${height}`;
      if (covered.length > 0) coveredAtEnd[size] = covered;

      const yamlEndInView = await details.locator("pre").last().evaluate((source) => {
        const range = document.createRange();
        const yaml = source.firstChild;
        const end = yaml.textContent.trimEnd().length;
        range.setStart(yaml, yaml.textContent.lastIndexOf("\n", end - 1) + 1);
        range.setEnd(yaml, end);
        const line = range.getBoundingClientRect();
        const panel = source.closest("aside");
        return line.height > 0 && line.bottom <= panel.getBoundingClientRect().bottom
          && line.top >= Math.max(source.getBoundingClientRect().top, panel.querySelector('[role="tablist"]').getBoundingClientRect().bottom);
      });
      assert.ok(yamlEndInView, `${size}: the last line of Source YAML is within Details and clear of the tabs`);

      await clickWhereShown(page, page.getByTitle("Open validation"));
      const close = page.getByRole("button", { name: "Close validation" });
      await close.waitFor({ timeout: 5000 });
      await clickWhereShown(page, close);
      await close.waitFor({ state: "detached", timeout: 5000 });
      assert.equal(await details.getByRole("tab", { name: "Details", selected: true }).isVisible(), true);
    }
    assert.deepEqual(coveredAtEnd, {}, "the Validation button and badge must not cover Details text at the end of scrolling");
  });

  const slice = join(project, "event-model/features/subscription-checkout/start-subscription/start-subscription.slice.yaml");
  const valid = await readFile(slice, "utf8");
  const edited = valid.replace("      amountCents: int\n", "      amountCents: int\n      couponCode: string\n");
  const broken = edited + "\n  broken: [";
  assert.notEqual(edited, valid, "the sample slice must still have an amountCents field to edit after");

  // The next case starts from the valid file. Without the wait it can edit the file before the server has read this one, and then no update shows.
  const restore = async (page) => {
    await writeFile(slice, valid);
    await page.getByRole("alert", { name: "Model reload failed" }).waitFor({ state: "detached", timeout: 5000 });
    await page.close();
  };

  // Intent: a reload failure stays until the YAML is fixed, and a reader must be able to close Validation meanwhile.
  for (const viewport of [{ width: 1440, height: 844 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await t.test(`${viewport.width}x${viewport.height} Canvas can close Validation while a reload failure shows`, async (sub) => {
      const page = await browser.newPage({ viewport, colorScheme: "light" });
      sub.after(() => restore(page));
      await page.goto(url);
      await page.getByTitle("Open validation").getByLabel(/\d+ validation findings/).waitFor({ timeout: 5000 });
      await writeFile(slice, broken);
      const alert = page.getByRole("alert", { name: "Model reload failed" });
      await alert.waitFor({ timeout: 5000 });

      await clickWhereShown(page, page.getByTitle("Open validation"));
      const close = page.getByRole("button", { name: "Close validation" });
      await close.waitFor({ timeout: 5000 });
      await clickWhereShown(page, close);
      await close.waitFor({ state: "detached", timeout: 5000 });
      assert.equal(await alert.isVisible(), true, "closing Validation leaves the failure showing");
    });
  }

  // Intent: a reload failure leaves Validation less height, which puts the findings where the round "!" button is. It must not cover them.
  await t.test("390x844 Canvas keeps the findings on top of the validation button while a reload failure shows", async (sub) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: "light" });
    sub.after(() => restore(page));
    await page.goto(url);
    const open = page.getByTitle("Open validation");
    await open.getByLabel(/\d+ validation findings/).waitFor({ timeout: 5000 });
    await writeFile(slice, broken);
    await page.getByRole("alert", { name: "Model reload failed" }).waitFor({ timeout: 5000 });
    await clickWhereShown(page, open);
    const findings = page.locator("#validation-panel .finding");
    await findings.first().waitFor({ timeout: 5000 });

    const { x, y, width, height } = await open.boundingBox();
    const onTop = await findings.evaluateAll((all, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return all.some((finding) => finding.contains(top));
    }, { x: x + width / 2, y: y + height / 2 });
    assert.ok(onTop, "the validation button covers a finding");
  });

  const openEditedDiff = async (page) => {
    await page.goto(url);
    await page.getByRole("tab", { name: "Agent", exact: true }).click({ timeout: 5000 });
    await page.getByRole("group", { name: "Model view" }).getByRole("button", { name: "Session diff", exact: true }).click({ timeout: 5000 });
    // The first load of a view shows no update notice, so an edit made before it would never be announced.
    await page.locator(".diff-panel").waitFor({ timeout: 5000 });
    await writeFile(slice, edited);
    const row = page.locator(".diff-list-item").filter({ hasText: "StartSubscription" });
    await row.waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: "Dismiss update notice" }).click({ timeout: 5000 });
    return row;
  };

  // Intent: on a narrow window a reader of a diff must be able to read a reload failure, without losing the Diff list.
  for (const width of [768, 390]) {
    await t.test(`${width}px Session diff shows a whole reload failure above a usable Diff list`, async (sub) => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: "light" });
      sub.after(() => restore(page));
      const row = await openEditedDiff(page);
      await writeFile(slice, broken);
      const alert = page.getByRole("alert", { name: "Model reload failed" });
      await alert.waitFor({ timeout: 5000 });

      const box = await alert.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 844, `the failure at ${JSON.stringify(box)} runs off screen`);
      const lines = await alert.getByText(/^Model reload failed/).evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
      assert.ok(lines <= 2, `the failure's heading is squeezed into ${lines} lines`);

      await page.locator(".diff-panel").evaluate((panel) => { panel.scrollTop = panel.scrollHeight; });
      await clickWhereShown(page, row);
      await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: "StartSubscription", exact: true }).waitFor({ timeout: 5000 });
    });
  }

  // Intent: a reader of a diff on a narrow window who scrolls a panel to its end must be able to read its last lines, which the round "!" button covered.
  // A reload failure makes the panels shorter, so the end of each is checked with and without one.
  for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 844 }, { width: 320, height: 844 }]) {
    await t.test(`${viewport.width}x${viewport.height} Session diff keeps the end of each panel clear of the validation button`, async (sub) => {
      const page = await browser.newPage({ viewport, colorScheme: "light" });
      sub.after(() => restore(page));
      await (await openEditedDiff(page)).click({ timeout: 5000 });
      const inspector = page.getByRole("complementary", { name: /^(Node details|Agent)$/ });
      const checkEnds = async (when) => {
        assert.deepEqual(await textUnderButton(page, page.locator(".diff-panel")), [], `the end of the Diff list, ${when}`);
        for (const tab of ["Details", "Agent"]) {
          await page.getByRole("tab", { name: tab, exact: true }).click({ timeout: 5000 });
          assert.deepEqual(await textUnderButton(page, inspector), [], `the end of ${tab}, ${when}`);
        }
      };
      await checkEnds("with no notice");
      await writeFile(slice, broken);
      await page.getByRole("alert", { name: "Model reload failed" }).waitFor({ timeout: 5000 });
      await checkEnds("while a reload failure shows");
    });
  }
});
