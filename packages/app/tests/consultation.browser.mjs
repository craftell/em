#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { holdFirstConsultationPoll } from "./consultation-polling.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(repo, "packages/cli/dist/index.js");
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";
const candidate = { kind: "proposal", cases: [
  { name: "Card declined", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }], then: "failure" },
  { name: "Later success", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }, { event: "PaymentCollected", checkoutSessionId: "C-17" }], then: "success" }
] };

test("a user saves, restores, reviews and discards the C-17 proposal without writing YAML", { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "emviz-consultation-browser-"));
  const project = join(root, "project");
  const state = join(root, "state");
  const evidence = resolve(process.env.EMVIZ_EVIDENCE_DIR ?? join(root, "evidence"));
  await mkdir(project);
  await mkdir(evidence, { recursive: true });
  await cp(join(repo, ".event-modeling"), join(project, ".event-modeling"), { recursive: true });
  await cp(join(repo, "event-model"), join(project, "event-model"), { recursive: true });
  const original = await readFile(join(project, source), "utf8");
  let executable = join(root, "mock-agent");
  await mkdir(join(root, "no-credentials"));
  await writeFile(join(root, "no-credentials", "auth.json"), '{"OPENAI_API_KEY":"fake-only"}');
  const mockSource = join(root, "mock-agent.c");
  const clarification = JSON.stringify({ kind: "clarification", audience: "customer-or-support" });
  await writeFile(mockSource, `#include <errno.h>\n#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <stdlib.h>\n#include <sys/wait.h>\n#include <unistd.h>\nint main(int argc, char **argv) {\n  if (argc == 2 && strcmp(argv[1], "--version") == 0) { puts("codex-cli 0.159.2"); return 0; }\n  if (!getenv("CODEX_REFRESH_TOKEN_URL_OVERRIDE")) { char preflight[128]; while (fread(preflight, 1, sizeof(preflight), stdin) > 0) {} puts("OK"); return 0; }\n  char input[16384] = {0}; fread(input, 1, sizeof(input)-1, stdin);\n  if (strstr(input, ${JSON.stringify(project)})) return 2;\n  if (open(${JSON.stringify(join(project, source))}, O_RDONLY) >= 0 || errno != EACCES) return 3;\n  if (open(${JSON.stringify(join(project, source))}, O_WRONLY | O_APPEND) >= 0 || errno != EACCES) return 4;\n  pid_t child = fork(); if (child == 0) { execl("/bin/sh", "sh", "-c", "true", (char *)0); _exit(errno); }\n  int status = 0; waitpid(child, &status, 0); if (!WIFEXITED(status) || WEXITSTATUS(status) != EACCES) return 5;\n  puts(strstr(input, "\\\"field\\\":\\\"latestFailureReason\\\"") ? ${JSON.stringify(clarification)} : ${JSON.stringify(JSON.stringify(candidate))});\n  return 0;\n}\n`);
  await promisify(execFile)("cc", ["-static", mockSource, "-o", executable]);
  let agent;
  let agentError = "";
  let server;
  let connection;
  let browser;
  let page;
  const start = async () => {
    const env = { ...process.env, XDG_STATE_HOME: state };
    server = spawn(process.execPath, [cli, "serve", project, "--host", "127.0.0.1"], { env, stdio: ["ignore", "pipe", "pipe"] });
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
    agent = spawn(process.execPath, [cli, "consult-agent", "--url", connection.url, "--project", project, "--agent", executable], { env: { ...process.env, CODEX_HOME: join(root, "no-credentials"), EMVIZ_CONSULT_TOKEN: connection.consultationToken }, stdio: ["ignore", "ignore", "pipe"] });
    agent.stderr.on("data", (chunk) => { agentError += chunk.toString(); });
  };
  const close = async (crash = false) => {
    if (agent && agent.exitCode === null && agent.signalCode === null) {
      const exitedAgent = once(agent, "exit");
      agent.kill("SIGTERM");
      await exitedAgent;
    }
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, "exit");
    if (crash) server.kill("SIGKILL");
    else {
      const response = await fetch(new URL("/api/feedback/close", connection.url), { method: "POST", headers: { "X-Emviz-Token": connection.token, "Content-Type": "application/json" }, body: "{}" });
      assert.equal(response.status, 200);
    }
    await exited;
  };
  const openAgent = async () => {
    await page.goto(connection.url);
    await page.locator(".react-flow__node").first().waitFor();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
  };
  const capture = async (name) => {
    await page.screenshot({ path: join(evidence, name + ".png"), fullPage: true });
    await writeFile(join(evidence, name + ".aria.txt"), await page.locator("body").ariaSnapshot());
  };
  try {
    await start();
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.clock.install();
    await page.goto(connection.url);
    await page.getByLabel("Search event model", { exact: true }).fill("SubscriptionStatusForCustomerAccount");
    await page.locator(".search-results").getByRole("button", { name: "SubscriptionStatusForCustomerAccount query", exact: true }).click();
    const details = page.getByRole("complementary", { name: "Node details" });
    await details.getByRole("button", { name: "latestFailureReason", exact: true }).click();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    const panel = page.getByRole("region", { name: "Subscription consultation" });
    await panel.getByRole("button", { name: "Start consultation" }).click();
    await page.getByLabel("Search event model", { exact: true }).fill("PaymentFailed");
    await page.locator(".search-results").getByRole("button", { name: "PaymentFailed event", exact: true }).click();
    await panel.getByText("Consulting", { exact: false }).waitFor();
    await panel.getByRole("button", { name: "Return to source" }).click();
    assert.equal(agent.kill("SIGSTOP"), true);
    try {
      await panel.getByLabel("Consultation message").fill("I want to show the reason for failure.");
      await panel.getByRole("button", { name: "Ask Agent" }).click();
      await panel.getByText("Waiting for the isolated Agent.").waitFor();
      const releasePoll = await holdFirstConsultationPoll(page, "/api/consultation");
      await panel.getByLabel("Consultation message").fill("I want customers to see the payment status.");
      const sent = page.waitForResponse((response) => response.url().endsWith("/api/consultation/message") && response.request().method() === "POST");
      await panel.getByRole("button", { name: "Ask Agent" }).focus();
      await page.keyboard.press("Enter");
      assert.equal((await sent).status(), 200);
      await panel.getByRole("button", { name: "Discard consultation" }).click();
      await panel.getByRole("button", { name: "Start consultation" }).waitFor();
      // Stop the next poll from hiding an old view before the check can see it.
      await page.clock.pauseAt(Date.now() + 60_000);
      await releasePoll();
      await assert.rejects(panel.getByText("Waiting for the isolated Agent.").waitFor({ timeout: 1000 }), { name: "TimeoutError" }, "A slow consultation read must not restore a discarded consultation.");
      await page.clock.resume();
      await panel.getByRole("button", { name: "Start consultation" }).click();
      await panel.getByLabel("Consultation message").fill("I want customers to see the payment status.");
      await panel.getByRole("button", { name: "Ask Agent" }).click();
      await panel.getByText("Waiting for the isolated Agent.").waitFor();
    } finally {
      agent.kill("SIGCONT");
    }
    await Promise.race([
      panel.getByText("Is this for customers, and should they see only whether payment succeeded?").waitFor(),
      panel.getByText("The isolated Agent could not answer. Check the Agent process and ask again.").waitFor().then(() => { throw new Error("The isolated Agent rejected the request."); })
    ]);
    await panel.getByRole("button", { name: "Use customer payment status" }).click();
    await panel.getByText("Card declined", { exact: true }).waitFor();
    await panel.getByText("Later success", { exact: true }).waitFor();
    await panel.getByRole("button", { name: "Save draft" }).click();
    await panel.getByText("Draft saved.").waitFor();
    assert.equal(await readFile(join(project, source), "utf8"), original);
    await panel.getByRole("heading", { name: "Proposed changes" }).scrollIntoViewIfNeeded();
    await capture("01-saved-review");
    await panel.locator("article").last().locator("pre").last().scrollIntoViewIfNeeded();
    await capture("01a-proposed-cases");
    await close();
    await start();
    await openAgent();
    await page.getByRole("heading", { name: "Last saved draft" }).waitFor();
    await capture("02-restored-after-close");
    await close(true);
    await start();
    await openAgent();
    await page.getByRole("heading", { name: "Last saved draft" }).waitFor();
    await appendFile(join(project, source), "\n# Independent edit\n");
    await page.getByText("This draft is based on an earlier version of the YAML.").waitFor({ timeout: 12000 });
    await capture("03-restored-older-version");
    await page.getByRole("button", { name: "Discard consultation" }).click();
    await page.getByRole("heading", { name: "Last saved draft" }).waitFor({ state: "hidden" });
    await close();
    await start();
    const loaded = page.waitForResponse((response) => response.url().endsWith("/api/consultation") && response.request().method() === "GET");
    await openAgent();
    await loaded;
    assert.equal(await page.getByRole("heading", { name: "Last saved draft" }).count(), 0);
    assert.equal(await readFile(join(project, source), "utf8"), original + "\n# Independent edit\n");
    assert.equal(agentError, "");
    await close();
    executable = join(root, "auth-error-agent");
    await writeFile(mockSource, '#include <stdio.h>\n#include <string.h>\nint main(int argc, char **argv) { if (argc == 2 && strcmp(argv[1], "--version") == 0) { puts("codex-cli 0.159.2"); return 0; } fputs("HTTP 401 Unauthorized test-only-diagnostic-detail\\n", stderr); return 1; }\n');
    await promisify(execFile)("cc", ["-static", mockSource, "-o", executable]);
    await start();
    await page.goto(connection.url);
    await page.getByLabel("Search event model", { exact: true }).fill("SubscriptionStatusForCustomerAccount");
    await page.locator(".search-results").getByRole("button", { name: "SubscriptionStatusForCustomerAccount query", exact: true }).click();
    await page.getByRole("complementary", { name: "Node details" }).getByRole("button", { name: "latestFailureReason", exact: true }).click();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await panel.getByRole("button", { name: "Start consultation" }).click();
    await panel.getByLabel("Consultation message").fill("I want to show the reason for failure.");
    await panel.getByRole("button", { name: "Ask Agent" }).click();
    await panel.getByText("Check your Codex sign-in and ask again.").waitFor();
    assert.equal((await page.locator("body").textContent()).includes("test-only-diagnostic-detail"), false);
    assert.equal(agentError.includes("test-only-diagnostic-detail"), false);
    await capture("04-authentication-error");
    await close();
    executable = join(root, "unsupported-version-agent");
    const unexpectedPreflight = join(root, "unexpected-preflight");
    await writeFile(mockSource, `#include <stdio.h>\n#include <string.h>\nint main(int argc, char **argv) { if (argc == 2 && strcmp(argv[1], "--version") == 0) { puts("codex-cli 0.159.3"); return 0; } FILE *f = fopen(${JSON.stringify(unexpectedPreflight)}, "w"); if (f) fclose(f); return 1; }\n`);
    await promisify(execFile)("cc", ["-static", mockSource, "-o", executable]);
    await start();
    await page.goto(connection.url);
    await page.getByLabel("Search event model", { exact: true }).fill("SubscriptionStatusForCustomerAccount");
    await page.locator(".search-results").getByRole("button", { name: "SubscriptionStatusForCustomerAccount query", exact: true }).click();
    await page.getByRole("complementary", { name: "Node details" }).getByRole("button", { name: "latestFailureReason", exact: true }).click();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await panel.getByRole("button", { name: "Start consultation" }).click();
    await panel.getByLabel("Consultation message").fill("I want to show the reason for failure.");
    await panel.getByRole("button", { name: "Ask Agent" }).click();
    await panel.getByText("This consultation requires Codex CLI 0.159.2.").waitFor();
    await assert.rejects(readFile(unexpectedPreflight), { code: "ENOENT" });
    await capture("05-unsupported-version");
    await writeFile(join(evidence, "verification.json"), JSON.stringify({ cleanCloseRestored: true, crashRestored: true, olderRevisionWarning: true, discardNotRestored: true, canonicalChangedOnlyByIndependentEdit: true, isolatedAgentDeniedReadWriteAndShell: true, authenticationFailureShownWithoutDiagnosticDetail: true, unsupportedVersionRejectedBeforePreflight: true }, null, 2));
  } catch (error) {
    if (page) await capture("failure").catch(() => {});
    if (agentError) console.error("Isolated Agent error:", agentError);
    throw error;
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null && server.signalCode === null) await close(true);
    await rm(root, { recursive: true, force: true });
  }
});
