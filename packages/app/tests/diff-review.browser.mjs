import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";
import { clickWhereShown, shownText } from "./pointer.mjs";
import { repositoryModel, withExternalIO } from "./repository-model.mjs";

// Intent: the Diff list names each changed node by name, kind and Slice, and choosing a row
// opens that node's Details, whose Changes section lists its own added and removed lines,
// including the names its YAML stopped or started listing.
let server;
let browser;
let url;
before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); });

// Mirrors the subscription sample: a command renamed in one Slice, and a GWT whose fields gained a line.
function project() {
  const slice = { title: "Start Subscription", path: "start.slice.yaml", storyName: "Billing", screen: { actors: [], reads: [], executes: [] }, commands: [], queries: [], gwt: [] };
  return {
    root: "",
    config: { paths: {} },
    events: [],
    stories: [{ name: "Billing", description: "", path: "Billing.yaml", slices: ["start.slice.yaml"] }],
    slices: [slice],
    nodes: [
      { id: "cmd_start", type: "command", label: "StartSubscription", sourceName: "StartSubscription", sliceTitle: "Start Subscription", sourcePath: "start.slice.yaml", storyName: "Billing", fields: "planId: string\namountCents: int\ncouponCode: string" },
      { id: "gwt_expired", type: "gwt", label: "Expired coupon", sliceTitle: "Start Subscription", sourcePath: "start.slice.yaml", storyName: "Billing", description: "The coupon has expired.", given: [{ type: "event", name: "SubscriptionStarted" }], when: [{ type: "command", name: "StartSubscription" }], then: [{ type: "event", name: "CouponRejected" }] },
      { id: "evt_requested", type: "event", label: "PaymentCollectionRequested", sourceName: "PaymentCollectionRequested" }
    ],
    edges: []
  };
}

function diffFixture(target) {
  const base = structuredClone(target);
  base.nodes.find((node) => node.id === "cmd_start").fields = "planId: string\namountCents: int";
  base.nodes.find((node) => node.id === "gwt_expired").then = [{ type: "event", name: "PaymentRejected" }];
  base.edges = [{ id: "produces", kind: "command-event", source: "cmd_start", target: "evt_requested", label: "PaymentCollectionRequested" }];
  return base;
}

async function openDiff(target, viewport = { width: 1440, height: 1000 }, base = diffFixture(target)) {
  const { diffEventModelProjects } = await server.ssrLoadModule("../graph/src/index.ts");
  const { project: merged, diff } = diffEventModelProjects(base, target, { base: "before", target: "after" });
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/*", (route) => route.fulfill({ json: route.request().url().endsWith("/model") ? merged : { findings: [], errors: 0, warnings: 0 } }));
  await page.route("**/api/session?**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/diff", (route) => route.fulfill({ json: diff }));
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(600);
  return { page, errors };
}

