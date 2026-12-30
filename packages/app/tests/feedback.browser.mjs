#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { closeVerificationSession, rememberSessionSecrets } from "../../../scripts/verify-emviz-session.mjs";
import { shownText } from "./pointer.mjs";

const execute = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cliPath = join(repo, "packages/cli/dist/index.js");
const sourcePath = "event-model/features/orders/place-order.slice.yaml";
const requestText = "Add planName: string to the PlaceOrder command fields.";
const replyText = "Added planName to PlaceOrder and OrderStatus in the draft slice YAML.";
const queryRequestText = "Add planName: string to the OrderStatus query fields.";
const followUpText = "Also add note: string to the PlaceOrder command.";
const followUpReply = "Added note to the PlaceOrder draft.";
const olderReply = "Edited the duplicate-order scenario in projectRoot.";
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
      email: string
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

  async function run(command, args, timeout = 35_000, extraEnv = {}) {
    const startedAt = new Date().toISOString();
    let stdout = "";
    let stderr = "";
    let code = 0;
    try {
      const result = await execute(command, args, { cwd: projectRoot, env: { ...env, ...extraEnv }, timeout, maxBuffer: 2 * 1024 * 1024 });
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
    assert.equal(resolve(result.request.projectRoot), projectRoot, "an older skill must keep receiving the real project");
    assert.notEqual(resolve(result.request.draftRoot), projectRoot, "the Agent must be given a draft copy");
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

  async function restart(extraEnv) {
    await closeServer();
    session = JSON.parse(await run(process.execPath, [cliPath, "open", projectRoot], undefined, extraEnv));
    serverClosed = false;
    // Intent: the new link opened in the old tab must show the new server, also when only its fragment differs.
    await Promise.all([page.waitForEvent("load"), page.goto(session.viewerUrl)]);
    await page.locator(".react-flow__node").first().waitFor();
  }

  const canonical = () => readFile(join(projectRoot, sourcePath), "utf8");
  async function allYaml() {
    const names = (await readdir(projectRoot, { recursive: true })).filter((name) => /\.ya?ml$/.test(name)).sort();
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(join(projectRoot, name), "utf8")])));
  }
  const eventsPath = "event-model/events.yaml";
  // What emviz keeps outside the project; nothing of a decided draft may stay there.
  const keptState = () => readdir(join(stateHome, "emviz", "feedback"), { recursive: true }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  const proposeNote = async (draftRoot) => {
    const events = await readFile(join(draftRoot, eventsPath), "utf8");
    await writeFile(join(draftRoot, eventsPath), events + "# proposed note\n");
    return events + "# proposed note\n";
  };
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
    context.setDefaultTimeout(15_000);
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(session.viewerUrl);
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
    const firstEdit = seedSlice.replace("      email: string\n    produces:", "      email: string\n      planName: string\n    produces:")
      .replace("      orderId: uuid\n    from_events:", "      orderId: uuid\n      planName: string\n    from_events:");
    assert.notEqual(firstEdit, seedSlice);
    const seedYaml = await allYaml();
    // Intent: the request's own case, a proposal that adds the plan name and loses email, is seen and discarded.
    const losesEmail = firstEdit.replace("      email: string\n", "");
    assert.notEqual(losesEmail, firstEdit);
    await writeFile(join(first.draftRoot, sourcePath), losesEmail);
    await proposeNote(first.draftRoot);
    await complete(first, replyText);
    assert.deepEqual(await allYaml(), seedYaml, "a reply must leave every canonical YAML file byte for byte");

    // Intent: the user's request to see an Agent's change on the diagram and choose before the YAML changes.
    const draft = page.getByRole("region", { name: "Agent draft", exact: true });
    const diffPanel = page.locator(".diff-panel");
    await draft.waitFor();
    assert.equal(await viewButton("Draft diff").getAttribute("aria-pressed"), "true", "a new draft must open itself");
    // Intent: the report that on a 390px wide phone Apply and Discard are below the edge of the Diff panel after a reply.
    await page.setViewportSize({ width: 390, height: 664 });
    for (const name of ["Apply", "Discard"]) {
      assert.equal(await shownText(draft.getByRole("button", { name, exact: true })), name, name + " must show without scrolling");
    }
    await capture("03-draft-diff-phone");
    await page.setViewportSize({ width: 1440, height: 1000 });
    const proposal = await snapshot("draft");
    assert.equal(proposal.diff.nodeStatus[command.id], "changed");
    assert.equal(proposal.diff.nodeStatus[query.id], "changed", "one draft must include every batch target");
    assert.match(await diffPanel.textContent(), /\+ planName: string/);
    assert.match(await diffPanel.textContent(), /− email: string/, "a lost field must be seen before choosing");
    // Apply writes whole files, so a change no node shows has to be listed too.
    const files = page.getByRole("region", { name: "Changed files", exact: true });
    await files.getByText(eventsPath, { exact: true }).click();
    await files.getByText("+ # proposed note").waitFor();
    await capture("03-draft-diff");

    // Intent: the Agent holds the session token, and must not be able to decide its own proposal with it.
    for (const action of ["apply", "discard"]) {
      const refused = await fetch(apiUrl("/api/feedback/" + action), {
        method: "POST",
        headers: { "X-Emviz-Token": session.token, "Content-Type": "application/json", Origin: new URL(session.url).origin },
        body: JSON.stringify({ draft: proposal.draft.id }),
        signal: AbortSignal.timeout(5000)
      });
      assert.equal(refused.status, 403, action + " must need the review key from the viewer link");
    }
    const unlinked = await context.newPage();
    await unlinked.goto(session.url);
    await unlinked.getByRole("tab", { name: "Agent", exact: true }).click();
    const unlinkedDraft = unlinked.getByRole("region", { name: "Agent draft", exact: true });
    assert.equal(await unlinkedDraft.getByRole("button", { name: "Apply", exact: true }).isDisabled(), true);
    assert.equal(await unlinkedDraft.getByRole("button", { name: "Discard", exact: true }).isDisabled(), true);
    await unlinked.close();
    assert.equal((await snapshot()).draft.id, proposal.draft.id);

    await draft.getByRole("button", { name: "Discard", exact: true }).click();
    await draft.waitFor({ state: "detached" });
    assert.deepEqual(await allYaml(), seedYaml, "Discard must not change any canonical YAML file");
    assert.equal((await snapshot()).draft, undefined);
    assert.equal(await viewButton("Current").getAttribute("aria-pressed"), "true");
    await restart();
    assert.equal((await snapshot()).draft, undefined, "a discarded draft must not return after a restart");
    assert.deepEqual(await keptState(), [], "a discarded draft must leave no copy behind");
    await agentTab();

    await startPoll();
    await select("PlaceOrder", "command");
    const again = await claim(requestText, command.id);
    await writeFile(join(again.draftRoot, sourcePath), firstEdit);
    const proposedEvents = await proposeNote(again.draftRoot);
    await complete(again, replyText);
    await draft.waitFor();

    await startPoll();
    await select("PlaceOrder", "command");
    const followUp = await claim(followUpText, command.id);
    assert.ok(followUp.yaml.includes("planName: string"), "a follow-up must be about the draft, not the canonical YAML");
    // Sent feedback that no Agent has answered and the proposal both outlive the server.
    await restart();
    const resent = await pollUntilRequest();
    assert.equal(resent.status, "request");
    assert.equal(resent.request.id, followUp.id);
    assert.equal(await readFile(join(resent.request.draftRoot, sourcePath), "utf8"), firstEdit);
    const followEdit = firstEdit.replace("      planName: string\n    produces:", "      planName: string\n      note: string\n    produces:");
    assert.notEqual(followEdit, firstEdit);
    await writeFile(join(resent.request.draftRoot, sourcePath), followEdit);
    await complete(resent.request, followUpReply);
    await restart();
    await draft.waitFor();
    assert.match(await diffPanel.textContent(), /\+ note: string/);
    assert.equal(await canonical(), seedSlice);

    // An Agent on an older skill edits projectRoot, the real files, even while a draft waits.
    await startPoll();
    await select("Duplicate order", "gwt");
    const older = await claim(gwtRequestText, gwt.id);
    const editedMeanwhile = seedSlice.replace("A duplicate request is rejected.", "A duplicate request is ignored.");
    await writeFile(join(older.projectRoot, sourcePath), editedMeanwhile);
    await complete(older, olderReply);
    const directTurn = await snapshot("turn");
    assert.equal(directTurn.diff.nodeStatus[gwt.id], "changed", "the direct edit must show as this turn's change");
    assert.equal(directTurn.diff.nodeStatus[command.id], "unchanged");
    assert.ok(directTurn.draft, "a direct edit must not drop the waiting draft");
    await changeView("Turn diff");
    await diffPanel.getByText("Duplicate order").first().waitFor();
    assert.equal(await draft.count(), 0, "Turn diff is not the draft");
    await capture("03-older-agent-turn-diff");
    await changeView("Draft diff");
    await draft.getByText("Changed since the request: " + sourcePath).waitFor();
    assert.ok((await draft.textContent()).includes("This proposal has not been applied."));
    const beforeRefusal = await allYaml();
    await draft.getByRole("button", { name: "Apply", exact: true }).click();
    await draft.getByRole("alert").waitFor();
    assert.ok((await draft.getByRole("alert").textContent()).includes("Nothing was written."));
    assert.deepEqual(await allYaml(), beforeRefusal, "a refused Apply must write none of its files");
    await capture("03-apply-refused");

    await writeFile(join(projectRoot, sourcePath), seedSlice);
    await draft.getByText("Changed since the request").waitFor({ state: "detached" });
    await draft.getByRole("button", { name: "Apply", exact: true }).click();
    await draft.waitFor({ state: "detached" });
    assert.deepEqual(await allYaml(), { ...seedYaml, [sourcePath]: followEdit, [eventsPath]: proposedEvents }, "Apply must write exactly the draft");
    await copyFile(join(projectRoot, sourcePath), join(evidence, "03-after-command.slice.yaml"));
    await restart();
    assert.equal((await snapshot()).draft, undefined, "an applied draft must not return after a restart");
    assert.deepEqual(await keptState(), [], "an applied draft must leave no copy behind");
    await waitFor(async () => (await snapshot()).project.nodes.find((node) => node.id === command.id)?.fields.includes("planName: string"),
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
    assert.equal((await details.textContent()).includes("planName: string"), false);
    await details.getByRole("button", { name: "New version", exact: true }).click();
    assert.ok((await details.textContent()).includes("planName: string"));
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

    const manualEdit = secondEdit.replace("      planName: string", "      planName: string\n      manualNote: string");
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

    // Intent: an Apply cut off part way must not leave a mix of old and new files after a restart.
    await startPoll();
    await select("PlaceOrder", "command");
    const cutOff = await claim("Add seatCount: int to the PlaceOrder command.", command.id);
    const cutSlice = manualEdit.replace("      manualNote: string", "      manualNote: string\n      seatCount: int");
    await writeFile(join(cutOff.draftRoot, sourcePath), cutSlice);
    const cutEvents = await proposeNote(cutOff.draftRoot);
    await complete(cutOff, "Added seatCount in the draft.");
    const beforeCut = await allYaml();
    const dieAfterFirstFile = join(stateHome, "die-after-first-file.cjs");
    await writeFile(dieAfterFirstFile, `const fs = require("node:fs");
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (String(to).startsWith(${JSON.stringify((await realpath(projectRoot)) + sep)}) && String(to).endsWith(".yaml")) process.kill(process.pid, "SIGKILL");
};
`);
    await restart({ NODE_OPTIONS: "--require " + dieAfterFirstFile });
    await draft.waitFor();
    await draft.getByRole("button", { name: "Apply", exact: true }).click();
    await waitFor(() => fetch(apiUrl("/api/session"), { signal: AbortSignal.timeout(500) }).then(() => false, () => true), "the server must die during Apply");
    serverClosed = true;
    assert.deepEqual(await allYaml(), { ...beforeCut, [eventsPath]: cutEvents }, "the server must have died between the two files");
    await restart();
    assert.deepEqual(await allYaml(), { ...beforeCut, [eventsPath]: cutEvents, [sourcePath]: cutSlice }, "the restart must finish the Apply");
    assert.equal((await snapshot()).draft, undefined);
    assert.deepEqual((await readdir(projectRoot, { recursive: true })).filter((name) => name.includes(".emviz-")), []);
    assert.deepEqual(await keptState(), []);
    await capture("06-after-interrupted-apply");

    await startPoll();
    await agentTab();
    await page.getByRole("button", { name: "Stop session", exact: true }).click();
    assert.equal((await pendingPoll).status, "stopped");
    pendingPoll = undefined;
    await page.getByRole("button", { name: "Resume session", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Send to Agent", exact: true }).isDisabled(), true);
    assert.equal(await readFile(join(projectRoot, sourcePath), "utf8"), cutSlice);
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
