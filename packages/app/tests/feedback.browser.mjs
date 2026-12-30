#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { closeVerificationSession, rememberSessionSecrets } from "../../../scripts/verify-emviz-session.mjs";

const execute = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cliPath = join(repo, "packages/cli/dist/index.js");
const sourcePath = "event-model/features/orders/place-order.slice.yaml";
const requestText = "Add customerId: uuid to the PlaceOrder command fields.";
const replyText = "Added customerId to PlaceOrder and OrderStatus in the draft slice YAML.";
const queryRequestText = "Add customerId: uuid to the OrderStatus query fields.";
const followUpText = "Also add note: string to the PlaceOrder command.";
const followUpReply = "Added note to the PlaceOrder draft.";
const gwtRequestText = "Clarify that a duplicate order does not produce another event.";
const gwtReplyText = "Clarified the duplicate-order scenario in the canonical slice YAML.";
const seedSlice = `slice: Place an order
screen:
  type: user
  name: Order form
  actors: [Customer]
  reads: [OrderStatus]
  executes: [PlaceOrder]
commands:
  - name: PlaceOrder
    fields: |
      orderId: uuid
    produces: [OrderPlaced]
queries:
  - name: OrderStatus
    fields: |
      orderId: uuid
    from_events: [OrderPlaced]
gwt:
  - name: Duplicate order
    description: A duplicate request is rejected.
    given:
      - type: event
        name: OrderPlaced
    when:
      - type: command
        name: PlaceOrder
    then:
      - type: error
        name: DuplicateOrderError
`;

