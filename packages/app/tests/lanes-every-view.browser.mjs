import assert from "node:assert/strict";
import { fork, execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { preview } from "vite";

// Intent (user's request: remove the layout without lanes and draw lanes on the diffs, saved HTML and imports): every
// way of opening a model shows the lanes of Current with Compact and Expanded, opening in Expanded; a diff opens at its first change.
const app = resolve(import.meta.dirname, "..");
const repo = resolve(app, "../..");
const cliPath = join(repo, "packages/cli/dist/index.js");
const evidence = process.env.EMVIZ_EVIDENCE_DIR;
const run = promisify(execFile);
let scratch;
let base;
let target;
let browser;
let imports;
let importUrl;
const children = [];

const slice = "event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml";

async function copyProject(name) {
  const project = join(scratch, name);
  await cp(join(repo, ".event-modeling/config.yaml"), join(project, ".event-modeling/config.yaml"));
  await cp(join(repo, "event-model"), join(project, "event-model"), { recursive: true });
  return project;
}

async function edit(project, file, change) {
  const path = join(project, file);
  const text = await readFile(path, "utf8");
  const next = change(text);
  assert.notEqual(next, text, `the edit must change ${file}`);
  await writeFile(path, next);
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "emviz-lanes-views-"));
  if (evidence) await mkdir(evidence, { recursive: true });
  base = await copyProject("base");
  target = await copyProject("target");
  // One changed, one added and one removed Event, all in the last Story so none is on screen at the start of the diagram.
  await edit(base, "event-model/events.yaml", (text) => `${text.trimEnd()}\n\n  PaymentReminderSent:\n    fields: |\n      customerId: uuid\n`);
  await edit(base, slice, (text) => text.replace("    produces:\n", "    produces:\n      - PaymentReminderSent\n"));
  await edit(target, "event-model/events.yaml", (text) => `${text.replace("  PaymentFailed:\n    fields: |\n", "  PaymentFailed:\n    fields: |\n      attempt: int\n").trimEnd()}\n\n  PaymentReceiptSent:\n    fields: |\n      customerId: uuid\n`);
  await edit(target, slice, (text) => text.replace("    produces:\n", "    produces:\n      - PaymentReceiptSent\n"));
  browser = await chromium.launch();
  imports = await preview({ root: app, preview: { host: "127.0.0.1", port: 0, open: false } });
  importUrl = `http://127.0.0.1:${imports.httpServer.address().port}`;
});

