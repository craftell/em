#!/usr/bin/env node
// Intent: the user asked to see businesses in time order with branches on one large map, and to zoom in and out of it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { BUSINESS_MAP, writeBusinessExample } from "./fixtures/businessExample.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cliPath = join(repo, "packages/cli/dist/index.js");

async function serve(args) {
  const child = spawn(process.execPath, [cliPath, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const url = await new Promise((found, failed) => {
    const read = (chunk) => {
      output += chunk;
      const match = output.match(/Local:\s+(\S+)/);
      if (match) found(match[1]);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("exit", () => failed(new Error(output)));
  });
  return { url, stop: () => child.kill() };
}

test("a user reads the business map, zooms into a business and a story, and comes back", { timeout: 180_000 }, async () => {
  const evidence = resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/business-map"));
  const work = await mkdtemp(join(tmpdir(), "emviz-business-map-"));
  const project = join(work, "with-map");
  const plain = join(work, "without-map");
  const servers = [];
  let browser;
  try {
    await mkdir(evidence, { recursive: true });
    await writeBusinessExample(project);
    await writeBusinessExample(plain, { map: null });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    const open = async (args) => {
      const server = await serve(args);
      servers.push(server);
      await page.goto(server.url);
      await canvas().locator(".react-flow__node").first().waitFor();
      return server;
    };
    const canvas = () => page.locator("main.canvas:not([inert])");
    const map = () => page.getByRole("main", { name: "Business map" });
    const picker = () => page.getByLabel("Timeline", { exact: true });
    const card = (name) => map().getByRole("region", { name, exact: true });
    const findings = async (url) => (await (await page.request.get(new URL("/api/validation", url).href)).json()).findings
      .map((finding) => `${finding.severity} ${finding.check} ${finding.message}`).sort();
    const settle = () => page.waitForTimeout(600);
    const shot = (name) => page.screenshot({ path: join(evidence, name + ".png") });
    const box = async (locator) => {
      const found = await locator.boundingBox();
      assert.ok(found, "must be rendered");
      return found;
    };
    const onScreen = async (name) => {
      const area = await box(canvas());
      const node = await box(canvas().locator(".react-flow__node .group-title").filter({ hasText: name }).first());
      return node.x >= area.x - 1 && node.y >= area.y - 1 && node.x < area.x + area.width && node.y < area.y + area.height;
    };

    // A project without the file has no picker, no button and the same findings.
    const without = await open(["serve", plain]);
    const plainFindings = await findings(without.url);
    assert.equal(await picker().count(), 0);
    assert.equal(await page.getByRole("button", { name: "Business map", exact: true }).count(), 0);

    const server = await open(["serve", project]);
    assert.deepEqual(await findings(server.url), plainFindings, "the map file adds no finding");
    await shot("after-all-stories");
    await picker().selectOption("business-map");
    await card("Customer onboarding").waitFor();
    await settle();
    await shot("after-map");

    const onboarding = await box(card("Customer onboarding"));
    const checkout = await box(card("Subscription checkout"));
    const recovery = await box(card("Payment recovery"));
    const cancellation = await box(card("Subscription cancellation"));
    assert.ok(onboarding.x + onboarding.width < checkout.x, "checkout follows onboarding");
    assert.ok(checkout.x + checkout.width < recovery.x && checkout.x + checkout.width < cancellation.x, "both branches follow checkout");
    assert.ok(recovery.y + recovery.height <= cancellation.y || cancellation.y + cancellation.height <= recovery.y, "branches do not overlap");
    assert.equal(await map().locator(".react-flow__edge").count(), 3);
    assert.deepEqual((await map().locator(".business-condition").allTextContents()).sort(), ["Payment fails", "The customer cancels"]);
    assert.match(await card("Subscription checkout").innerText(), /3 stories · 3 slices/);
    assert.match(await map().locator(".business-note").innerText(), /1 story outside feature files is not on the map/);

    // Every card is in view on a narrow window.
    const inside = async (locator) => {
      const area = await box(canvas());
      for (const item of await locator.all()) {
        const found = await box(item);
        if (found.x < area.x - 1 || found.x + found.width > area.x + area.width + 1 || found.y < area.y - 1 || found.y + found.height > area.y + area.height + 1) return false;
      }
      return true;
    };
    await page.setViewportSize({ width: 360, height: 720 });
    await map().getByRole("button", { name: "Fit View" }).click();
    await settle();
    assert.ok(await inside(map().locator(".business-card")), "the whole map fits a narrow window");
    await shot("after-narrow");
    await page.setViewportSize({ width: 1280, height: 720 });
    await map().getByRole("button", { name: "Fit View" }).click();
    await settle();

    // A Slice of a story that the map opened, and back to the map.
    const openSlice = async (name, firstCard) => {
      // Enter on a search result travels to the Slice, which history remembers.
      await canvas().click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("/");
      await page.keyboard.insertText(name);
      await page.keyboard.press("Enter");
      await settle();
      // A tall Slice is framed on its first card, so its heading may sit above the pane and Details keeps the name.
      await page.locator("#inspector-details").getByRole("heading", { name, exact: true }).waitFor();
      await shot("after-slice");
      const node = canvas().locator(".react-flow__node-eventModelNode").filter({ hasText: firstCard });
      assert.ok(await node.count() > 0 && await inside(node.first()), `${name} opens on ${firstCard}`);
    };

    // Into one story, back out by the button, into a business, back out by history.
    await card("Payment recovery").getByRole("button", { name: "Retry failed payment" }).click();
    await settle();
    assert.equal(await map().count(), 0);
    assert.equal(await picker().inputValue(), "");
    assert.ok(await onScreen("Retry failed payment"));
    await shot("after-story");
    await page.getByRole("button", { name: "Business map", exact: true }).click();
    await card("Subscription checkout").getByRole("button", { name: "Subscription checkout", exact: true }).click();
    await settle();
    for (const story of ["Start subscription", "Collect payment", "View subscription status"]) assert.ok(await onScreen(story), story + " is on screen");
    // Whole stories, down to their last row, and not only their titles.
    const cutOff = await page.evaluate(() => {
      const pane = document.querySelector("main.canvas:not([inert]) .react-flow").getBoundingClientRect();
      const rects = [...document.querySelectorAll("main.canvas:not([inert]) .react-flow__node")].map((node) => [node.getAttribute("data-id"), node.getBoundingClientRect()]);
      const titles = [...document.querySelectorAll("main.canvas:not([inert]) .group-title")]
        .filter((title) => ["Start subscription", "Collect payment", "View subscription status"].some((name) => title.textContent.includes(name)));
      const owners = titles.map((title) => title.closest(".react-flow__node").getBoundingClientRect());
      const left = Math.min(...owners.map((rect) => rect.left)), right = Math.max(...owners.map((rect) => rect.right));
      return rects.filter(([, rect]) => (rect.left + rect.right) / 2 > left && (rect.left + rect.right) / 2 < right && rect.bottom > pane.bottom + 1).map(([id]) => id);
    });
    assert.deepEqual(cutOff, [], "the business's stories are whole");
    await shot("after-business");
    await openSlice("Collect Payment", "Payment Collection Processor");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await settle();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await card("Subscription checkout").waitFor();
    assert.equal(await picker().inputValue(), "business-map");

    // The saved HTML keeps the map and its navigation without a server.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Export", exact: true }).click();
    const exported = join(evidence, "business-map.emviz.html");
    await (await download).saveAs(exported);
    server.stop();
    const requests = [];
    page.on("request", (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await page.goto(pathToFileURL(exported).href);
    await card("Payment recovery").waitFor();
    await card("Payment recovery").getByRole("button", { name: "Retry failed payment" }).click();
    await settle();
    assert.ok(await onScreen("Retry failed payment"));
    await openSlice("Retry Payment", "Retry");
    await picker().selectOption("business-map");
    await settle();
    await shot("after-export");
    assert.deepEqual(requests, []);

    // A diff does not draw the map, and says so.
    const changed = join(work, "changed");
    await cp(project, changed, { recursive: true });
    await writeFile(join(changed, "event-model/business-map.yaml"), BUSINESS_MAP.replace("condition: Payment fails", "condition: The card is declined"));
    await open(["diff", project, changed]);
    await page.getByRole("status").filter({ hasText: "The Business map is not drawn in a diff" }).waitFor();
    assert.equal(await map().count(), 0);
    assert.equal(await picker().isDisabled(), true);
    assert.match(await page.locator(".diff-panel").innerText(), /Payment recovery[\s\S]*The card is declined/);
    await shot("after-diff");

    // Two branches that join, with a condition too long for its line: both say what they follow, and the whole text opens by keyboard.
    const long = "The customer asks to cancel while the last payment is still being retried";
    await writeFile(join(changed, "event-model/business-map.yaml"), BUSINESS_MAP);
    await open(["serve", changed]);
    await picker().selectOption("business-map");
    await card("Subscription cancellation").waitFor();
    const names = map().locator(".business-full-names");
    assert.equal(await names.count(), 0);
    // The open map reloads the edit, and measures the new cards.
    await writeFile(join(changed, "event-model/business-map.yaml"), BUSINESS_MAP.replace("        condition: The customer cancels\n",
      `        condition: ${long}\n      - feature: payment-recovery\n        condition: Retries run out\n`));
    await map().locator(".business-condition", { hasText: long }).waitFor();
    assert.deepEqual((await map().locator(".business-condition").allTextContents()).sort(),
      ["Payment fails", "Retries run out (after Payment recovery)", `${long} (after Subscription checkout)`].sort());
    await names.locator("summary").focus();
    await page.keyboard.press("Enter");
    assert.ok((await names.innerText()).includes(`${long} (after Subscription checkout)`));
    await settle();
    await shot("after-join");

    // A broken map is named and not drawn; the rest still opens.
    await writeFile(join(changed, "event-model/business-map.yaml"), BUSINESS_MAP.replace("  - feature: customer-onboarding\n", "  - feature: customer-onboarding\n    after: [payment-recovery]\n"));
    const broken = await open(["serve", changed]);
    assert.ok((await findings(broken.url)).some((finding) => /Business map contains a cycle: .*customer-onboarding/.test(finding)));
    assert.equal(await picker().count(), 0);
    await shot("after-broken-map");
    await writeFile(join(changed, "event-model/business-map.yaml"), "kind: business-map\nfeatures: [unclosed\n");
    const unreadable = await open(["serve", changed]);
    assert.ok((await findings(unreadable.url)).some((finding) => finding.includes("Invalid business map YAML at line 3")));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    for (const server of servers) server.stop();
    await rm(work, { recursive: true, force: true });
  }
});
