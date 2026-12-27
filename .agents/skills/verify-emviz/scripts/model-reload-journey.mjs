#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { closeVerificationSession, rememberSessionSecrets } from "../../../../scripts/verify-emviz-session.mjs";

const execute = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const cliPath = join(repo, "packages/cli/dist/index.js");
const runId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
const evidence = join(resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/model-reload")), runId);
const headless = process.env.EMVIZ_HEADED !== "1";
const agent = "reload-journey";

const checks = [];
const transcript = [];
const pageErrors = [];
const secrets = new Set();
const redact = (value) => [...secrets].reduce((text, secret) => text.replaceAll(secret, "[redacted]"), String(value));
const pass = (name) => { checks.push(name); console.log("ok - " + name); };

const projectRoot = await mkdtemp(join(tmpdir(), "emviz-model-reload-"));
const slicePath = "event-model/features/register.slice.yaml";
const sliceFile = join(projectRoot, slicePath);
const original = [
  "slice: Register",
  "commands:",
  "  - name: Register",
  "    fields: |",
  "      accountId: uuid",
  "    produces: [Registered]",
  ""
].join("\n");
const validEdit = original.replace("      accountId: uuid\n", "      accountId: uuid\n      email: string\n") + [
  "queries:",
  "  - name: Account",
  "    fields: |",
  "      accountId: uuid",
  "    from_events: [Registered]",
  ""
].join("\n");
const broken = validEdit.replace("    produces: [Registered]", "    produces: [Registered\n  oops: ]");
const agentEdit = validEdit.replace("      email: string\n", "      email: string\n      displayName: string\n");
const manualEdit = agentEdit.replace("      displayName: string\n", "      displayName: string\n      locale: string\n");

let session;
let browser;
let pendingPoll;
let passed = false;
let failure;

async function run(command, args, timeout = 60_000) {
  const startedAt = new Date().toISOString();
  let stdout = "";
  let stderr = "";
  let code = 0;
  try {
    ({ stdout, stderr } = await execute(command, args, { cwd: projectRoot, timeout, maxBuffer: 4 * 1024 * 1024 }));
    rememberSessionSecrets(stdout, secrets);
    return stdout;
  } catch (error) {
    ({ stdout = "", stderr = "", code = 1 } = error);
    throw error;
  } finally {
    transcript.push({ startedAt, command, args: args.map(redact), stdout: redact(stdout), stderr: redact(stderr), code });
  }
}

const cli = async (...args) => JSON.parse(await run(process.execPath, [cliPath, ...args]));
const credentials = () => ["--url", session.url, "--token", session.token];

async function snapshot(view = "current") {
  const response = await fetch(new URL("/api/session?view=" + view, session.url), {
    headers: { "X-Emviz-Token": session.token }, signal: AbortSignal.timeout(5000)
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function waitFor(check, description, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((next) => setTimeout(next, 100));
  }
  assert.fail(description);
}

async function capture(page, name) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(evidence, name + ".png"), fullPage: true });
  await writeFile(join(evidence, name + ".aria.txt"), await page.locator("body").ariaSnapshot());
}

const canvasState = (page) => page.evaluate(() => ({
  transform: document.querySelector(".react-flow__viewport")?.style.transform,
  selected: [...document.querySelectorAll(".react-flow__node .em-node.selected .node-label")].map((element) => element.textContent),
  highlighted: [...document.querySelectorAll(".react-flow__node.recently-updated .node-label")].map((element) => element.textContent).sort(),
  activeTab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()
}));

async function select(page, label, type) {
  await page.getByLabel("Search event model", { exact: true }).fill(label);
  await page.locator(".search-results").getByRole("button", { name: label + " " + type, exact: true }).click();
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  await page.getByRole("complementary", { name: "Node details" }).waitFor();
}

async function pollUntilRequest() {
  for (;;) {
    const result = await cli("poll", ...credentials(), "--agent", agent);
    if (result.status === "timeout") continue;
    return result;
  }
}

async function closeSession() {
  if (!session) return;
  const { url } = session;
  await closeVerificationSession(session.pid, () => cli("close", ...credentials()));
  session = undefined;
  await waitFor(async () => fetch(url, { signal: AbortSignal.timeout(500) }).then(() => false, () => true), "the owned server must stop");
}

