// Intent: the user's ask to see what is done. Slices carry a status shown as a color, completion is counted
// overall, per Story and per Timeline with external left out, a status filter dims the other Slices without
// moving them, a diff reads "before → after" without colors, a saved HTML works offline, and a model without
// statuses looks as before. Runs the built CLI (`pnpm build`) on a disposable copy of the sample model.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";

const execute = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(repo, "packages/cli/dist/index.js");
const evidence = process.env.EMVIZ_EVIDENCE_DIR;
const feature = "event-model/features/customer-onboarding/customer-onboarding.feature.yaml";
const register = "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml";
const welcome = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";
const home = "event-model/features/customer-onboarding/view-customer-home/view-customer-home.slice.yaml";
const start = "event-model/features/subscription-checkout/start-subscription/start-subscription.slice.yaml";
const collect = "event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml";
const statuses = {
  [register]: "done",
  [welcome]: "doing",
  [home]: "todo",
  [start]: "done",
  [collect]: "external",
  "event-model/features/layout-stress-test/dense-slice/dense-slice.slice.yaml": "todo"
};
const green = "rgb(21, 117, 47)";
const yellow = "rgb(250, 204, 21)";
const blue = "rgb(37, 99, 235)";
const gray = "rgb(156, 163, 175)";

let root;
let browser;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "emviz-status-"));
  if (evidence) await mkdir(evidence, { recursive: true });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

/** A git project whose Feature timeline shows the registration Slice twice. */
async function model(name, written) {
  const dir = join(root, name);
  const file = (path) => join(dir, path);
  await cp(join(repo, "event-model"), file("event-model"), { recursive: true });
  await mkdir(file(".event-modeling"), { recursive: true });
  await cp(join(repo, ".event-modeling/config.yaml"), file(".event-modeling/config.yaml"));
  await rm(file("event-model/stories/customer-onboarding.yaml"));
  const source = await readFile(join(repo, "docs/examples/customer-onboarding.feature.yaml"), "utf8");
  const occurrence = `        story: registration\n        slice: ${register}\n`;
  const repeated = source
    .replace("      - id: register\n        story: registration\n", `      - id: register\n${occurrence}`)
    .replace("        after: [register]\n  - id: customer-view", `        after: [register]\n      - id: again\n${occurrence}        after: [dashboard]\n  - id: customer-view`);
  await writeFile(file(feature), repeated);
  for (const [path, status] of Object.entries(written)) await writeFile(file(path), `status: ${status}\n` + await readFile(file(path), "utf8"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=emviz verification", "-c", "user.email=verification@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + file(".no-hooks"), ...args], { cwd: dir });
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "seed");
  return dir;
}

