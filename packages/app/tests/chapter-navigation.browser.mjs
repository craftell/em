import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loadEventModelProject, loadEventModelProjectFromFiles } from "@emviz/parser";
import { clickWhereShown, shownText } from "./pointer.mjs";

const root = resolve("../..");
const project = loadEventModelProject(root);
const readDir = (path) => readdirSync(resolve(root, path)).flatMap((name) => {
  const child = `${path}/${name}`;
  return statSync(resolve(root, child)).isDirectory() ? readDir(child) : [{ path: child, content: readFileSync(resolve(root, child), "utf8") }];
});
const repositoryFiles = () => [...readDir("event-model"), ...readDir(".event-modeling")];
const renamedModel = (from, to) => loadEventModelProjectFromFiles(repositoryFiles().map((file) => ({ ...file, content: file.content.replaceAll(from, to) })));

let server, browser, url;
before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

async function openCurrent(width, model = project) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route("**/api/*", (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/model" ? model : { findings: [], errors: 0, warnings: 0 } }));
  await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/diff", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  return page;
}

// Scrolls down only. Scrolling the control into view could also move the panel sideways, and then a cut-off name looks whole.
async function scrollDownTo(control) {
  await control.evaluate((shown) => {
    const panel = shown.closest("#inspector-details");
    const { top, height } = panel.getBoundingClientRect();
    const box = shown.getBoundingClientRect();
    panel.scrollTop += box.top + box.height / 2 - top - height / 2;
  });
}

async function settleCamera(page) {
  await page.evaluate(() => new Promise((resolve) => {
    let previous = "", stable = 0;
    const frame = () => {
      const current = document.querySelector(".react-flow__viewport").style.transform;
      stable = current === previous ? stable + 1 : 0;
      previous = current;
      if (stable >= 12) resolve(); else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
}

for (const width of [1440, 390]) test(`approved Chapter Canvas journey on the real repository model at ${width}px`, async () => {
  const page = await openCurrent(width);
  try {
    await page.locator(".story-navigation summary").click();
    await page.getByText("No order specified", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Story overview" }).click();
    await page.locator(".story-navigation summary").click();
    await page.getByRole("button", { name: "Subscription Checkout · 3 slices" }).click();
    const storyScale = Number((await page.locator(".react-flow__viewport").getAttribute("style")).match(/scale\(([^)]+)\)/)[1]);
    assert.ok(storyScale >= 0.7, "explicit Story navigation uses a readable zoom");
    if (width === 390) {
      const validation = await page.locator(".validation-fab").boundingBox();
      const details = await page.locator(".panel-right").boundingBox();
      assert.ok(validation.y + validation.height <= details.y, "validation button does not cover Details at narrow width");
    }
    if (process.env.EMVIZ_EVIDENCE_DIR) {
      await mkdir(process.env.EMVIZ_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, `story-${width}.png`) });
    }
    await page.getByLabel("Search event model").fill("CustomerAccountForSubscriptionCheckout");
    await page.locator(".search-results button").filter({ hasText: "CustomerAccountForSubscriptionCheckout" }).click();
    const viewport = page.locator(".react-flow__viewport");
    const before = await viewport.getAttribute("style");
    await page.locator(".connection-button").filter({ hasText: "CustomerRegistered" }).click();
    assert.equal(await viewport.getAttribute("style"), before, "connection selection does not move the camera");
    const selected = page.locator('.react-flow__node:has(.em-node.selected)').first();
    const selectedBefore = await selected.count() ? await selected.boundingBox() : null;
    await page.getByRole("button", { name: /Open producer · RegisterCustomer/ }).click();
    await page.getByRole("heading", { name: "CustomerRegistered", exact: true }).waitFor();
    assert.notEqual(await viewport.getAttribute("style"), before, "explicit producer navigation moves the camera");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const after = await viewport.getAttribute("style");
    const selectedAfter = await selected.count() ? await selected.boundingBox() : null;
    if (selectedBefore && selectedAfter) {
      assert.ok(Math.abs(selectedBefore.x - selectedAfter.x) < 1 && Math.abs(selectedBefore.y - selectedAfter.y) < 1, "Back restores the selected node's screen position");
    } else assert.equal(after, before, "Back restores the prior viewport when the anchor is not visible");
    if (process.env.EMVIZ_EVIDENCE_DIR) {
      await mkdir(process.env.EMVIZ_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, `chapter-${width}.png`) });
    }
  } finally { await page.close(); }
});

// Intent: the report that in Current the Stories list runs past the right edge of a 390, 768 or 1024px window.
for (const width of [390, 768, 1024]) test(`the whole Stories list is inside a ${width}px window`, async () => {
  const page = await openCurrent(width);
  try {
    await page.locator(".story-navigation summary").click();
    const list = await page.locator(".story-navigation-menu").boundingBox();
    assert.ok(list.x >= 0 && list.x + list.width <= width, `the list runs from ${list.x} to ${list.x + list.width}px`);
    assert.ok(list.y >= 0 && list.y + list.height <= 900, `the list runs from ${list.y} to ${list.y + list.height}px down`);
  } finally { await page.close(); }
});

// Intent: the report that a long node name without spaces runs out of Details and under the Focus selected node button.
for (const width of [1440, 390, 320]) test(`Details shows a whole long node name beside its button in a ${width}px window`, async () => {
  const page = await openCurrent(width);
  try {
    const name = "ExistingCustomerForRegistration";
    await page.getByLabel("Search event model").fill(name);
    await page.locator(".search-results button").filter({ hasText: name }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    const shown = await shownText(details.getByRole("heading", { name, exact: true }));
    assert.equal(shown, name, "the characters of the name that nothing covers or cuts off");
    await clickWhereShown(page, details.getByRole("button", { name: "Focus selected node", exact: true }));
  } finally { await page.close(); }
});

// Intent: the report that a long node name without spaces runs past the edge of Details in the Connections list.
test("Connections shows a whole long node name in a 320px window", async () => {
  const page = await openCurrent(320);
  try {
    const name = "PendingWelcomeEmailsForWelcomeEmailProcessor";
    await page.getByLabel("Search event model").fill("CustomerRegistered");
    await page.locator(".search-results").getByRole("button", { name: "CustomerRegistered event", exact: true }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    const connection = details.getByRole("button", { name, exact: true });
    await scrollDownTo(connection);
    assert.equal(await shownText(connection), name, "the characters of the name that nothing covers or cuts off");
    await clickWhereShown(page, connection);
    await details.getByRole("heading", { name, exact: true }).waitFor();
  } finally { await page.close(); }
});

// Intent: the report that a command name of more than 42 characters runs past the edge of Details under Event producers.
test("Event producers shows a whole long command name in a 320px window", async () => {
  const command = "RegisterCustomerWithVerifiedEmailAddressAndMarketingConsent";
  const page = await openCurrent(320, renamedModel("RegisterCustomer", command));
  try {
    await page.getByLabel("Search event model").fill("CustomerRegistered");
    await page.locator(".search-results").getByRole("button", { name: "CustomerRegistered event", exact: true }).click();
    const producer = page.getByRole("region", { name: "Event producers" }).getByRole("button");
    await scrollDownTo(producer);
    assert.equal(await shownText(producer), `Open producer · ${command} · Customer Onboarding`, "the characters of the button that nothing covers or cuts off");
    const canvas = page.locator(".react-flow__viewport");
    const before = await canvas.getAttribute("style");
    await clickWhereShown(page, producer);
    await page.waitForFunction(([viewport, style]) => viewport.getAttribute("style") !== style, [await canvas.elementHandle(), before]);
  } finally { await page.close(); }
});

// Intent: the report that a field name of more than 41 characters runs past the edge of Details under Fields.
test("Fields shows a whole long field name in a 320px window, also while it is selected", async () => {
  const name = "customerPreferredContactChannelForMarketingNotifications";
  const page = await openCurrent(320, renamedModel("marketingOptIn", name));
  try {
    await page.getByLabel("Search event model").fill("RegisterCustomer");
    await page.locator(".search-results").getByRole("button", { name: "RegisterCustomer command", exact: true }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    const field = details.getByRole("button", { name, exact: true });
    await scrollDownTo(field);
    assert.equal(await shownText(field), name, "the characters of the name that nothing covers or cuts off");
    await clickWhereShown(page, field);
    await details.getByRole("button", { name: "Clear field focus", exact: true }).waitFor();
    assert.equal(await shownText(field), name, "the characters of the selected, bold name that nothing covers or cuts off");
  } finally { await page.close(); }
});

test("approved Chapter Canvas returns to the branch Timeline after opening a boundary Event", async () => {
  const files = repositoryFiles().filter((file) => file.path !== "event-model/stories/customer-onboarding.yaml");
  files.push({ path: "event-model/features/customer-onboarding/customer-onboarding.feature.yaml", content: readFileSync(resolve(root, "docs/examples/customer-onboarding.feature.yaml"), "utf8") });
  const model = loadEventModelProjectFromFiles(files);
  const page = await openCurrent(1440, model);
  try {
    const overviewOption = await page.getByLabel("Timeline", { exact: true }).locator("option").filter({ hasText: "Onboarding overview" }).getAttribute("value");
    await page.getByLabel("Timeline", { exact: true }).selectOption(overviewOption);
    await settleCamera(page);
    await page.getByLabel("Search event model").fill("CustomerHomeForCustomer");
    await page.locator(".search-results button").filter({ hasText: "CustomerHomeForCustomer" }).click();
    await page.locator(".connection-button").filter({ hasText: "PaymentCollected" }).click();
    const selector = page.getByLabel("Timeline", { exact: true });
    const previousTimeline = await selector.inputValue();
    const before = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: /Open producer · CollectPayment/ }).click();
    assert.equal(await selector.inputValue(), "");
    await page.getByRole("heading", { name: "PaymentCollected", exact: true }).waitFor();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(await selector.inputValue(), previousTimeline);
    await page.getByRole("heading", { name: "PaymentCollected", exact: true }).waitFor();
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), before);
    await page.getByRole("button", { name: "Forward", exact: true }).click();
    assert.equal(await selector.inputValue(), "");
    if (process.env.EMVIZ_EVIDENCE_DIR) await page.screenshot({ path: resolve(process.env.EMVIZ_EVIDENCE_DIR, "chapter-timeline.png") });
  } finally { await page.close(); }
});

test("approved Chapter Canvas keeps the Actor filter when a producer is hidden", async () => {
  const page = await openCurrent(1440);
  try {
    await settleCamera(page);
    await page.locator(".actor-filter summary").click();
    await page.getByLabel("Customer", { exact: true }).check();
    await page.locator(".actor-filter summary").click();
    await page.getByLabel("Search event model").fill("CustomerAccountForSubscriptionCheckout");
    await page.locator(".search-results button").filter({ hasText: "CustomerAccountForSubscriptionCheckout" }).click();
    await page.locator(".connection-button").filter({ hasText: "CustomerRegistered" }).click();
    const before = await page.locator(".react-flow__viewport").getAttribute("style");
    await page.getByRole("button", { name: /Open producer · RegisterCustomer/ }).click();
    await page.getByText("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.").waitFor();
    assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), before);
    await page.getByRole("heading", { name: "CustomerRegistered", exact: true }).waitFor();
    await page.locator(".actor-filter summary").click();
    assert.equal(await page.getByLabel("Customer", { exact: true }).isChecked(), true);
  } finally { await page.close(); }
});