after(async () => {
  for (const child of children) child.kill();
  await browser?.close();
  if (imports) await new Promise((done) => imports.httpServer.close(done));
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

async function serve(args) {
  const child = fork(cliPath, args, { stdio: ["ignore", "pipe", "inherit", "ipc"] });
  children.push(child);
  // `emviz diff` sends no IPC message, so its address is read from what it prints.
  return new Promise((done, fail) => {
    child.stdout.on("data", (data) => {
      const found = /http:\/\/\S+/.exec(String(data));
      if (found) done(found[0]);
    });
    child.once("exit", (code) => fail(new Error(`emviz ${args[0]} exited ${code}`)));
  });
}

async function newPage(t, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light", acceptDownloads: true, ...options });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  return page;
}

// The opening fit runs on a timer after the model arrives, so the diagram is settled once its transform stops moving.
async function settled(page) {
  await page.locator(".react-flow__node").first().waitFor({ timeout: 10_000 });
  await page.evaluate(() => { window.lastTransform = undefined; });
  await page.waitForFunction(() => {
    const transform = document.querySelector(".react-flow__viewport").style.transform;
    const now = performance.now();
    if (window.lastTransform?.transform !== transform) window.lastTransform = { transform, at: now };
    return now - window.lastTransform.at > 800;
  }, undefined, { timeout: 15_000 });
  return page.locator(".react-flow__viewport").evaluate((element) => element.style.transform);
}

const shot = (page, name) => evidence ? page.screenshot({ path: join(evidence, `${name}.png`) }) : undefined;

async function assertLanes(page, where) {
  const buttons = page.getByRole("group", { name: "Lanes" }).getByRole("button");
  assert.deepEqual(await buttons.allTextContents(), ["Compact", "Expanded"], where);
  assert.equal(await page.getByRole("button", { name: "Expanded", exact: true }).getAttribute("aria-pressed"), "true", `${where} opens in Expanded`);
  // A name whose row has cards right up to the pane's left edge is not drawn, so the lanes are read from the names measured for them.
  const lanes = await page.locator(".lane-label-measure").allTextContents();
  for (const lane of ["Customer", "Commands / Queries", "Examples"]) assert.ok(lanes.includes(lane), `${where} has the ${lane} lane, saw ${lanes}`);
  const named = await page.locator(".lane-label").allTextContents();
  for (const lane of ["Customer", "Examples"]) assert.ok(named.includes(lane), `${where} names the ${lane} lane, saw ${named}`);
}

async function assertAtFirstChange(page, where) {
  const found = await page.evaluate(() => {
    const box = (element) => element.getBoundingClientRect();
    const changed = [...document.querySelectorAll(".react-flow__node")]
      .filter((node) => node.querySelector(".diff-node-added, .diff-node-changed, .diff-node-removed"))
      .map(box).sort((a, b) => a.left - b.left || a.top - b.top)[0];
    return { changed, pane: box(document.querySelector(".react-flow__pane")) };
  });
  // The lane names take the first 168px of the pane.
  assert.ok(found.changed.left >= found.pane.left + 168 && found.changed.right <= found.pane.right
    && found.changed.top >= found.pane.top && found.changed.bottom <= found.pane.bottom,
  `${where} shows its first change beside the lane names, saw ${JSON.stringify(found)}`);
}

async function saveHtml(page, name) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Open menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export", exact: true }).click();
  const path = join(scratch, name);
  await (await download).saveAs(path);
  return pathToFileURL(path).href;
}

// Intent: the same lanes on a saved copy and an import down to a 390px window, with Details below the diagram. A diff's
// list and Details lie over the diagram there, which drawing lanes did not set out to change.
async function assertNarrow(page, where) {
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  const found = await page.evaluate(() => {
    const box = (element) => element.getBoundingClientRect();
    const pane = box(document.querySelector(".react-flow__pane"));
    return {
      pane,
      details: box(document.querySelector("#inspector-details, #inspector-agent")),
      covered: [...document.querySelectorAll(".lane-label")].filter((label) => {
        const rect = box(label);
        if (rect.top < pane.top || rect.bottom > pane.bottom) return false;
        const hit = document.elementFromPoint(rect.right - 2, rect.top + rect.height / 2);
        return rect.left < 0 || rect.right > 390 || !(label === hit || label.contains(hit) || hit?.closest(".react-flow__pane"));
      }).map((label) => label.textContent)
    };
  });
  assert.ok(found.details.top >= found.pane.bottom, `${where} has Details below the diagram, saw ${JSON.stringify(found)}`);
  assert.deepEqual(found.covered, [], `${where} lane names at 390px`);
}

async function assertSaved(t, url, name, { diff }) {
  const page = await newPage(t);
  const requests = [];
  page.on("request", (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await page.goto(url);
  await settled(page);
  await assertLanes(page, name);
  if (diff) await assertAtFirstChange(page, name);
  await shot(page, name);
  if (!diff) {
    await assertNarrow(page, name);
    await shot(page, `${name}-390`);
  }
  assert.deepEqual(requests, [], `${name} opens without the network`);
}

test("saved Current keeps the lanes", async (t) => {
  const page = await newPage(t);
  await page.goto(await serve(["serve", target]));
  await settled(page);
  await assertSaved(t, await saveHtml(page, "current.html"), "saved-current", { diff: false });
});

test("Session diff and its saved HTML keep the lanes without moving the diagram", async (t) => {
  const project = await copyProject("session");
  const page = await newPage(t);
  await page.goto(await serve(["serve", project]));
  const current = await settled(page);
  await page.getByRole("tab", { name: "Agent", exact: true }).click();
  await page.getByRole("group", { name: "Model view" }).getByRole("button", { name: "Session diff", exact: true }).click();
  await page.locator(".diff-panel").waitFor({ timeout: 5000 });
  // The diff list takes the left of the window, and the camera gives back half of that width to keep the same nodes centered.
  const parts = (transform) => /translate\((\S+)px, (\S+)px\) scale\((\S+)\)/.exec(transform).slice(1).map(Number);
  const [x, ...heightAndZoom] = parts(current);
  const [diffX, ...diffHeightAndZoom] = parts(await settled(page));
  const listWidth = await page.locator(".canvas").evaluate((element) => element.offsetLeft);
  assert.deepEqual(diffHeightAndZoom, heightAndZoom, "Session diff does not move the diagram down or zoom it");
  assert.ok(Math.abs(x - listWidth / 2 - diffX) <= 1, `Session diff moves the diagram only for the list, saw ${x} then ${diffX} beside ${listWidth}px`);
  await assertLanes(page, "Session diff");
  await edit(project, "event-model/events.yaml", (text) => text.replace("  PaymentFailed:\n    fields: |\n", "  PaymentFailed:\n    fields: |\n      attempt: int\n"));
  await page.locator(".diff-list-item").filter({ hasText: "PaymentFailed" }).waitFor({ timeout: 10_000 });
  await assertLanes(page, "Session diff, updated from disk");
  await shot(page, "session-diff");
  await assertSaved(t, await saveHtml(page, "session-diff.html"), "saved-session-diff", { diff: true });

  await page.setViewportSize({ width: 320, height: 600 });
  await page.getByRole("button", { name: "Dismiss update notice" }).waitFor({ state: "detached", timeout: 10_000 });
  await edit(project, "event-model/events.yaml", (text) => text.replace("      attempt: int\n", "      attempt: int\n      gateway: string\n"));
  const notice = page.getByRole("button", { name: "Dismiss update notice" }).locator("..");
  await notice.waitFor({ timeout: 10_000 });
  await shot(page, "session-diff-320x600-notice");
  const [first, second] = [await notice.boundingBox(), await page.locator(".diff-panel").boundingBox()];
  assert.ok(first.y + first.height <= second.y || second.y + second.height <= first.y || first.x + first.width <= second.x || second.x + second.width <= first.x,
    `the update notice covers the diff list: ${JSON.stringify({ notice: first, panel: second })}`);
});

test("Turn diff keeps the lanes", async (t) => {
  const project = await copyProject("turn");
  const cli = async (...args) => JSON.parse((await run(process.execPath, [cliPath, ...args])).stdout);
  const session = await cli("open", project);
  const credentials = ["--url", session.url, "--token", session.token];
  t.after(async () => { await cli("close", ...credentials); });
  const page = await newPage(t);
  await page.goto(session.viewerUrl ?? session.url);
  await settled(page);
  await page.getByRole("textbox", { name: "Search event model" }).fill("PaymentFailed");
  await page.getByRole("button", { name: "PaymentFailed event", exact: true }).click();
  await page.getByRole("tab", { name: "Agent", exact: true }).click();
  const feedback = page.getByRole("form", { name: "Node feedback" });
  await feedback.getByLabel("Feedback message", { exact: true }).fill("Count the attempts.");
  await feedback.getByRole("button", { name: "Add to Queue", exact: true }).click();
  const poll = (async () => {
    for (;;) {
      const result = await cli("poll", ...credentials, "--agent", "lanes-test");
      if (result.status !== "timeout") return result;
    }
  })();
  poll.catch(() => {});
  await page.getByRole("button", { name: "Send to Agent", exact: true }).click({ timeout: 40_000 });
  const request = await poll;
  await edit(project, "event-model/events.yaml", (text) => text.replace("  PaymentFailed:\n    fields: |\n", "  PaymentFailed:\n    fields: |\n      attempt: int\n"));
  await cli("reply", request.request.id, "Added it.", ...credentials, "--agent", "lanes-test");
  await page.getByRole("group", { name: "Model view" }).getByRole("button", { name: "Turn diff", exact: true }).click({ timeout: 15_000 });
  await page.locator(".diff-list-item").filter({ hasText: "PaymentFailed" }).waitFor({ timeout: 10_000 });
  await settled(page);
  await shot(page, "turn-diff");
  await assertLanes(page, "Turn diff");
});

test("emviz diff and its saved HTML open at the first change", async (t) => {
  const url = await serve(["diff", base, target]);
  const page = await newPage(t);
  await page.goto(url);
  await settled(page);
  await shot(page, "emviz-diff");
  await assertLanes(page, "emviz diff");
  await assertAtFirstChange(page, "emviz diff");
  await assertSaved(t, await saveHtml(page, "diff.html"), "saved-diff", { diff: true });
});

// Intent: a collapsed Story in a diff marks the Event names it shows, and the count filters apply to them. The changes are in
// Customer Onboarding, whose Events all fit in the collapsed Story.
test("collapsed Stories in a diff mark added, removed and changed Events", async (t) => {
  const before = await copyProject("collapsed-base");
  const afterwards = await copyProject("collapsed-target");
  const welcome = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";
  const home = "event-model/features/customer-onboarding/view-customer-home/view-customer-home.slice.yaml";
  // The base has no WelcomeEmailFailed, so it is added, and one Event the target drops.
  await edit(before, "event-model/events.yaml", (text) => `${text.replace(/  WelcomeEmailFailed:\n[\s\S]*?\n\n/, "").trimEnd()}\n\n  WelcomeEmailQueued:\n    fields: |\n      customerId: uuid\n`);
  await edit(before, welcome, (text) => text.replaceAll("      - WelcomeEmailFailed\n", "").replace("    produces:\n", "    produces:\n      - WelcomeEmailQueued\n"));
  await edit(before, home, (text) => text.replace("      - WelcomeEmailFailed\n", ""));
  await edit(afterwards, "event-model/events.yaml", (text) => text.replace("  CustomerRegistered:\n    fields: |\n", "  CustomerRegistered:\n    fields: |\n      referrer: string\n"));
  const page = await newPage(t);
  await page.goto(await serve(["diff", before, afterwards]));
  await settled(page);
  await page.getByRole("button", { name: "Collapse all stories", exact: true }).click();
  await page.getByRole("button", { name: "Fit View", exact: true }).click();
  await settled(page);
  const marks = () => page.locator(".em-chip-event").evaluateAll((chips) => chips
    .filter((chip) => chip.checkVisibility())
    .map((chip) => `${chip.querySelector(".em-chip-label").textContent} ${/diff-node-(\w+)/.exec(chip.className)?.[1] ?? "unmarked"}`)
    .filter((mark) => /^(CustomerRegistered|WelcomeEmail)/.test(mark)).sort());
  await shot(page, "emviz-diff-collapsed");
  assert.deepEqual(await marks(), ["CustomerRegistered changed", "WelcomeEmailFailed added", "WelcomeEmailQueued removed", "WelcomeEmailSent unmarked"]);
  await page.locator(".diff-counts button.added").click();
  assert.deepEqual(await marks(), ["WelcomeEmailFailed added"]);
});

// Intent (reported gap): a changed Event past the names of a collapsed Story was only counted, so the Story read as unchanged.
// Subscription Checkout records six Events: three are named, and the count holds the added, the removed and the changed one.
test("the count in a collapsed Story says what a diff changed inside it, and still opens the Story", async (t) => {
  const page = await newPage(t);
  await page.goto(await serve(["diff", base, target]));
  await settled(page);
  await page.getByRole("button", { name: "Collapse all stories", exact: true }).click();
  await page.getByRole("button", { name: "Fit View", exact: true }).click();
  await settled(page);
  await shot(page, "emviz-diff-count");
  await page.locator(".em-chip-more.diff-node-changed").getByRole("button", { name: "+3 more events 1 added 1 removed 1 changed", exact: true }).waitFor({ timeout: 5000 });
  await page.locator(".em-chip-more").getByText("1 removed", { exact: true }).click();
  await page.getByRole("button", { name: "Collapse Subscription Checkout" }).waitFor({ timeout: 5000 });
});

// Intent (reported gap): a changed Command had no mark on its collapsed Story, and Compact marked no change there, so the Story read as unchanged.
test("a collapsed Story whose only change is a Command shows it in both layouts, and the diff opens there", async (t) => {
  const changed = await copyProject("command-target");
  await edit(changed, slice, (text) => text.replace("  - name: CollectPayment\n    fields: |\n", "  - name: CollectPayment\n    fields: |\n      idempotencyKey: uuid\n"));
  // Too narrow for the last Story to show at the start of the diagram.
  const page = await newPage(t, { viewport: { width: 1100, height: 900 } });
  await page.goto(await serve(["diff", await copyProject("command-base"), changed]));
  await settled(page);
  await page.getByRole("button", { name: "Collapse all stories", exact: true }).click();
  const headers = () => page.locator(".group-story").evaluateAll((stories) => stories.filter((story) => story.checkVisibility())
    .map((story) => [story.querySelector(".story-toggle").getAttribute("aria-label"), story.querySelector(".story-changes")?.textContent ?? "", getComputedStyle(story).outlineStyle]));
  for (const layout of ["Expanded", "Compact"]) {
    await page.getByRole("button", { name: layout, exact: true }).click();
    await page.reload();
    await settled(page);
    await shot(page, `emviz-diff-command-${layout === "Expanded" ? "expanded" : "compact"}`);
    assert.deepEqual(await headers(), [
      ["Expand Customer Onboarding", "", "none"],
      ["Expand Layout Stress Test", "", "none"],
      ["Expand Subscription Checkout", "Inside 1 changed", "solid"]
    ], layout);
    await assertAtFirstChange(page, `${layout} with every Story collapsed`);
  }
  await page.getByRole("button", { name: "Expand Subscription Checkout" }).click();
  await page.locator(".em-node-command.diff-node-changed").filter({ hasText: "CollectPayment" }).waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".story-changes").count(), 0);
});

test("a diff with no change opens at the start of the diagram", async (t) => {
  const page = await newPage(t);
  await page.goto(await serve(["serve", target]));
  const current = await settled(page);
  await page.goto(await serve(["diff", target, target]));
  assert.equal(await settled(page), current);
  await assertLanes(page, "diff without changes");
});

test("Import folder and Import files keep the lanes", async (t) => {
  const files = (await readdir(join(target, "event-model"), { recursive: true })).filter((file) => file.endsWith(".yaml")).map((file) => join(target, "event-model", file));
  for (const [control, chosen, name] of [["Import folder", target, "import-folder"], ["Import files", files, "import-files"]]) {
    await t.test(control, async (sub) => {
      const page = await newPage(sub);
      await page.goto(importUrl);
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText(control, { exact: true }).click()]);
      await chooser.setFiles(chosen);
      await settled(page);
      await assertLanes(page, control);
      await shot(page, name);
      await assertNarrow(page, control);
      await shot(page, `${name}-390`);
    });
  }
});