async function newPage() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { page, errors };
}
const settle = (page) => page.waitForTimeout(700);
const shot = async (page, name) => { if (evidence) await page.screenshot({ path: join(evidence, name + ".png") }); };
async function load(page, url) {
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  await settle(page);
}
async function opened(dir, page, body) {
  const session = JSON.parse((await execute(process.execPath, [cli, "open", dir], { cwd: dir })).stdout);
  try {
    await load(page, session.viewerUrl);
    await body(session);
  } finally {
    await execute(process.execPath, [cli, "close", "--url", session.url, "--token", session.token], { cwd: dir });
  }
}
async function diffed(dir, page, body) {
  const child = spawn(process.execPath, [cli, "diff", "HEAD", dir], { cwd: dir });
  try {
    await load(page, await new Promise((resolveUrl, reject) => {
      let text = "";
      child.stdout.on("data", (data) => { text += data; const found = text.match(/Local:\s+(\S+)/); if (found) resolveUrl(found[1]); });
      child.on("exit", (code) => reject(new Error(`diff exited ${code}: ${text}`)));
    }));
    await body();
  } finally {
    child.kill("SIGINT");
  }
}
const summary = (page) => page.locator(".status-summary");
const completion = async (page) => (await summary(page).locator(".status-completion").innerText()).replace(/\s+/g, " ").trim();
const headers = (page) => page.locator(".group-slice .slice-header").evaluateAll((items) => items.map((item) => ({
  title: item.querySelector(".group-title").firstChild.textContent,
  status: item.querySelector(".slice-status-tag")?.textContent ?? null,
  change: item.querySelector(".slice-status-change")?.textContent ?? null,
  fill: getComputedStyle(item).backgroundColor,
  ink: getComputedStyle(item).color
})));
const stories = async (page) => Object.fromEntries(await page.locator(".group-story").evaluateAll((items) => items.map((item) => [
  item.querySelector(".story-toggle")?.textContent.replace(/^\W+|\d+ slices?$/g, "").trim(),
  item.querySelector(".story-completion")?.textContent ?? null
])));
const nodes = (page) => page.locator(".react-flow__node").evaluateAll((items) => items.map((item) => {
  const box = item.getBoundingClientRect();
  return { id: item.dataset.id, opacity: item.style.opacity, place: [box.x, box.y, box.width, box.height].map(Math.round).join() };
}));
const litSlices = (page) => page.locator(".react-flow__node:has(.group-slice)").evaluateAll((items) => items
  .filter((item) => item.style.opacity !== "0.22").map((item) => item.querySelector(".group-title").firstChild.textContent).sort());
const statusFilter = (page, name) => page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name });

test("a user sees what is done in Current, Timelines, the filter, Details and a saved HTML", { timeout: 180_000 }, async () => {
  const dir = await model("current", statuses);
  const { page, errors } = await newPage();
  const saved = join(root, "saved.html");
  const expectedHeaders = [
    ["Collect Payment", "external", gray],
    ["Dense Slice Layout Check", "todo", blue],
    ["Register Customer", "done", green],
    ["Send Welcome Email", "doing", yellow],
    ["Start Subscription", "done", green],
    ["View Customer Home", "todo", blue],
    ["View Subscription Status", "未設定", "rgba(0, 0, 0, 0)"]
  ];
  const painted = async () => (await headers(page)).map((header) => [header.title, header.status, header.fill]).sort();
  const colorsAndCounts = async () => {
    assert.equal(await completion(page), "完了 2/6 未設定 1 対象外 1");
    assert.deepEqual(await painted(), expectedHeaders);
    const inks = Object.fromEntries((await headers(page)).map((header) => [header.title, header.ink]));
    assert.equal(inks["Register Customer"], "rgb(255, 255, 255)");
    assert.equal(inks["Send Welcome Email"], "rgb(31, 41, 51)");
  };

  await opened(dir, page, async () => {
    await colorsAndCounts();
    assert.equal((await stories(page))["Subscription Checkout"], "完了 1/2");
    await shot(page, "current");

    await page.getByRole("button", { name: "Collapse Send welcome email" }).click();
    await settle(page);
    assert.equal((await stories(page))["Send welcome email"], "完了 0/1");
    await shot(page, "collapsed");
    await page.getByRole("button", { name: "Expand Send welcome email" }).click();
    await settle(page);

    const timelines = page.getByLabel("Timeline", { exact: true });
    const options = await timelines.locator("option").allTextContents();
    assert.deepEqual(options.map((text) => text.split(" · ").slice(0, 2).join(" · ")),
      ["All stories · 完了 2/6", "Onboarding overview · 完了 1/3", "Customer view · 完了 1/2"]);
    await timelines.selectOption({ label: options[1] });
    await settle(page);
    assert.equal(await completion(page), "完了 1/3");
    assert.deepEqual((await painted()).filter(([title]) => title === "Register Customer"),
      [["Register Customer", "done", green], ["Register Customer", "done", green]]);
    await shot(page, "timeline");
    await timelines.selectOption("");
    await settle(page);

    const places = (await nodes(page)).map(({ id, place }) => [id, place]);
    await statusFilter(page, /^doing/).click();
    await settle(page);
    assert.deepEqual(await litSlices(page), ["Send Welcome Email"]);
    assert.deepEqual((await nodes(page)).map(({ id, place }) => [id, place]), places, "filtering must not move anything");
    await shot(page, "filter-doing");

    await statusFilter(page, /^done/).click();
    await page.locator(".actor-filter > summary").click();
    await page.getByRole("checkbox", { name: /^Visitor/ }).check();
    await page.locator(".actor-filter > summary").click();
    await settle(page);
    assert.deepEqual(await litSlices(page), ["Register Customer"]);
    assert.equal(await completion(page), "全体 完了 2/6 未設定 1 対象外 1");
    assert.deepEqual((await statusFilter(page, /^(done|doing|todo)/).allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim()).sort(), ["doing 1", "done 1", "todo 0"]);
    await shot(page, "filter-done-and-actor");
    await page.locator(".actor-filter > summary").click();
    await page.getByRole("button", { name: "Clear actors" }).click();
    await page.locator(".actor-filter > summary").click();
    await statusFilter(page, "すべて").click();
    await settle(page);
    assert.equal((await nodes(page)).filter((node) => node.opacity === "0.22").length, 0);

    await page.getByLabel("Search event model", { exact: true }).fill("SendWelcomeEmail");
    await page.locator(".search-results").getByRole("button", { name: "SendWelcomeEmail command", exact: true }).click();
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    assert.equal(await page.getByRole("complementary", { name: "Node details" }).locator(".meta-row", { hasText: "状態" }).innerText().then((text) => text.replace(/\s+/g, " ")), "状態 doing");
    await shot(page, "details");

    await page.getByLabel("Open menu").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export" }).click()]);
    await download.saveAs(saved);
  });

  await page.context().setOffline(true);
  await load(page, pathToFileURL(saved).href);
  await colorsAndCounts();
  await statusFilter(page, /^todo/).click();
  await settle(page);
  assert.deepEqual(await litSlices(page), ["Dense Slice Layout Check", "View Customer Home"]);
  await shot(page, "saved-html-filter-todo");
  assert.deepEqual(errors, []);
  await page.close();
});