test("Diff list shows names, kinds and Slices, and a row opens its Details with the changed lines", async () => {
  const { page, errors } = await openDiff(project());
  try {
    const rows = page.locator(".diff-list-item");
    const texts = await rows.allTextContents();
    assert.ok(texts.some((text) => text.includes("StartSubscription") && text.includes("command · Start Subscription")), texts.join("\n"));
    assert.ok(texts.some((text) => text.includes("Expired coupon") && text.includes("gwt · Start Subscription")), texts.join("\n"));
    assert.ok(!texts.some((text) => text.includes("cmd_start") || text.includes("gwt_expired")), "internal ids must not show in the list");

    await rows.filter({ hasText: "StartSubscription" }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    await details.waitFor();
    const changes = details.getByRole("region", { name: "Changes" });
    await changes.waitFor();
    const added = await changes.locator(".node-change-added code").allTextContents();
    const removed = await changes.locator(".node-change-removed code").allTextContents();
    assert.deepEqual(added, ["couponCode: string"]);
    assert.deepEqual(removed, ["produces: PaymentCollectionRequested"]);

    await rows.filter({ hasText: "Expired coupon" }).click();
    await changes.waitFor();
    assert.deepEqual(await changes.locator(".node-change-removed code").allTextContents(), ["event · PaymentRejected"]);
    assert.deepEqual(await changes.locator(".node-change-added code").allTextContents(), ["event · CouponRejected"]);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

// Intent: a reported bug. A changed external input or output of a Processor was missing from a diff. Each version lists its own.
test("A Processor whose external output alone changed is in the Diff list, and Old version lists the old output", async () => {
  const sending = (signal) => repositoryModel((content) => withExternalIO(content, "Welcome Email Processor", [["in", "mail-provider", "DeliveryStatusReceived"], ["out", "mail-provider", signal]]));
  const { page, errors } = await openDiff(sending("SendTemplatedEmailRequest"), undefined, sending("SendWelcomeEmailRequest"));
  try {
    const rows = page.locator(".diff-list-item");
    assert.equal(await rows.count(), 1);
    await rows.filter({ hasText: "Welcome Email Processor" }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    const listed = details.getByRole("region", { name: "External input and output" }).getByRole("listitem");
    assert.deepEqual(await listed.allTextContents(), ["Input from mail-provider: DeliveryStatusReceived", "Output to mail-provider: SendTemplatedEmailRequest"]);
    await details.getByRole("button", { name: "Old version", exact: true }).click();
    assert.deepEqual(await listed.allTextContents(), ["Input from mail-provider: DeliveryStatusReceived", "Output to mail-provider: SendWelcomeEmailRequest"]);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

// Intent: the user's report that on a narrow window the Details panel hides the Diff list, so no row can be clicked.
test("On a 390px window every Diff row takes a normal click and leaves the node's Details heading uncovered", async () => {
  const { page, errors } = await openDiff(project(), { width: 390, height: 844 });
  try {
    for (const name of ["StartSubscription", "Expired coupon"]) {
      await page.locator(".diff-list-item").filter({ hasText: name }).click({ timeout: 5000 });
      await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name, exact: true }).click({ trial: true, timeout: 5000 });
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

// Intent: the user's report that in a diff the Canvas runs under the Diff panel, which hides nodes and the zoom buttons.
test("On a 1024px window the Canvas shows every node and Fit View clear of the Diff panel", async () => {
  const { page, errors } = await openDiff(project(), { width: 1024, height: 844 });
  try {
    const panel = await page.locator(".diff-panel").boundingBox();
    const nodes = await page.locator(".react-flow__node").all();
    assert.equal(nodes.length, 3);
    for (const node of nodes) {
      const box = await node.boundingBox();
      assert.ok(box.x >= panel.x + panel.width, `a node starts at ${box.x}, under the Diff panel that ends at ${panel.x + panel.width}`);
    }
    await clickWhereShown(page, page.getByRole("button", { name: "Fit View", exact: true }));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

// Intent: the user's report that in a diff Validation opens off screen at 390px and Details covers its Close button at 680px.
for (const width of [390, 680]) {
  test(`On a ${width}px window Validation opens in reach in a diff and closes with a normal click`, async () => {
    const { page, errors } = await openDiff(project(), { width, height: 844 });
    try {
      await clickWhereShown(page, page.getByTitle("Open validation"));
      const close = page.getByRole("button", { name: "Close validation" });
      await close.waitFor();
      await clickWhereShown(page, close);
      await close.waitFor({ state: "detached", timeout: 5000 });
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

// Intent: the reports that a renamed Slice, and a renamed Story without an ID, draw their old and new names on the same
// spot, so neither can be read.
for (const [kind, key, oldName, newName] of [
  ["Slice", "slice: Register Customer", "Register Customer", "Enroll Customer"],
  ["Slice", "slice: Register Customer", "Register a visitor as a customer with marketing preferences and a verified email address", "Enroll a new customer with marketing preferences and a verified contact address"],
  ["Slice", "slice: Register Customer", "RegisterVisitorAsCustomerWithMarketingPreferencesAndVerifiedEmailAddress", "EnrollNewCustomerWithMarketingPreferencesAndVerifiedContactAddress"],
  ["Story", "name: Customer Onboarding", "Customer Onboarding", "Customer Sign Up"],
  ["Story", "name: Customer Onboarding", "Register a visitor as a customer with marketing preferences and a verified email address", "Enroll a new customer with marketing preferences and a verified contact address"]
]) {
  test(`A ${kind} renamed to "${newName}" shows both names, and nothing in it covers anything else`, async () => {
    const named = (title) => repositoryModel((content) => content.replace(key, `${key.split(":")[0]}: ${title}`));
    const { page, errors } = await openDiff(named(newName), undefined, named(oldName));
    try {
      const titles = page.locator(`.group-${kind.toLowerCase()} .group-title`);
      const drawn = await titles.evaluateAll((items, names) => names.map((name) => items.flatMap((item) => {
        const start = item.textContent.indexOf(name);
        if (start < 0) return [];
        const range = document.createRange();
        const texts = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        let passed = 0;
        while (texts.nextNode()) {
          const { length } = texts.currentNode.data;
          if (start >= passed && start < passed + length) range.setStart(texts.currentNode, start - passed);
          if (start + name.length > passed && start + name.length <= passed + length) range.setEnd(texts.currentNode, start + name.length - passed);
          passed += length;
        }
        return [[...range.getClientRects()].map(({ left, right, top, bottom }) => ({ left, right, top, bottom }))];
      })), [oldName, newName]);
      assert.deepEqual(drawn.map((places) => places.length), [1, 1], "each name is drawn once");
      const covers = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      assert.ok(!drawn[0][0].some((a) => drawn[1][0].some((b) => covers(a, b))), "the old and new names are drawn on the same spot");

      const seen = (await Promise.all((await titles.all()).map(shownText))).join("\n");
      assert.ok(seen.includes(oldName) && seen.includes(newName), seen);

      const boxes = await page.locator(".story-toggle, .slice-header, .em-node").evaluateAll((items) => items.map((item) => {
        const { left, right, top, bottom } = item.getBoundingClientRect();
        return { left, right, top, bottom, text: item.textContent };
      }));
      assert.deepEqual(boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => covers(a, b)).map((b) => [a.text, b.text])), []);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}
