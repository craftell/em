import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { runConsultationAgent } from "./consultationAgent.js";
import { consultationHandler } from "./consultationHttp.js";
import { readSnapshot } from "./feedback.js";

const repository = fileURLToPath(new URL("../../..", import.meta.url));

// A static binary, because the Agent sandbox lets nothing else execute. It stands in for the model only.
const model = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc, char **argv) {
  if (argc == 2 && !strcmp(argv[1], "--version")) { puts("codex-cli 0.159.2"); return 0; }
  static char input[65536];
  size_t size = fread(input, 1, sizeof input - 1, stdin);
  input[size] = 0;
  if (!getenv("CODEX_REFRESH_TOKEN_URL_OVERRIDE")) puts("OK");
  else if (strstr(input, "ANSWER-PROSE")) puts("Sure, here is the answer.");
  else if (strstr(input, "ANSWER-OVERSIZED")) {
    fputs("{\\"kind\\":\\"", stdout);
    for (int i = 0; i < 40000; i++) putchar('a');
    puts("\\"}");
  }
  else if (strstr(input, "ANSWER-OTHER-SHAPE")) puts("{\\"kind\\":\\"proposal\\",\\"cases\\":[]}");
  else puts("{\\"kind\\":\\"clarification\\",\\"audience\\":\\"customer-or-support\\"}");
  return 0;
}
`;

type Act = "nothing" | "ask again" | "discard";
type Case = { answer: "usable" | "ANSWER-PROSE" | "ANSWER-OTHER-SHAPE" | "ANSWER-OVERSIZED"; act: Act; before: "reply" | "fail" };

const acts: Act[] = ["ask again", "discard"];
// Every point at which the user can act while the Agent still owes the server a request for one question.
const cases: Case[] = [
  { answer: "usable", act: "nothing", before: "reply" },
  ...acts.map((act): Case => ({ answer: "usable", act, before: "reply" })),
  ...(["ANSWER-PROSE", "ANSWER-OTHER-SHAPE", "ANSWER-OVERSIZED"] as const).flatMap((answer): Case[] => [
    { answer, act: "nothing", before: "reply" },
    ...acts.flatMap((act): Case[] => [{ answer, act, before: "reply" }, { answer, act, before: "fail" }])
  ])
];

// Intent (bug fix): a second question, a discard, or an unusable answer must not stop the shared consult-agent.
it.skipIf(process.platform !== "linux")("keeps the consultation Agent answering whatever it answers and whenever the user moves on", { timeout: 120_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consult-agent-run-"));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const codexHome = path.join(root, "codex");
  fs.mkdirSync(project);
  fs.mkdirSync(codexHome);
  fs.writeFileSync(path.join(codexHome, "auth.json"), '{"OPENAI_API_KEY":"fake-only"}');
  for (const item of [".event-modeling", "event-model"]) fs.cpSync(path.join(repository, item), path.join(project, item), { recursive: true });
  fs.writeFileSync(path.join(root, "model.c"), model);
  const executable = path.join(root, "model");
  execFileSync("cc", ["-static", path.join(root, "model.c"), "-o", executable]);

  const handler = consultationHandler(project, "test-token", path.join(root, "state"));
  let interrupt: { route: string; act: () => Promise<void> } | undefined;
  const replyStatuses: number[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/api/consultation/agent/reply") res.once("finish", () => replyStatuses.push(res.statusCode));
    const due = interrupt && req.url === interrupt.route ? interrupt : undefined;
    if (due) interrupt = undefined;
    void (async () => { await due?.act(); await handler(req, res); })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (route: string, body?: object) => {
    const response = await fetch(origin + route, {
      method: body ? "POST" : "GET",
      headers: { "X-Emviz-Token": "test-token", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    expect(response.status).toBe(200);
    return await response.json() as { active?: { pending: boolean; reply?: { kind: string } } };
  };
  const snapshot = readSnapshot(project);
  const node = snapshot.project.nodes.find((item) => item.type === "query" && item.label === "SubscriptionStatusForCustomerAccount");
  if (!node) throw new Error("The subscription status fixture is missing.");
  const start = () => call("/api/consultation/start", { nodeId: node.id, revision: snapshot.revision, field: "latestFailureReason" });
  const ask = (message: string) => call("/api/consultation/message", { message });

  vi.stubEnv("CODEX_HOME", codexHome);
  vi.stubEnv("EMVIZ_CONSULT_TOKEN", handler.agentToken);
  let stopped: unknown;
  const agent = runConsultationAgent(["--url", origin, "--project", project, "--agent", executable]).catch((error: unknown) => { stopped = error; });
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await agent;
    vi.unstubAllEnvs();
  });

  const replyKind = async () => await vi.waitFor(async () => {
    if (stopped) return "Agent stopped: " + String(stopped);
    const { active } = await call("/api/consultation");
    expect(active?.reply).toBeDefined();
    return active?.reply?.kind;
  }, { timeout: 15_000, interval: 50 });

  await start();
  for (const item of cases) {
    const name = `${item.answer}, ${item.act} before the ${item.before}`;
    replyStatuses.length = 0;
    let acted: Promise<void> | undefined;
    if (item.act !== "nothing") {
      let done = () => {};
      acted = new Promise<void>((resolve) => { done = resolve; });
      interrupt = {
        route: `/api/consultation/agent/${item.before}`,
        act: async () => {
          if (item.act === "discard") { await call("/api/consultation/discard", {}); await start(); }
          await ask("The next question.");
          done();
        }
      };
    }
    await ask(item.answer);
    if (acted) await Promise.race([acted, agent]);
    else {
      expect(await replyKind(), name).toBe(item.answer === "usable" ? "clarification" : "error");
      await ask("The next question.");
    }
    expect(await replyKind(), name).toBe("clarification");
    if (item.answer === "ANSWER-OVERSIZED") expect(replyStatuses, name).toEqual([413, 200]);
  }
});