await mkdir(evidence, { recursive: true });
try {
  await run(process.execPath, ["--version"]);
  await mkdir(join(projectRoot, ".event-modeling"), { recursive: true });
  await mkdir(join(projectRoot, "event-model/features"), { recursive: true });
  await mkdir(join(projectRoot, "event-model/stories"), { recursive: true });
  await mkdir(join(projectRoot, ".verify-hooks"));
  await writeFile(join(projectRoot, ".event-modeling/config.yaml"), "language: en\npaths:\n  features_dir: event-model/features\n");
  await writeFile(join(projectRoot, "event-model/events.yaml"), "events:\n  Registered:\n    fields: |\n      accountId: uuid\n");
  await writeFile(join(projectRoot, "event-model/stories/signup.yaml"), "name: Sign up\nslices:\n  - " + slicePath + "\n");
  await writeFile(sliceFile, original);
  await run("git", ["init", "--quiet"]);
  await run("git", ["add", "."]);
  await run("git", ["-c", "user.name=emviz verification", "-c", "user.email=verification@example.invalid", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=" + join(projectRoot, ".verify-hooks"), "commit", "--quiet", "-m", "Seed disposable reload fixture"]);
  await mkdir(join(evidence, "fixture"), { recursive: true });
  await copyFile(sliceFile, join(evidence, "fixture", "01-original.slice.yaml"));

  session = await cli("open", projectRoot);
  secrets.add(session.token);
  const doctor = await execute(process.execPath, [join(here, "doctor.mjs"), session.url, projectRoot, String(session.pid)],
    { env: { ...process.env, EMVIZ_TOKEN: session.token } });
  await writeFile(join(evidence, "doctor.json"), redact(doctor.stdout));

  browser = await chromium.launch({ headless });
  const viewport = { width: 1440, height: 1000 };
  const context = await browser.newContext({ viewport, recordVideo: { dir: join(evidence, "video"), size: viewport } });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(session.url);
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator(".canvas-notices").count(), 0, "a fresh load shows no canvas notice");
  await select(page, "Register", "command");
  const before = await canvasState(page);
  assert.deepEqual(before.selected, ["Register"]);
  await capture(page, "01-loaded");
  pass("fresh load: no notice; Register selected on the Details tab");

  await writeFile(sliceFile, validEdit);
  await copyFile(sliceFile, join(evidence, "fixture", "02-valid-edit.slice.yaml"));
  const updateNotice = page.getByRole("status", { name: "Updated from disk" });
  await updateNotice.waitFor({ timeout: 8000 });
  assert.equal((await updateNotice.textContent()).trim().replace(/×$/, ""), "Updated from disk · 1 changed, 1 added");
  await waitFor(async () => (await canvasState(page)).highlighted.length === 2, "two nodes must be highlighted");
  const updated = await canvasState(page);
  assert.deepEqual(updated.highlighted, ["Account", "Register"]);
  assert.deepEqual(updated.selected, ["Register"], "selection survives the reload");
  assert.equal(updated.transform, before.transform, "the camera does not move on reload");
  assert.equal(updated.activeTab, "Details");
  assert.ok((await page.getByRole("complementary", { name: "Node details" }).textContent()).includes("email: string"), "Details shows the new field");
  await capture(page, "02-updated-from-disk");
  pass("valid edit: notice reads '1 changed, 1 added'; Register and Account highlighted; selection, camera and tab unchanged");

  await updateNotice.waitFor({ state: "detached", timeout: 9000 });
  assert.deepEqual((await canvasState(page)).highlighted, [], "the highlight clears with the notice");
  await capture(page, "03-update-cleared");
  pass("update notice and highlight clear on their own after about six seconds");

  await writeFile(sliceFile, broken);
  await copyFile(sliceFile, join(evidence, "fixture", "03-broken.slice.yaml"));
  const failureBanner = page.getByRole("alert", { name: "Model reload failed" });
  await failureBanner.waitFor({ timeout: 8000 });
  const bannerText = await failureBanner.textContent();
  const location = await failureBanner.locator(".canvas-notice-location").textContent();
  assert.match(location, new RegExp("^" + slicePath.replaceAll(".", "\\.") + ":\\d+:\\d+$"), "banner shows file:line:column");
  assert.ok(bannerText.includes("last valid model"));
  assert.ok(bannerText.includes("Flow sequence in block collection must be sufficiently indented and end with a ]"), "banner shows the parser's cause");
  const stale = await snapshot();
  assert.equal(stale.stale, true);
  assert.equal(stale.errorSource.path, slicePath);
  assert.equal(location, slicePath + ":" + stale.errorSource.line + ":" + stale.errorSource.column);
  const staleState = await canvasState(page);
  assert.equal(staleState.activeTab, "Details", "the banner is visible while the Details tab is open");
  assert.deepEqual(staleState.selected, ["Register"]);
  assert.equal(await page.locator(".react-flow__node .node-label", { hasText: /^Account$/ }).count(), 1, "the last valid model stays on screen");
  assert.equal(await updateNotice.count(), 0, "a failed load is not announced as an update");
  await capture(page, "04-stale-banner-details-tab");
  await writeFile(join(evidence, "stale-session.json"), JSON.stringify({ stale: stale.stale, error: stale.error, errorSource: stale.errorSource }, null, 2));
  pass("broken YAML: banner over the canvas on the Details tab shows " + location + " and the parser message; last valid model kept");

  // Intent: the report that at 320px a search result cannot be clicked. The alert sits where the results open.
  // A mouse click at the row's own position, because locator.click() first scrolls clipped containers.
  await page.setViewportSize({ width: 320, height: 568 });
  const search = page.getByLabel("Search event model", { exact: true });
  const results = page.locator(".search-results button");
  await search.fill("register");
  await capture(page, "04b-stale-banner-search-320");
  const alertBox = await failureBanner.boundingBox();
  const middles = await results.evaluateAll((rows) => rows.map((row) => { const box = row.getBoundingClientRect(); return box.y + box.height / 2; }));
  assert.ok(middles.some((y) => y > alertBox.y && y < alertBox.y + alertBox.height), "a result must open where the alert is, or this step proves nothing");
  for (const index of middles.keys()) {
    await search.fill("register");
    const label = await results.nth(index).locator("span").textContent();
    const box = await results.nth(index).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole("complementary", { name: "Node details" }).getByRole("heading", { name: label, exact: true }).waitFor({ timeout: 3000 });
  }
  await page.setViewportSize(viewport);
  await select(page, "Register", "command");
  pass("320px window with the alert showing: a mouse click selects each of " + middles.length + " search results");

  await writeFile(sliceFile, validEdit);
  await failureBanner.waitFor({ state: "detached", timeout: 8000 });
  await page.waitForTimeout(1500);
  assert.equal(await updateNotice.count(), 0, "restoring the last valid content is not a new update");
  pass("fixing the YAML removes the banner; restoring identical content shows no update notice");

  pendingPoll = pollUntilRequest();
  pendingPoll.catch(() => {});
  await waitFor(async () => (await snapshot()).feedback.agent.connected, "the external CLI poll must connect");
  await page.getByRole("tab", { name: "Agent", exact: true }).click();
  const feedback = page.getByRole("form", { name: "Node feedback" });
  await feedback.getByLabel("Feedback message", { exact: true }).fill("Add a display name to Register.");
  await feedback.getByRole("button", { name: "Add to Queue", exact: true }).click();
  await page.getByRole("button", { name: "Send to Agent", exact: true }).click();
  const polled = await pendingPoll;
  pendingPoll = undefined;
  assert.equal(polled.status, "request");
  await writeFile(sliceFile, agentEdit);
  await copyFile(sliceFile, join(evidence, "fixture", "04-agent-edit.slice.yaml"));
  await cli("reply", polled.request.id, "Added displayName to Register.", ...credentials(), "--agent", agent);
  await waitFor(async () => (await snapshot()).feedback.status === "completed", "the reply must complete the request");
  await updateNotice.waitFor({ timeout: 8000 });
  const views = page.getByRole("group", { name: "Model view" });
  await views.getByRole("button", { name: "Turn diff", exact: true }).click();
  await updateNotice.waitFor({ state: "detached", timeout: 2000 });
  const turnNotice = page.getByRole("status", { name: "Changed after reply" });
  assert.equal(await turnNotice.count(), 0, "no notice before any post-reply edit");
  await capture(page, "05-turn-diff-at-reply");
  pass("Turn diff right after the reply shows no post-reply notice");

  await writeFile(sliceFile, manualEdit);
  await copyFile(sliceFile, join(evidence, "fixture", "05-manual-edit.slice.yaml"));
  await turnNotice.waitFor({ timeout: 8000 });
  assert.ok((await turnNotice.textContent()).includes("Turn diff stays at the reply"));
  assert.equal(await updateNotice.count(), 0, "the frozen Turn diff does not announce an update");
  const turn = await snapshot("turn");
  assert.notEqual(turn.displayedRevision, turn.revision);
  assert.equal(JSON.stringify(turn.project).includes("locale"), false, "Turn diff still shows the reply-time model");
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  await capture(page, "06-turn-diff-changed-after-reply");
  pass("post-reply edit: Turn diff stays frozen and shows the 'changed after reply' notice, also from the Details tab");

  await turnNotice.getByRole("button", { name: "Show Current", exact: true }).click();
  await page.getByRole("tab", { name: "Agent", exact: true }).click();
  assert.equal(await views.getByRole("button", { name: "Current", exact: true }).getAttribute("aria-pressed"), "true");
  await turnNotice.waitFor({ state: "detached", timeout: 5000 });
  await select(page, "Register", "command");
  await waitFor(async () => (await page.getByRole("complementary", { name: "Node details" }).textContent()).includes("locale: string"),
    "Current must show the manual edit");
  await capture(page, "07-current-after-switch");
  pass("Show Current switches the view and shows the post-reply edit");

  await context.close();
  assert.deepEqual(pageErrors, []);
  passed = true;
} catch (error) {
  failure = error;
} finally {
  const cleanupErrors = [];
  await browser?.close().catch((error) => cleanupErrors.push("browser: " + error.message));
  await closeSession().catch((error) => cleanupErrors.push("server: " + error.message));
  if (!cleanupErrors.length) await rm(projectRoot, { recursive: true, force: true });
  await writeFile(join(evidence, "terminal.json"), JSON.stringify(transcript, null, 2));
  await writeFile(join(evidence, "verification.json"), JSON.stringify({
    runId, revision: (await execute("git", ["rev-parse", "HEAD"], { cwd: repo })).stdout.trim(), passed: passed && !cleanupErrors.length, checks, pageErrors,
    cleanupErrors, projectRoot: cleanupErrors.length ? projectRoot : "removed", failure: failure && String(failure.stack ?? failure)
  }, null, 2));
  console.log("evidence: " + evidence);
  if (failure) { console.error(failure); process.exitCode = 1; }
  if (cleanupErrors.length) { console.error(cleanupErrors); process.exitCode = 1; }
}