test("a diff reads status changes as text and draws no status color", { timeout: 120_000 }, async () => {
  const dir = await model("diff", statuses);
  for (const [path, from, to] of [[welcome, "doing", "done"], [home, "todo", "doing"]]) {
    await writeFile(join(dir, path), (await readFile(join(dir, path), "utf8")).replace(`status: ${from}`, `status: ${to}`));
  }
  const { page, errors } = await newPage();
  await diffed(dir, page, async () => {
    assert.equal(await summary(page).count(), 0);
    assert.equal(await page.locator(".slice-header-painted, .story-completion, .slice-status-tag").count(), 0);
    const panel = page.getByRole("region", { name: "Status changes" });
    assert.equal(await panel.getByRole("heading").innerText(), "状態の変更 2 件");
    assert.deepEqual((await headers(page)).filter((header) => header.change).map((header) => [header.title, header.change]).sort(),
      [["Send Welcome Email", "doing → done"], ["View Customer Home", "todo → doing"]]);
    assert.equal(await page.locator(".diff-counts button.changed strong").innerText(), "0");
    await panel.getByRole("button", { name: /Send Welcome Email/ }).click();
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    assert.match(await page.getByRole("complementary", { name: "Node details" }).innerText(), /doing → done/);
    await shot(page, "diff");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

// Intent (reported gap): a diff that only changed statuses left the collapsed Stories without a mark, so they read as unchanged.
test("a collapsed Story says how many of its Slices a diff gave another status, in both lane layouts", { timeout: 120_000 }, async () => {
  const dir = await model("collapsed-diff", statuses);
  for (const [path, from, to] of [[welcome, "doing", "done"], [start, "done", "doing"], [collect, "external", "done"]]) {
    await writeFile(join(dir, path), (await readFile(join(dir, path), "utf8")).replace(`status: ${from}`, `status: ${to}`));
  }
  const { page, errors } = await newPage();
  await diffed(dir, page, async () => {
    await page.getByRole("button", { name: "Collapse all stories", exact: true }).click();
    for (const layout of ["Expanded", "Compact"]) {
      await page.getByRole("button", { name: layout, exact: true }).click();
      await settle(page);
      await shot(page, `collapsed-diff-${layout === "Expanded" ? "expanded" : "compact"}`);
      const marked = await page.locator(".group-story").evaluateAll((items) => items.filter((item) => item.checkVisibility() && (item.querySelector(".story-changes") || getComputedStyle(item).outlineStyle !== "none"))
        .map((item) => [item.querySelector(".story-toggle").getAttribute("aria-label"), item.querySelector(".story-changes")?.textContent, getComputedStyle(item).outlineStyle]).sort());
      assert.deepEqual(marked, [
        ["Expand Send welcome email", "Inside 1 status change", "solid"],
        ["Expand Subscription Checkout", "Inside 2 status changes", "solid"]
      ], layout);
    }
    assert.equal(await page.locator(".diff-counts button.changed strong").innerText(), "0");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

// Intent (reported gap, user's pick to fix it): a diff that only changed a status opened with the changed Story outside the window.
test("a diff that only changed a status opens with the changed Story on screen, open and collapsed", { timeout: 120_000 }, async () => {
  const dir = await model("status-only-opening", statuses);
  await writeFile(join(dir, collect), (await readFile(join(dir, collect), "utf8")).replace("status: external", "status: done"));
  const { page, errors } = await newPage();
  await page.setViewportSize({ width: 1000, height: 700 });
  const assertOnScreen = async (mark, state) => {
    await settle(page);
    await shot(page, `status-only-opening-${state}`);
    const [canvas, box] = [await page.locator(".react-flow").boundingBox(), await mark.boundingBox()];
    assert.ok(box.x >= canvas.x && box.x + box.width <= canvas.x + canvas.width && box.y >= canvas.y && box.y + box.height <= canvas.y + canvas.height,
      `${state}: ${JSON.stringify(box)} is not inside ${JSON.stringify(canvas)}`);
  };
  await diffed(dir, page, async () => {
    await assertOnScreen(page.locator(".group-slice .slice-status-change"), "open");
    await page.getByRole("button", { name: "Collapse all stories", exact: true }).click();
    await page.reload();
    await page.locator(".react-flow__node").first().waitFor();
    await assertOnScreen(page.locator(".group-story .story-changes"), "collapsed");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

// Intent (user's constraint): a diff with added, removed or changed items opens where it did before status changes moved the camera.
test("a status change does not move where a diff with a changed item opens", { timeout: 120_000 }, async () => {
  const camera = async (name, edits) => {
    const dir = await model(name, statuses);
    for (const [path, from, to] of edits) await writeFile(join(dir, path), (await readFile(join(dir, path), "utf8")).replace(from, to));
    const { page } = await newPage();
    await page.setViewportSize({ width: 1000, height: 700 });
    let transform;
    await diffed(dir, page, async () => { transform = await page.locator(".react-flow__viewport").evaluate((element) => element.style.transform); });
    await page.close();
    return transform;
  };
  const changed = [collect, "paymentStatus: enum", "paymentStatus: string"];
  assert.equal(await camera("changed-and-status", [changed, [start, "status: done", "status: doing"]]), await camera("changed-only", [changed]));
});

test("a session diff shows old statuses and announces a deleted Slice as removed only", { timeout: 120_000 }, async () => {
  const dir = await model("session", statuses);
  const dense = "event-model/features/layout-stress-test/dense-slice/dense-slice.slice.yaml";
  const { page, errors } = await newPage();
  const rewrite = async (path, from, to) => writeFile(join(dir, path), (await readFile(join(dir, path), "utf8")).replace(from, to));
  await opened(dir, page, async () => {
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await page.getByRole("button", { name: "Session diff" }).click();
    await settle(page);
    const notice = page.getByRole("status", { name: "Updated from disk" });
    await rewrite(dense, "status: todo", "status: done");
    await notice.filter({ hasText: "1 status change" }).waitFor();
    await rm(join(dir, dense));
    await rm(join(dir, "event-model/stories/layout-stress-test.yaml"));
    await notice.filter({ hasText: "removed" }).waitFor();
    assert.doesNotMatch(await notice.innerText(), /status change/);
    await shot(page, "deleted-slice-notice");

    await page.getByLabel("Search event model", { exact: true }).fill("Dense Slice");
    await page.locator(".search-results").getByRole("button").first().click();
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    const row = page.getByRole("complementary", { name: "Node details" }).locator(".meta-row", { hasText: "状態" });
    assert.equal((await row.innerText()).replace(/\s+/g, " "), "状態 todo");
    await shot(page, "removed-slice-details");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

test("long status names wrap inside the header and the filter on a narrow window", { timeout: 120_000 }, async () => {
  const long = "waiting-for-the-payment-provider-to-approve-our-production-account-application";
  const dir = await model("long", { [register]: "review", [welcome]: long });
  await writeFile(join(dir, ".event-modeling/config.yaml"), await readFile(join(dir, ".event-modeling/config.yaml"), "utf8") +
    'slice_statuses:\n  review: { name: ReviewingTheAcceptanceCriteriaWithEveryStakeholderBeforeRelease, color: "#808080", counts_as: in_progress }\n');
  const { page, errors } = await newPage();
  await opened(dir, page, async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);
    const overflow = await page.locator(".status-filter button, .slice-status-tag").evaluateAll((items) => items.filter((item) => {
      const box = item.getBoundingClientRect();
      const owner = (item.closest(".slice-header") ?? item.closest(".status-summary")).getBoundingClientRect();
      return box.right > owner.right + 1 || item.scrollWidth > item.clientWidth + 1 && item.clientWidth > 0;
    }).map((item) => item.textContent));
    assert.deepEqual(overflow, []);
    assert.equal((await headers(page)).find((header) => header.title === "Register Customer").ink, "rgb(0, 0, 0)");
    await shot(page, "narrow-long-names");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

// Intent: two reported bugs. The completion count wrapped below a long Story name, and the Slice header covered the
// description. A long Story name without spaces ran over the next Story, whose header covered the slice count.
test("every line of a Story header can be read in each lane layout and in a saved HTML, open and collapsed", { timeout: 120_000 }, async () => {
  const dir = await model("story-headers", statuses);
  const checkout = "event-model/features/subscription-checkout";
  // The first name leaves no room for the count beside it, the second also wraps itself, and the third has no spaces and a long description.
  const described = {
    [`${checkout}/start-subscription/start-subscription.slice.yaml`]: ["Start a paid subscription from a trial", "A trial customer picks a plan."],
    [`${checkout}/collect-payment/collect-payment.slice.yaml`]: ["Collect the first payment before the trial period ends", "The payment provider charges the saved card."],
    [`${checkout}/view-subscription-status/view-subscription-status.slice.yaml`]: ["ViewTheSubscriptionStatusAndTheNextPaymentDateOfTheCustomer", "The customer sees the current plan, the next payment date and the last four digits of the saved card. A failed payment shows its reason here, with the date of the next attempt and a link to change the card."]
  };
  await rm(join(dir, "event-model/stories/subscription-checkout.yaml"));
  for (const [index, [path, [name, description]]] of Object.entries(described).entries()) {
    await writeFile(join(dir, `event-model/stories/checkout-${index}.yaml`), `name: ${name}\ndescription: ${description}\nslices: [${path}]\n`);
  }
  const { page, errors } = await newPage();
  const saved = join(root, "story-headers.html");
  const readable = async (layout) => {
    const covered = () => page.evaluate(() => {
      const over = [...document.querySelectorAll(".group-slice, .em-node, .em-chip, .lane-band")].map((element) => [element, element.getBoundingClientRect()]);
      const parts = [...document.querySelectorAll(".group-story :is(.story-toggle, .story-completion, .group-description)")];
      return {
        descriptions: parts.filter((part) => part.matches(".group-description")).map((part) => part.textContent),
        covers: parts.flatMap((part) => {
          const line = part.getBoundingClientRect();
          return over.filter(([, box]) => line.left < box.right && box.left < line.right && line.top < box.bottom && box.top < line.bottom)
            .map(([element]) => `${element.className} covers ${part.textContent}`);
        }),
        outside: parts.filter((part) => {
          const text = document.createRange();
          text.selectNodeContents(part);
          return text.getBoundingClientRect().right > part.closest(".group-story").getBoundingClientRect().right;
        }).map((part) => part.textContent)
      };
    });
    const open = await covered();
    for (const [, description] of Object.values(described)) assert.ok(open.descriptions.includes(description), description);
    assert.deepEqual([open.covers, open.outside], [[], []], layout);
    await shot(page, `story-headers-${layout}`);
    await page.getByRole("button", { name: "Collapse all stories" }).click();
    await settle(page);
    const collapsed = await covered();
    assert.deepEqual([collapsed.covers, collapsed.outside], [[], []], `${layout}, collapsed`);
    await page.getByRole("button", { name: "Expand all stories" }).click();
  };
  await opened(dir, page, async () => {
    for (const layout of ["Expanded", "Compact"]) {
      await page.getByRole("button", { name: layout, exact: true }).click();
      await settle(page);
      await readable(layout);
    }
    await page.getByLabel("Open menu").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export" }).click()]);
    await download.saveAs(saved);
  });
  await load(page, pathToFileURL(saved).href);
  assert.ok(await page.locator(".lane-band").count() > 0, "a saved HTML has the lanes");
  await readable("saved-html");
  assert.deepEqual(errors, []);
  await page.close();
});

test("a model without statuses shows none, and an unknown status shows as ? with a finding", { timeout: 120_000 }, async () => {
  const plain = await model("plain", {});
  const { page, errors } = await newPage();
  await opened(plain, page, async () => {
    assert.equal(await summary(page).count(), 0);
    assert.equal(await page.locator(".slice-header-painted, .story-completion, .slice-status-tag, .slice-status-open").count(), 0);
    const options = await page.getByLabel("Timeline", { exact: true }).locator("option").allTextContents();
    assert.ok(options.every((text) => !text.includes("完了")), options.join());
    await shot(page, "no-status");
  });

  const custom = await model("custom", { [register]: "review", [welcome]: "dnoe" });
  await writeFile(join(custom, ".event-modeling/config.yaml"), await readFile(join(custom, ".event-modeling/config.yaml"), "utf8") +
    'slice_statuses:\n  review: { name: レビュー中, color: "#7c3aed", counts_as: in_progress }\n  done: { counts_as: done }\n');
  await opened(custom, page, async (session) => {
    const header = Object.fromEntries((await headers(page)).map((item) => [item.title, [item.status, item.fill]]));
    assert.deepEqual(header["Register Customer"], ["レビュー中", "rgb(124, 58, 237)"]);
    assert.deepEqual(header["Send Welcome Email"], ["?dnoe", "rgba(0, 0, 0, 0)"]);
    assert.match(await completion(page), /^完了 0\/7 /);
    const report = await (await fetch(new URL("/api/validation", session.url), { headers: { "X-Emviz-Token": session.token } })).json();
    assert.deepEqual(report.findings.filter((finding) => finding.check.startsWith("ST")).map((finding) => [finding.severity, finding.message]),
      [["error", 'Unknown status "dnoe". Use one of: review, done.']]);
    await shot(page, "unknown-and-custom");
  });
  assert.deepEqual(errors, []);
  await page.close();
});