test("a user sends feedback to an external agent and reviews persistent file edits", { timeout: 180_000 }, async () => {
  const runId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
  const evidenceRoot = resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(repo, "artifacts/feedback"));
  const evidence = join(evidenceRoot, runId);
  const projectRoot = await mkdtemp(join(tmpdir(), "emviz-feedback-"));
  // emviz keeps drafts in the user's state folder; the journey must not leave any in the real one.
  const stateHome = await mkdtemp(join(tmpdir(), "emviz-feedback-state-"));
  const env = { ...process.env, HOME: stateHome, XDG_STATE_HOME: stateHome, LOCALAPPDATA: stateHome };
  const agent = "verify-" + randomUUID();
  const transcript = [];
  const secrets = new Set();
  const pageErrors = [];
  const cleanupErrors = [];
  let session;
  let browser;
  let context;
  let page;
  let pendingPoll;
  let passed = false;
  let failure;
  let traceStarted = false;
  let serverClosed = false;
  let keepPolling = true;

  const redact = (value) => {
    let text = String(value);
    for (const secret of secrets) text = text.replaceAll(secret, "[redacted]");
    return text;
  };

  async function run(command, args, timeout = 35_000) {
    const startedAt = new Date().toISOString();
    let stdout = "";
    let stderr = "";
    let code = 0;
    try {
      const result = await execute(command, args, { cwd: projectRoot, env, timeout, maxBuffer: 2 * 1024 * 1024 });
      stdout = result.stdout;
      stderr = result.stderr;
      rememberSessionSecrets(stdout, secrets);
      return stdout;
    } catch (error) {
      stdout = error.stdout ?? "";
      stderr = error.stderr ?? "";
      code = error.code ?? 1;
      throw error;
    } finally {
      transcript.push({ startedAt, command, args: args.map(redact), stdout: redact(stdout), stderr: redact(stderr), code });
    }
  }

  async function cli(...args) {
    return JSON.parse(await run(process.execPath, [cliPath, ...args]));
  }

  const credentials = () => ["--url", session.url, "--token", session.token];
  const apiUrl = (pathname) => new URL(pathname, session.url).href;

  async function snapshot(view = "current") {
    const response = await fetch(apiUrl("/api/session?view=" + view), {
      headers: { "X-Emviz-Token": session.token },
      signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.status, 200, "the owned session must answer its read-only doctor request");
    return response.json();
  }

  async function waitFor(check, description, timeout = 12_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await check()) return;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.fail(description);
  }

  async function capture(name) {
    await page.screenshot({ path: join(evidence, name + ".png"), fullPage: true });
    await writeFile(join(evidence, name + ".aria.txt"), await page.locator("body").ariaSnapshot());
  }

  async function select(name, type) {
    await page.getByLabel("Search event model", { exact: true }).fill(name);
    await page.locator(".search-results").getByRole("button", { name: name + " " + type, exact: true }).click();
    if (await page.getByRole("tab", { name: "Details", exact: true }).count()) {
      await page.getByRole("tab", { name: "Details", exact: true }).click();
    }
    await page.getByRole("complementary", { name: "Node details" }).waitFor();
  }

  async function pollUntilRequest() {
    for (;;) {
      const result = await cli("poll", ...credentials(), "--agent", agent);
      assert.equal(typeof result.next_step, "string");
      if (result.status === "timeout" && keepPolling) continue;
      return result;
    }
  }

  async function startPoll() {
    pendingPoll = pollUntilRequest();
    pendingPoll.catch(() => {});
    await waitFor(async () => (await snapshot()).feedback.agent.connected, "the external CLI poll must connect its agent");
  }

  async function agentTab() {
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
  }

  async function changeView(name) {
    await agentTab();
    await page.getByRole("group", { name: "Model view" }).getByRole("button", { name, exact: true }).click();
  }

  async function claim(message, nodeId, extraNode) {
    await agentTab();
    const feedback = page.getByRole("form", { name: "Node feedback" });
    await feedback.getByLabel("Feedback message", { exact: true }).fill(message);
    await capture(message === requestText ? "01-command-before-send" : message === gwtRequestText ? "04-gwt-before-send" : "04-follow-up-before-send");
    await feedback.getByRole("button", { name: "Add to Queue", exact: true }).click();
    assert.ok(["idle", "completed"].includes((await snapshot()).feedback.status), "Queue must not dispatch feedback");
    if (extraNode) {
      await select("OrderStatus", "query");
      await agentTab();
      await feedback.getByLabel("Feedback message", { exact: true }).fill(queryRequestText);
      await feedback.getByRole("button", { name: "Add to Queue", exact: true }).click();
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      assert.equal(await page.getByRole("region", { name: "Feedback Queue", exact: true }).getByRole("listitem").count(), 2);
      assert.equal((await snapshot()).feedback.status, "idle", "selection and refresh must not send queued items");
      await page.reload();
      await page.locator(".react-flow__node").first().waitFor();
      await agentTab();
      assert.equal(await page.getByRole("region", { name: "Feedback Queue", exact: true }).getByRole("listitem").count(), 2,
        "a full reload must preserve both unsent targets");
      assert.equal((await snapshot()).feedback.status, "idle", "reload must not dispatch the Queue");
      await page.setViewportSize({ width: 680, height: 900 });
      const sendButton = page.getByRole("button", { name: "Send to Agent", exact: true });
      await sendButton.scrollIntoViewIfNeeded();
      const bounds = await sendButton.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 680 && bounds.y + bounds.height <= 900,
        "Send must remain reachable in the narrow sidebar");
      await capture("01-narrow-queue");
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await page.getByRole("button", { name: "Send to Agent", exact: true }).click();
    const result = await pendingPoll;
    pendingPoll = undefined;
    assert.equal(result.status, "request");
    assert.equal(result.request.nodeId, nodeId);
    assert.equal(result.request.items.length, extraNode ? 2 : 1);
    assert.equal(result.request.items[0].message, message);
    assert.equal(result.request.items[0].nodeId, nodeId);
    if (extraNode) {
      assert.equal(result.request.items[1].nodeId, extraNode.id);
      assert.equal(result.request.items[1].message, queryRequestText);
      assert.equal(result.request.items[1].revision, result.request.items[0].revision);
    }
    assert.equal(result.request.items[0].sourcePath, sourcePath);
    assert.equal(resolve(result.request.canonicalRoot), projectRoot);
    assert.notEqual(resolve(result.request.projectRoot), projectRoot, "the Agent must be given a draft copy");
    assert.ok(result.request.reference.endsWith("/" + nodeId));
    assert.ok(result.request.yaml.includes("slice: Place an order"));
    assert.equal(typeof result.request.context, "string");
    await waitFor(async () => (await snapshot()).feedback.status === "working", "the browser batch must be claimed");
    assert.equal(await page.getByRole("button", { name: "Send to Agent", exact: true }).isDisabled(), true);
    return result.request;
  }

  async function complete(request, text) {
    await cli("reply", request.id, text, ...credentials(), "--agent", agent);
    await waitFor(async () => (await snapshot()).feedback.status === "completed", "the reply must complete the request");
    await agentTab();
    // The newest request's reply is outside the closed history, so it reads without opening it.
    const reply = page.getByRole("complementary", { name: "Agent", exact: true }).locator('section[aria-label="Latest Agent reply"][data-request-id="' + request.id + '"] .feedback-reply');
    await reply.waitFor();
    assert.equal(await reply.textContent(), text);
  }

  async function closeServer() {
    if (!session || serverClosed) return;
    await closeVerificationSession(session.pid, () => cli("close", ...credentials()));
    await waitFor(async () => {
      try {
        await fetch(apiUrl("/api/session"), { signal: AbortSignal.timeout(500) });
        return false;
      } catch {
        return true;
      }
    }, "close must stop the owned server", 7000);
    serverClosed = true;
  }

  async function restart() {
    await closeServer();
    session = await cli("open", projectRoot);
    serverClosed = false;
    await page.goto(session.url);
    await page.locator(".react-flow__node").first().waitFor();
  }

  const canonical = () => readFile(join(projectRoot, sourcePath), "utf8");
  const viewButton = (name) => page.getByRole("group", { name: "Model view" }).getByRole("button", { name, exact: true });

  await mkdir(evidence, { recursive: true });
  try {
    await access(cliPath);
    await mkdir(join(projectRoot, ".event-modeling"), { recursive: true });
    await mkdir(join(projectRoot, "event-model/stories"), { recursive: true });
    await mkdir(dirname(join(projectRoot, sourcePath)), { recursive: true });
    await mkdir(join(projectRoot, ".verify-hooks"));
    await writeFile(join(projectRoot, ".event-modeling/config.yaml"), "language: en\npaths:\n  features_dir: event-model/features\n");
    await writeFile(join(projectRoot, "event-model/events.yaml"), "events:\n  OrderPlaced:\n    fields: |\n      orderId: uuid\n");
    await writeFile(join(projectRoot, "event-model/stories/orders.yaml"), "name: Orders\nslices:\n  - " + sourcePath + "\n");
    await writeFile(join(projectRoot, sourcePath), seedSlice);
    await writeFile(join(evidence, "00-before.slice.yaml"), seedSlice);
    await run("git", ["init", "--quiet"]);
    await run("git", ["add", "."]);
    await run("git", ["-c", "user.name=emviz verification", "-c", "user.email=verification@example.invalid",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + join(projectRoot, ".verify-hooks"),
      "commit", "--quiet", "-m", "Seed disposable feedback fixture"]);
    const baselineSha = (await run("git", ["rev-parse", "HEAD"])).trim();

    session = await cli("open", projectRoot);
    assert.equal(typeof session.url, "string");
    assert.equal(typeof session.token, "string");
    assert.ok(session.token.length > 0);
    assert.ok(Number.isInteger(session.pid) && session.pid > 0);
    assert.equal(typeof session.next_step, "string");
    const url = new URL(session.url);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
    process.kill(session.pid, 0);
    const initial = await snapshot();
    assert.equal(resolve(initial.project.root), projectRoot);
    assert.equal(initial.token, session.token);
    assert.equal(initial.stale, false);
    assert.equal(initial.baseline.kind, "git");
    assert.equal(initial.baseline.label, baselineSha);
    assert.equal(initial.feedback.status, "idle");
    const command = initial.project.nodes.find((node) => node.type === "command" && node.label === "PlaceOrder");
    const query = initial.project.nodes.find((node) => node.type === "query" && node.label === "OrderStatus");
    const gwt = initial.project.nodes.find((node) => node.type === "gwt" && node.label === "Duplicate order");
    assert.ok(command && query && gwt, "the seeded project must contain both selectable nodes");
    await writeFile(join(evidence, "doctor.json"), JSON.stringify({
      url: session.url, pid: session.pid, projectRoot, baselineSha, baseline: initial.baseline,
      nodeVersion: process.version, cliPath
    }, null, 2));

    browser = await chromium.launch({ headless: process.env.EMVIZ_HEADED !== "1" });
    context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      recordVideo: { dir: join(evidence, "video"), size: { width: 1440, height: 1000 } }
    });
    await context.addInitScript(() => {
      Object.defineProperty(crypto, "randomUUID", { value: undefined });
    });
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    traceStarted = true;
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(session.url);
    assert.equal(await page.evaluate(() => typeof crypto.randomUUID), "undefined", "queue and batch IDs must work without the secure-context-only UUID API");
    await page.locator(".react-flow__node").first().waitFor();
    assert.equal(await page.getByRole("tab", { name: "Details", exact: true }).getAttribute("aria-selected"), "true");
    await agentTab();
    await page.getByRole("region", { name: "Feedback session" }).waitFor();
    assert.match(await page.getByRole("region", { name: "Feedback session" }).textContent(), /Agent disconnected/);
    await select("PlaceOrder", "command");
    await agentTab();
    assert.equal(await page.getByRole("button", { name: "Send to Agent", exact: true }).isDisabled(), true);
    const agentBounds = await page.getByRole("complementary", { name: "Agent", exact: true }).boundingBox();
    const sessionBounds = await page.getByRole("region", { name: "Feedback session" }).boundingBox();
    assert.ok(agentBounds && sessionBounds);
    assert.ok(sessionBounds.x >= agentBounds.x && sessionBounds.x + sessionBounds.width <= agentBounds.x + agentBounds.width + 1,
      "session controls must stay inside the Agent sidebar");
    await startPoll();
    const first = await claim(requestText, command.id, query);
    await capture("02-command-working");
    const firstEdit = seedSlice.replace("      orderId: uuid\n    produces:", "      orderId: uuid\n      customerId: uuid\n    produces:")
      .replace("      orderId: uuid\n    from_events:", "      orderId: uuid\n      customerId: uuid\n    from_events:");
    assert.notEqual(firstEdit, seedSlice);
    await writeFile(join(first.projectRoot, sourcePath), firstEdit);
    await complete(first, replyText);
    assert.equal(await canonical(), seedSlice, "a reply must leave the canonical YAML byte for byte");

    // Intent: the user's request to see an Agent's change on the diagram and choose before the YAML changes.
    const draft = page.getByRole("region", { name: "Agent draft", exact: true });
    const diffPanel = page.locator(".diff-panel");
    await draft.waitFor();
    assert.equal(await viewButton("Draft diff").getAttribute("aria-pressed"), "true", "a new draft must open itself");
    const proposal = await snapshot("turn");
    assert.equal(proposal.diff.nodeStatus[command.id], "changed");
    assert.equal(proposal.diff.nodeStatus[query.id], "changed", "one draft must include every batch target");
    assert.match(await diffPanel.textContent(), /\+ customerId: uuid/);
    await capture("03-draft-diff");
    await draft.getByRole("button", { name: "Discard", exact: true }).click();
    await draft.waitFor({ state: "detached" });
    assert.equal(await canonical(), seedSlice, "Discard must not change the canonical YAML");
    assert.equal((await snapshot()).draft, undefined);
    assert.equal(await viewButton("Current").getAttribute("aria-pressed"), "true");

    await startPoll();
    await select("PlaceOrder", "command");
    const again = await claim(requestText, command.id);
    await writeFile(join(again.projectRoot, sourcePath), firstEdit);
    await complete(again, replyText);
    await draft.waitFor();

    await startPoll();
    await select("PlaceOrder", "command");
    const followUp = await claim(followUpText, command.id);
    assert.ok(followUp.yaml.includes("customerId: uuid"), "a follow-up must be about the draft, not the canonical YAML");
    // Sent feedback that no Agent has answered and the proposal both outlive the server.
    await restart();
    const resent = await pollUntilRequest();
    assert.equal(resent.status, "request");
    assert.equal(resent.request.id, followUp.id);
    assert.equal(await readFile(join(resent.request.projectRoot, sourcePath), "utf8"), firstEdit);
    const followEdit = firstEdit.replace("      customerId: uuid\n    produces:", "      customerId: uuid\n      note: string\n    produces:");
    assert.notEqual(followEdit, firstEdit);
    await writeFile(join(resent.request.projectRoot, sourcePath), followEdit);
    await complete(resent.request, followUpReply);
    await restart();
    await draft.waitFor();
    assert.match(await diffPanel.textContent(), /\+ note: string/);
    assert.equal(await canonical(), seedSlice);

    const editedMeanwhile = seedSlice + "# typed while the draft waited\n";
    await writeFile(join(projectRoot, sourcePath), editedMeanwhile);
    await draft.getByText("Changed since the request: " + sourcePath).waitFor();
    await draft.getByRole("button", { name: "Apply", exact: true }).click();
    await draft.getByRole("alert").waitFor();
    assert.ok((await draft.getByRole("alert").textContent()).includes("Nothing was written."));
    assert.equal(await canonical(), editedMeanwhile, "a refused Apply must write nothing");
    await capture("03-apply-refused");

    await writeFile(join(projectRoot, sourcePath), seedSlice);
    await draft.getByText("Changed since the request").waitFor({ state: "detached" });
    await draft.getByRole("button", { name: "Apply", exact: true }).click();
    await draft.waitFor({ state: "detached" });
    assert.equal(await canonical(), followEdit, "Apply must write exactly the draft");
    await copyFile(join(projectRoot, sourcePath), join(evidence, "03-after-command.slice.yaml"));
    await waitFor(async () => (await snapshot()).project.nodes.find((node) => node.id === command.id)?.fields.includes("customerId: uuid"),
      "Current must show the applied edit");
    await select("PlaceOrder", "command");
    // Intent: the user's report that a diff Canvas runs under the Diff panel. The Canvas now starts beside it,
    // and the nodes in the middle of Current must stay in the middle instead of moving off the right edge.
    const fromCanvasMiddle = async () => {
      const canvas = await page.locator("main.canvas").boundingBox();
      const node = await page.locator('.react-flow__node[data-id="' + command.id + '"]').boundingBox();
      return node.x + node.width / 2 - (canvas.x + canvas.width / 2);
    };
    const inCurrent = await fromCanvasMiddle();
    await changeView("Session diff");
    await page.locator(".diff-panel").waitFor();
    const inDiff = await fromCanvasMiddle();
    assert.ok(Math.abs(inDiff - inCurrent) <= 1, "PlaceOrder moved from " + inCurrent + "px to " + inDiff + "px from the middle of the Canvas");
    await changeView("Current");
    await page.locator(".diff-panel").waitFor({ state: "detached" });
    assert.ok(Math.abs(await fromCanvasMiddle() - inCurrent) <= 1, "returning to Current must restore the camera");
    await changeView("Session diff");
    await select("PlaceOrder", "command");
    const details = page.getByRole("complementary", { name: "Node details" });
    await details.getByRole("button", { name: "Old version", exact: true }).click();
    assert.equal((await details.textContent()).includes("customerId: uuid"), false);
    await details.getByRole("button", { name: "New version", exact: true }).click();
    assert.ok((await details.textContent()).includes("customerId: uuid"));
    await capture("03-command-session-diff");

    await changeView("Current");
    await startPoll();
    await select("Duplicate order", "gwt");
    const second = await claim(gwtRequestText, gwt.id);
    // An Agent on an older skill writes the canonical YAML itself; that still ends in a Turn diff.
    const secondEdit = followEdit.replace("A duplicate request is rejected.", "A duplicate request is rejected without another event.");
    await writeFile(join(projectRoot, sourcePath), secondEdit);
    await complete(second, gwtReplyText);
    await copyFile(join(projectRoot, sourcePath), join(evidence, "05-after-gwt.slice.yaml"));
    await changeView("Turn diff");
    await select("Duplicate order", "gwt");
    await details.getByRole("button", { name: "Old version", exact: true }).click();
    assert.ok((await details.textContent()).includes("A duplicate request is rejected."));
    assert.equal((await details.textContent()).includes("rejected without another event."), false);
    await details.getByRole("button", { name: "New version", exact: true }).click();
    assert.ok((await details.textContent()).includes("A duplicate request is rejected without another event."));
    await agentTab();
    assert.equal(await page.getByRole("button", { name: "Add to Queue", exact: true }).isDisabled(), true);
    await page.getByRole("tab", { name: "Details", exact: true }).click();
    await capture("05-gwt-turn-diff");
    const turnBeforeManual = await snapshot("turn");
    assert.equal(turnBeforeManual.diff.nodeStatus[gwt.id], "changed");
    assert.equal(turnBeforeManual.diff.nodeStatus[command.id], "unchanged");

    const manualEdit = secondEdit.replace("      customerId: uuid", "      customerId: uuid\n      manualNote: string");
    await writeFile(join(projectRoot, sourcePath), manualEdit);
    await waitFor(async () => (await snapshot()).project.nodes.find((node) => node.id === command.id)?.fields.includes("manualNote: string"),
      "Current must observe a later manual edit");
    const turnAfterManual = await snapshot("turn");
    assert.deepEqual(turnAfterManual.diff, turnBeforeManual.diff, "a completed turn must stay frozen after later edits");
    assert.equal(turnAfterManual.project.nodes.find((node) => node.id === command.id).fields.includes("manualNote"), false);
    const sessionDiff = await snapshot("session");
    assert.equal(sessionDiff.diff.nodeStatus[command.id], "changed");
    assert.equal(sessionDiff.diff.nodeStatus[gwt.id], "changed");
    assert.deepEqual(sessionDiff.baseline, initial.baseline, "the session baseline must remain fixed");
    await copyFile(join(projectRoot, sourcePath), join(evidence, "06-after-manual.slice.yaml"));
    await writeFile(join(evidence, "diffs.json"), JSON.stringify({
      turnBeforeManual: turnBeforeManual.diff, turnAfterManual: turnAfterManual.diff,
      session: sessionDiff.diff, baseline: sessionDiff.baseline
    }, null, 2));
    await changeView("Current");
    await select("PlaceOrder", "command");
    await waitFor(async () => (await details.textContent()).includes("manualNote: string"), "the browser must render the later canonical value");
    await capture("06-current-after-manual");

    await startPoll();
    await agentTab();
    await page.getByRole("button", { name: "Stop session", exact: true }).click();
    assert.equal((await pendingPoll).status, "stopped");
    pendingPoll = undefined;
    await page.getByRole("button", { name: "Resume session", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Send to Agent", exact: true }).isDisabled(), true);
    assert.equal(await readFile(join(projectRoot, sourcePath), "utf8"), manualEdit);
    await capture("07-stopped");
    await page.getByRole("button", { name: "Resume session", exact: true }).click();
    await waitFor(async () => (await snapshot()).feedback.status !== "stopped", "Resume session must reopen feedback");
    await startPoll();
    await cli("stop", ...credentials());
    assert.equal((await pendingPoll).status, "stopped");
    pendingPoll = undefined;

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Export", exact: true }).click();
    const download = await downloadPromise;
    const exportPath = join(evidence, "feedback-model.emviz.html");
    await download.saveAs(exportPath);
    await page.close();
    await closeServer();
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const networkRequests = [];
    page.on("request", (request) => {
      if (/^https?:/.test(request.url())) networkRequests.push(request.url());
    });
    await page.goto(pathToFileURL(exportPath).href);
    await page.locator(".react-flow__node").first().waitFor();
    await select("PlaceOrder", "command");
    assert.ok((await page.getByRole("complementary", { name: "Node details" }).textContent()).includes("manualNote: string"));
    assert.equal(await page.getByRole("form", { name: "Node feedback" }).count(), 0);
    await capture("08-standalone-read-only");
    await page.waitForTimeout(500);
    assert.deepEqual(networkRequests, [], "the standalone export must not contact the closed feedback server");
    assert.deepEqual(pageErrors, []);
    passed = true;
  } catch (error) {
    failure = error;
    if (page && !page.isClosed()) {
      try { await capture("failure"); } catch (captureError) { cleanupErrors.push(String(captureError)); }
    }
  } finally {
    keepPolling = false;
    if (session && !serverClosed) {
      try { await cli("stop", ...credentials()); } catch {}
    }
    if (pendingPoll) {
      try { await pendingPoll; } catch (error) { cleanupErrors.push(redact(error)); }
    }
    if (traceStarted) {
      try { await context.tracing.stop({ path: join(evidence, "trace.zip") }); }
      catch (error) { cleanupErrors.push(redact(error)); }
    }
    try { await context?.close(); } catch (error) { cleanupErrors.push(redact(error)); }
    try { await browser?.close(); } catch (error) { cleanupErrors.push(redact(error)); }
    try { await closeServer(); } catch (error) { cleanupErrors.push(redact(error)); }
    if (session && !serverClosed) {
      cleanupErrors.push("The owned server may still be running. PID " + session.pid + ". Close that session manually.");
    }
    if (!session || serverClosed) {
      await rm(projectRoot, { recursive: true, force: true });
      await rm(stateHome, { recursive: true, force: true });
    }
    await writeFile(join(evidence, "terminal.json"), JSON.stringify(transcript, null, 2));
    if (passed) {
      try {
        for (const name of ["01-command-before-send.png", "03-command-session-diff.png", "05-gwt-turn-diff.png",
          "08-standalone-read-only.png", "trace.zip", "00-before.slice.yaml", "06-after-manual.slice.yaml", "terminal.json"]) {
          assert.ok((await stat(join(evidence, name))).size > 0, name + " must survive cleanup");
        }
        const videos = await readdir(join(evidence, "video"));
        assert.ok(videos.some((name) => name.endsWith(".webm")), "recorded video must survive cleanup");
      } catch (error) { cleanupErrors.push(redact(error)); }
    }
    const artifacts = [];
    for (const entry of await readdir(evidence, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const parent = entry.parentPath ?? entry.path;
      const path = join(parent, entry.name);
      artifacts.push({ path: path.slice(evidence.length + 1), bytes: (await stat(path)).size });
    }
    await writeFile(join(evidence, "verification.json"), JSON.stringify({
      status: passed && cleanupErrors.length === 0 ? "passed" : "failed",
      failure: failure ? redact(failure.stack ?? failure) : undefined,
      cleanupErrors, projectRemoved: !session || serverClosed, serverClosed, pageErrors, artifacts
    }, null, 2));
    process.stdout.write("Feedback evidence: " + evidence + "\n");
  }
  if (failure) throw failure;
  assert.deepEqual(cleanupErrors, [], "cleanup must close the owned session and preserve evidence");
});
