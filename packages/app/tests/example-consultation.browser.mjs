import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { holdFirstConsultationPoll } from "./consultation-polling.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(repo, "packages/cli/dist/index.js");
const slice = "event-model/features/cart/remove.slice.yaml";
const feature = "event-model/features/cart/cart.feature.yaml";
const scenario = "Remove one of two lines";
const files = {
  ".event-modeling/config.yaml": "paths:\n  features_dir: event-model/features\n",
  "event-model/events.yaml": "events:\n  ItemAdded:\n    fields: 'lineId: string'\n  ItemRemoved:\n    fields: 'lineId: string'\n",
  [slice]: `slice: Remove item
screen: { type: user, name: Cart, actors: [customer], executes: [RemoveItem] }
commands:
  - { name: RemoveItem, fields: 'lineId: string', produces: [ItemRemoved] }
gwt:
  - name: View cart
    given: [{ name: ItemAdded, type: event, fields: 'lineId: L1' }]
    when: [{ name: RemoveItem, type: command, fields: 'lineId: L1' }]
    then: [{ name: ItemRemoved, type: event, fields: 'lineId: L1' }]
  - name: Remove one of two lines
    description: Choose which cart line to remove.
    given:
      - { name: ItemAdded, type: event, fields: 'lineId: L1' }
      - { name: ItemAdded, type: event, fields: 'lineId: L2' }
    when: [{ name: RemoveItem, type: command, fields: 'lineId: L1' }]
    then: [{ name: ItemRemoved, type: event, fields: 'lineId: L1' }]
`,
  "event-model/features/cart/warehouse.slice.yaml": `slice: Manage warehouse
screen: { type: user, name: Warehouse, actors: [warehouse] }
`,
  [feature]: `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - { id: manage, name: Manage cart, slices: [${slice}, event-model/features/cart/warehouse.slice.yaml] }
timelines:
  - id: shopping
    name: Shopping
    steps:
      - { id: first, story: manage, slice: ${slice}, examples: [View cart, Remove one of two lines] }
      - { id: second, story: manage, slice: ${slice}, after: [first], examples: [View cart, Remove one of two lines], screen_state: { id: two, name: Two lines, values: { items: 2 } } }
`
};

