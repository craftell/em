import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(repo, "packages/cli/dist/index.js");
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";
const candidate = { kind: "proposal", cases: [
  { name: "Card declined", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }], then: "failure" },
  { name: "Later success", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }, { event: "PaymentCollected", checkoutSessionId: "C-17" }], then: "success" }
] };

test("requested C-17 apply preserves reviewed drafts across changes and forced termination", { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "emviz-consultation-apply-"));
  const evidence = resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(root, "evidence"));
  await mkdir(evidence, { recursive: true });
  const hook = join(root, "gate.cjs");
  await writeFile(hook, `const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
const open = fs.openSync;
const close = fs.closeSync;
let temporary;
fs.openSync = function (name) {
  const fd = open.apply(this, arguments);
  if (typeof name === 'string' && path.dirname(name) === path.dirname(process.env.APPLY_TARGET) && name.endsWith('.tmp')) temporary = fd;
  return fd;
};
fs.closeSync = function (fd) {
  const result = close.apply(this, arguments);
  if (fd === temporary && process.env.APPLY_GATE === 'check') { temporary = undefined; gate(); }
  return result;
};
fs.renameSync = function (from, to) {
  if (to === process.env.APPLY_TARGET) {
    if (process.env.APPLY_GATE === 'before') gate();
    const result = rename.apply(this, arguments);
    if (process.env.APPLY_GATE === 'after') gate();
    return result;
  }
  return rename.apply(this, arguments);
};
function gate() { fs.writeSync(1, 'APPLY_GATE\\n'); fs.readSync(0, Buffer.alloc(1), 0, 1); }
`);
  const processes = new Set();
  let browser;
  const create = async (name, phase) => {
    const home = join(root, name);
    const project = join(home, "project");
    const state = join(home, "state");
    await mkdir(project, { recursive: true });
    for (const directory of [".event-modeling", "event-model"]) await cp(join(repo, directory), join(project, directory), { recursive: true });
    const fixture = { project, state, filename: join(project, source) };
    return { ...fixture, ...(await start(fixture, phase)) };
  };
  const start = async (fixture, phase) => {
    const args = [...(phase ? ["--require", hook] : []), cli, "serve", fixture.project, "--host", "127.0.0.1"];
    const child = spawn(process.execPath, args, { env: { ...process.env, XDG_STATE_HOME: fixture.state, APPLY_TARGET: fixture.filename, APPLY_GATE: phase ?? "" }, stdio: ["pipe", "pipe", "pipe"] });
    processes.add(child);
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout });
    let gateResolve;
    const gate = new Promise((resolveGate) => { gateResolve = resolveGate; });
    const connection = await new Promise((resolveReady, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error("CLI exited before readiness: " + code)));
      lines.on("line", (line) => {
        if (line === "APPLY_GATE") gateResolve();
        try { const value = JSON.parse(line); if (value.url && value.token) resolveReady(value); } catch {}
      });
    });
    const call = async (route, body, agent = false) => {
      const response = await fetch(new URL("/api/" + route, connection.url), {
        method: body === undefined ? "GET" : "POST",
        headers: { "X-Emviz-Token": agent ? connection.consultationToken : connection.token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      return { status: response.status, body: await response.json() };
    };
    return { child, connection, call, gate };
  };
  const close = async (fixture, kill = false) => {
    const { child, call } = fixture;
    if (child.exitCode !== null || child.signalCode !== null) { processes.delete(child); return; }
    const exit = once(child, "exit");
    if (kill) child.kill("SIGKILL");
    else assert.equal((await call("feedback/close", {})).status, 200);
    await exit;
    processes.delete(child);
  };
  const makeDraft = async ({ call }) => {
    const model = (await call("model")).body;
    const revision = (await call("session")).body.revision;
    const node = model.nodes.find((item) => item.type === "query" && item.label === "SubscriptionStatusForCustomerAccount");
    assert.ok(node);
    assert.equal((await call("consultation/start", { nodeId: node.id, revision, field: "latestFailureReason" })).status, 200);
    assert.equal((await call("consultation/message", { message: "I want to show the reason for failure." })).status, 200);
    let request = (await call("consultation/agent/poll", undefined, true)).body.request;
    assert.equal((await call("consultation/agent/reply", { job: request.job, generation: request.generation, result: { kind: "clarification", audience: "customer-or-support" } }, true)).status, 200);
    assert.equal((await call("consultation/retarget", {})).status, 200);
    request = (await call("consultation/agent/poll", undefined, true)).body.request;
    assert.equal((await call("consultation/agent/reply", { job: request.job, generation: request.generation, result: candidate }, true)).status, 200);
    assert.equal((await call("consultation/save", {})).status, 200);
    return (await call("consultation")).body.saved;
  };
  const draftBytes = async ({ state }) => {
    const directory = join(state, "emviz/drafts");
    const files = (await readdir(directory)).filter((file) => file.endsWith(".json"));
    assert.equal(files.length, 1);
    return readFile(join(directory, files[0]));
  };
  const open = async (fixture) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(fixture.connection.url);
    await page.locator(".react-flow__node").first().waitFor();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    const panel = page.getByRole("region", { name: "Subscription consultation" });
    await panel.getByRole("heading", { name: /^(Last saved draft|Proposed changes)$/ }).waitFor();
    await panel.getByText("Card declined", { exact: true }).waitFor();
    await panel.getByText("Later success", { exact: true }).waitFor();
    return { page, panel };
  };
  try {
    browser = await chromium.launch({ headless: true });
    let fixture = await create("success");
    const original = await readFile(fixture.filename);
    const saved = await makeDraft(fixture);
    const savedBytes = await draftBytes(fixture);
    let { page, panel } = await open(fixture);
    await panel.getByRole("button", { name: "Apply to YAML" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, "apply-before.png"), fullPage: true });
    const result = page.waitForResponse((response) => response.url().endsWith("/api/consultation/apply"));
    await panel.getByRole("button", { name: "Apply to YAML" }).click();
    assert.equal((await result).status(), 200);
    const applied = await readFile(fixture.filename);
    await writeFile(join(evidence, "canonical-before.yaml"), original);
    await writeFile(join(evidence, "canonical-after.yaml"), applied);
    await writeFile(join(evidence, "draft-before.json"), savedBytes);
    assert.notDeepEqual(applied, original);
    assert.deepEqual(applied.subarray(0, original.length), original);
    await panel.getByText("This draft is based on an earlier version of the YAML.").waitFor();
    await panel.getByText("Applied the two examples to YAML.").waitFor();
    await panel.getByText("Applied the two examples to YAML.").scrollIntoViewIfNeeded();
    assert.deepEqual(await draftBytes(fixture), savedBytes);
    assert.equal((await fixture.call("consultation/apply", { draftId: saved.draft.id, draftDigest: saved.draftDigest })).status, 409);
    assert.deepEqual(await readFile(fixture.filename), applied);
    await page.screenshot({ path: join(evidence, "apply-after.png"), fullPage: true });
    await page.close();
    await close(fixture);

    fixture = await create("stale");
    await makeDraft(fixture);
    const staleDraft = await draftBytes(fixture);
    ({ page, panel } = await open(fixture));
    const applyButton = panel.getByRole("button", { name: "Apply to YAML" });
    await applyButton.waitFor();
    await appendFile(fixture.filename, "\n# Independent edit before apply\n");
    const independent = await readFile(fixture.filename);
    const refusal = page.waitForResponse((response) => response.url().endsWith("/api/consultation/apply"));
    await applyButton.click();
    assert.equal((await refusal).status(), 409);
    await panel.getByRole("alert").getByText(/YAML changed/).waitFor();
    await panel.getByRole("button", { name: "Review saved draft again" }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "Apply to YAML" }).count(), 0);
    assert.deepEqual(await readFile(fixture.filename), independent);
    assert.deepEqual(await draftBytes(fixture), staleDraft);
    await writeFile(join(evidence, "canonical-independent-edit.yaml"), independent);
    await page.screenshot({ path: join(evidence, "apply-stale.png"), fullPage: true });
    await panel.getByRole("button", { name: "Review saved draft again" }).click();
    await panel.getByRole("button", { name: "Review saved draft again" }).waitFor({ state: "hidden" });
    await panel.getByRole("alert").getByText(/YAML changed/).waitFor({ state: "hidden", timeout: 5000 });
    await panel.getByText("This draft is based on an earlier version of the YAML.").waitFor();
    await page.close();
    await close(fixture);

    for (const change of ["draft", "yaml"]) {
      fixture = await create("recheck-" + change, "check");
      await makeDraft(fixture);
      const before = await readFile(fixture.filename);
      ({ page, panel } = await open(fixture));
      const response = page.waitForResponse((item) => item.url().endsWith("/api/consultation/apply"));
      await panel.getByRole("button", { name: "Apply to YAML" }).click();
      let timeout;
      try { await Promise.race([fixture.gate, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Missing final-check gate")), 10000); })]); }
      finally { clearTimeout(timeout); }
      let expected = before;
      if (change === "yaml") {
        await appendFile(fixture.filename, "\n# Changed before the final comparison\n");
        expected = await readFile(fixture.filename);
      } else {
        const directory = join(fixture.state, "emviz/drafts");
        const filename = join(directory, (await readdir(directory)).find((file) => file.endsWith(".json")));
        const stored = JSON.parse(await readFile(filename, "utf8"));
        stored.draft.cases[1].reviewNote = "Changed before the final comparison";
        await writeFile(filename, JSON.stringify(stored));
      }
      const changedDraft = await draftBytes(fixture);
      fixture.child.stdin.write("R");
      assert.equal((await response).status(), 409);
      assert.deepEqual(await readFile(fixture.filename), expected);
      assert.deepEqual(await draftBytes(fixture), changedDraft);
      await page.close();
      await close(fixture);
    }

    for (const phase of ["before", "after"]) {
      fixture = await create("kill-" + phase, phase);
      await makeDraft(fixture);
      const before = await readFile(fixture.filename);
      const draft = await draftBytes(fixture);
      ({ page, panel } = await open(fixture));
      await panel.getByRole("button", { name: "Apply to YAML" }).click();
      let timeout;
      try { await Promise.race([fixture.gate, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Missing apply gate")), 10000); })]); }
      finally { clearTimeout(timeout); }
      await close(fixture, true);
      const afterKill = await readFile(fixture.filename);
      const recoveredDraft = await draftBytes(fixture);
      assert.deepEqual(afterKill, phase === "before" ? before : applied);
      assert.deepEqual(recoveredDraft, draft);
      await writeFile(join(evidence, `canonical-kill-${phase}.yaml`), afterKill);
      await writeFile(join(evidence, `draft-kill-${phase}.json`), recoveredDraft);
      await page.close();
      const restarted = { ...fixture, ...(await start(fixture)) };
      const restored = (await restarted.call("consultation")).body.saved;
      assert.ok(restored);
      assert.equal(restored.basedOnOlderRevision, phase === "after");
      await close(restarted);
    }
    await writeFile(join(evidence, "apply-verification.json"), JSON.stringify({ applied: true, duplicateRejected: true, independentEditRejected: true, finalDraftChangeRejected: true, finalYamlChangeRejected: true, killBeforePreservedOriginal: true, killAfterPreservedCandidate: true, draftPreserved: true }, null, 2));
  } finally {
    if (browser) await browser.close();
    for (const child of processes) {
      if (child.exitCode === null && child.signalCode === null) { const exit = once(child, "exit"); child.kill("SIGKILL"); await exit; }
    }
    await rm(root, { recursive: true, force: true });
  }
});