for (const width of [1440, 390]) test(`approved Canvas consultation keeps a specific scenario and shows read-only drafts at ${width}px`, { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "emviz-example-browser-"));
  const project = join(root, "project");
  const state = join(root, "state");
  const evidence = resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(root, "evidence"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(project, name)), { recursive: true });
    await writeFile(join(project, name), content);
  }
  await mkdir(evidence, { recursive: true });
  let server;
  let connection;
  let browser;
  let page;
  let agent;
  let agentError = "";
  const start = async () => {
    server = spawn(process.execPath, [cli, "serve", project, "--host", "127.0.0.1"], { env: { ...process.env, XDG_STATE_HOME: state }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    connection = await new Promise((resolveReady, reject) => {
      server.once("error", reject);
      server.once("exit", (code) => reject(new Error("CLI exited before readiness: " + code)));
      server.stdout.on("data", (chunk) => {
        output += chunk.toString();
        for (const line of output.split("\n")) {
          try { const value = JSON.parse(line); if (value.url && value.token) resolveReady(value); } catch {}
        }
      });
    });
  };
  const close = async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, "exit");
    const response = await fetch(new URL("/api/feedback/close", connection.url), { method: "POST", headers: { "X-Emviz-Token": connection.token, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(response.status, 200);
    await exited;
  };
  const answer = async (result, previous) => {
    const headers = { "X-Emviz-Token": connection.consultationToken, "Content-Type": "application/json" };
    const poll = await fetch(new URL("/api/consultation/agent/poll?accepts=example", connection.url), { headers });
    const envelope = await poll.json();
    assert.equal(envelope.status, "request");
    assert.equal(envelope.request.example.name, scenario);
    assert.equal(envelope.request.example.description, "Choose which cart line to remove.");
    assert.equal(envelope.request.example.scene.state.name, "Two lines");
    assert.deepEqual(envelope.request.previous, previous);
    assert.equal(JSON.stringify(envelope.request).includes(project), false);
    const response = await fetch(new URL("/api/consultation/agent/reply", connection.url), { method: "POST", headers, body: JSON.stringify({ kind: "example", job: envelope.request.job, generation: envelope.request.generation, result }) });
    assert.deepEqual(await response.json(), { status: "accepted" });
  };
  const proposal = (value) => ({ kind: "proposal", text: "Use the selected line.", changes: [{ section: "when", index: 0, type: "command", name: "RemoveItem", field: "lineId", before: "L1", after: value }] });
  const capture = async (name) => {
    await page.screenshot({ path: join(evidence, `${name}-${width}.png`), fullPage: true });
    await writeFile(join(evidence, `${name}-${width}.aria.txt`), await page.locator("body").ariaSnapshot());
  };
  const showInPanel = async (locator) => {
    await locator.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const item = await locator.boundingBox();
    const content = await page.locator(".agent-content").boundingBox();
    assert.ok(item && content && item.y >= content.y && item.y + item.height <= content.y + content.height);
  };
  try {
    await start();
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 1000 } });
    await page.clock.install();
    await page.goto(connection.url);
    const timeline = page.getByLabel("Timeline", { exact: true });
    const timelineId = await timeline.locator("option").filter({ hasText: "Shopping" }).getAttribute("value");
    assert.ok(timelineId);
    await timeline.selectOption(timelineId);
    const summaries = page.locator(".em-node-gwt");
    await summaries.nth(1).waitFor();
    await summaries.nth(1).getByRole("button", { name: scenario, exact: true }).click();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    const panel = page.getByRole("region", { name: "Scenario consultation" });
    await panel.getByRole("button", { name: "Start scenario consultation" }).evaluate((button) => { button.click(); button.click(); });
    await panel.getByText("Consulting", { exact: false }).waitFor();
    assert.equal(await panel.getByRole("alert").count(), 0);
    await panel.getByRole("heading", { name: "Scenario at consultation start" }).waitFor({ timeout: 5000 });
    assert.equal(await panel.getByText("Your message, the scenario name and description, item names, types, positions and values, known field names, scene ID and screen state are sent to the model service through the isolated Agent. After a clarification, your next message also includes the previous message and the Agent's question. The scenario's source file path is not included automatically.", { exact: true }).count(), 1);
    const selectedLine = "      - { name: ItemAdded, type: event, fields: 'lineId: L1' }\n      - { name: ItemAdded, type: event, fields: 'lineId: L2' }";
    const changed = files[slice].replace(selectedLine, selectedLine.replace("lineId: L1", "lineId: L9"));
    assert.notEqual(changed, files[slice]);
    await writeFile(join(project, slice), changed);
    const earlyWarning = panel.getByText("This scenario changed.", { exact: false });
    await earlyWarning.waitFor({ timeout: 12000 });
    assert.doesNotMatch(await earlyWarning.innerText(), /comparison/);
    await panel.getByRole("heading", { name: "Scenario at consultation start" }).waitFor({ timeout: 5000 });
    await writeFile(join(project, slice), files[slice]);
    await earlyWarning.waitFor({ state: "hidden", timeout: 12000 });
    if (width === 390) {
      const area = await page.locator(".agent-content").boundingBox();
      assert.ok(area && area.height >= 140, "The scenario needs room to show the target and comparison at narrow widths.");
    }
    assert.match(await panel.innerText(), /second/);
    await summaries.nth(0).getByRole("button", { name: "View cart", exact: true }).click();
    await panel.getByRole("button", { name: "Return to scenario" }).click();
    assert.equal(await summaries.nth(1).getByRole("button", { name: scenario, exact: true }).getAttribute("aria-current"), "true");
    await panel.getByLabel("Message about this scenario").fill("Which line should be removed?");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    const waiting = panel.getByText("Waiting for the isolated Agent.", { exact: false });
    await waiting.waitFor();
    assert.match(await waiting.innerText(), /If the Agent started before emviz was updated, restart it with the current CLI\./);
    // The page stops polling once it reads a reply, so a poll must be held before the reply is sent.
    const releasePoll = await holdFirstConsultationPoll(page, "/api/consultation/example");
    await answer({ kind: "clarification", text: "Which line should be removed?" });
    await panel.getByLabel("Message about this scenario").fill("Which line remains if L2 is removed?");
    const sent = page.waitForResponse((response) => response.url().endsWith("/api/consultation/example/message") && response.request().method() === "POST");
    await panel.getByRole("button", { name: "Ask about scenario" }).focus();
    await page.keyboard.press("Enter");
    assert.equal((await sent).status(), 409);
    await panel.getByText("Which line should be removed?", { exact: true }).waitFor();
    // While the clock runs, the next poll hides a wrongly shown old view before the check can see it.
    await page.clock.pauseAt(Date.now() + 60_000);
    await releasePoll();
    await assert.rejects(waiting.waitFor({ timeout: 1000 }), { name: "TimeoutError" }, "A slow consultation read must not replace a newer view.");
    await page.clock.resume();
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("Waiting for the isolated Agent.", { exact: false }).waitFor();
    await answer({ kind: "reply", text: "Line L1 remains." }, { question: "Which line should be removed?", clarification: "Which line should be removed?" });
    await panel.getByText("Line L1 remains.", { exact: true }).waitFor();
    await panel.getByLabel("Message about this scenario").fill("Remove one of the cart lines.");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("Waiting for the isolated Agent.", { exact: false }).waitFor();
    await answer({ kind: "clarification", text: "Which line should be removed?" });
    await panel.getByText("Which line should be removed?", { exact: true }).waitFor();
    await panel.getByLabel("Message about this scenario").fill("L2");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("Waiting for the isolated Agent.", { exact: false }).waitFor();
    await answer(proposal("L2"), { question: "Remove one of the cart lines.", clarification: "Which line should be removed?" });
    await panel.getByRole("heading", { name: "Proposed changes" }).waitFor();
    assert.match(await panel.locator("[data-change]").innerText(), /lineId: "L1" → "L2"/);
    await panel.getByRole("button", { name: "Save scenario draft" }).click();
    await panel.getByText("Draft saved.", { exact: true }).waitFor();
    await panel.getByLabel("Message about this scenario").fill("Which cart line would remain?");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("Waiting for the isolated Agent.", { exact: false }).waitFor();
    await panel.getByRole("heading", { name: "Last saved draft" }).waitFor({ timeout: 5000 });
    assert.match(await panel.locator("[data-change]").innerText(), /lineId: "L1" → "L2"/);
    await answer({ kind: "reply", text: "The other line would remain." });
    await panel.getByText("The other line would remain.", { exact: true }).waitFor();
    await panel.getByRole("heading", { name: "Last saved draft" }).waitFor({ timeout: 5000 });
    assert.match(await panel.locator("[data-change]").innerText(), /lineId: "L1" → "L2"/);
    assert.equal(await readFile(join(project, slice), "utf8"), files[slice]);
    await showInPanel(panel.getByText("Consulting", { exact: false }));
    await capture("01-target");
    await showInPanel(panel.locator("[data-change]"));
    await capture("01-saved-proposal");
    await panel.getByLabel("Message about this scenario").fill("Remove line L3 instead.");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("Waiting for the isolated Agent.", { exact: false }).waitFor();
    await answer(proposal("L3"));
    await panel.getByText("A previous draft is saved.", { exact: true }).waitFor();
    await panel.getByRole("button", { name: "Save scenario draft" }).click();
    await panel.getByText("Draft saved.", { exact: true }).waitFor();
    await close();
    await start();
    await page.goto(connection.url);
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await page.getByRole("heading", { name: "Last saved draft" }).waitFor();
    assert.match(await page.locator("[data-change]").innerText(), /lineId: "L1" → "L3"/);
    const elsewhere = files[slice].replace("lineId: L1", "lineId: L9");
    assert.notEqual(elsewhere, files[slice]);
    await writeFile(join(project, slice), elsewhere);
    await page.getByText("The model changed elsewhere. This scenario is unchanged.", { exact: true }).waitFor({ timeout: 12000 });
    await writeFile(join(project, slice), changed);
    const warning = page.getByText("This scenario changed.", { exact: false });
    await warning.waitFor({ timeout: 12000 });
    await showInPanel(warning);
    await capture("02-target-changed");
    await page.getByRole("button", { name: "Discard scenario consultation" }).click();
    await page.getByRole("heading", { name: "Last saved draft" }).waitFor({ state: "hidden" });
    assert.equal(await readFile(join(project, slice), "utf8"), changed);
    await timeline.selectOption("");
    await page.locator(".em-node-gwt").first().getByRole("button", { name: scenario, exact: true }).click();
    await panel.getByRole("button", { name: "Start scenario consultation" }).click();
    await panel.getByText("Consulting", { exact: false }).waitFor();
    await timeline.selectOption(timelineId);
    await panel.getByRole("button", { name: "Return to scenario" }).click();
    await page.waitForFunction(() => document.querySelector('select[aria-label="Timeline"]')?.value === "");
    assert.equal(await timeline.inputValue(), "");
    await page.locator(".em-node-gwt").first().getByRole("button", { name: scenario, exact: true }).waitFor();
    assert.equal(await page.locator(".em-node-gwt").first().getByRole("button", { name: scenario, exact: true }).getAttribute("aria-current"), "true");
    await page.locator(".actor-filter summary").click();
    await page.getByLabel("warehouse", { exact: true }).check();
    await page.locator(".actor-filter summary").click();
    await panel.getByRole("button", { name: "Return to scenario" }).click();
    await page.getByText("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.").waitFor();
    await page.locator(".actor-filter summary").click();
    await page.getByLabel("warehouse", { exact: true }).uncheck();
    await page.locator(".actor-filter summary").click();
    await panel.getByRole("button", { name: "Return to scenario" }).click();
    await page.locator(".em-node-gwt").first().getByRole("button", { name: scenario, exact: true }).waitFor();
    assert.equal(await page.locator(".em-node-gwt").first().getByRole("button", { name: scenario, exact: true }).getAttribute("aria-current"), "true");
    assert.equal(await page.getByText("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.").count(), 0);

    const agentSource = join(root, "mock-agent.c");
    const executable = join(root, "mock-agent");
    const codexHome = join(root, "stand-in-codex");
    await mkdir(codexHome);
    await writeFile(join(codexHome, "auth.json"), '{"OPENAI_API_KEY":"fake-only"}');
    await writeFile(agentSource, `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(int argc, char **argv) {\n  if (argc == 2 && !strcmp(argv[1], "--version")) { puts("codex-cli 0.159.2"); return 0; }\n  char input[16384] = {0}; fread(input, 1, sizeof(input)-1, stdin);\n  if (!getenv("CODEX_REFRESH_TOKEN_URL_OVERRIDE")) { puts("OK"); return 0; }\n  if (strstr(input, "oversized example")) { fputs("{\\\"kind\\\":\\\"proposal\\\",\\\"changes\\\":[", stdout); for (int i=0; i<1600; i++) { if (i) putchar(','); fputs("1e20", stdout); } puts("]}"); }\n  else puts("{\\\"kind\\\":\\\"reply\\\",\\\"text\\\":\\\"The next consultation works.\\\"}");\n  return 0;\n}\n`);
    await promisify(execFile)("cc", ["-static", agentSource, "-o", executable]);
    agent = spawn(process.execPath, [cli, "consult-agent", "--url", connection.url, "--project", project, "--agent", executable], { env: { ...process.env, CODEX_HOME: codexHome, EMVIZ_CONSULT_TOKEN: connection.consultationToken }, stdio: ["ignore", "ignore", "pipe"] });
    agent.stderr.on("data", (chunk) => { agentError += chunk.toString(); });
    await panel.getByLabel("Message about this scenario").fill("oversized example");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("The answer did not match this scenario", { exact: false }).waitFor({ timeout: 12000 });
    await panel.getByLabel("Message about this scenario").fill("What happens next?");
    await panel.getByRole("button", { name: "Ask about scenario" }).click();
    await panel.getByText("The next consultation works.", { exact: true }).waitFor({ timeout: 12000 });
    assert.equal(agent.exitCode, null);
  } catch (error) {
    if (page) await capture("failure").catch(() => {});
    if (agentError) console.error(agentError);
    throw error;
  } finally {
    if (agent && agent.exitCode === null && agent.signalCode === null) { const exited = once(agent, "exit"); agent.kill("SIGTERM"); await exited; }
    if (browser) await browser.close();
    await close();
    await rm(root, { recursive: true, force: true });
  }
});
