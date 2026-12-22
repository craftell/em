import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { consultationHandler } from "./consultationHttp.js";
import { readSnapshot } from "./feedback.js";
import { canonicalYamlRevision, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";

const repository = fileURLToPath(new URL("../../..", import.meta.url));
const roots: string[] = [];
const servers: http.Server[] = [];
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consultation-http-"));
  roots.push(root);
  const project = path.join(root, "project");
  fs.mkdirSync(project);
  fs.cpSync(path.join(repository, ".event-modeling"), path.join(project, ".event-modeling"), { recursive: true });
  fs.cpSync(path.join(repository, "event-model"), path.join(project, "event-model"), { recursive: true });
  return { project, state: path.join(root, "state") };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); })));
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("keeps the canonical YAML unchanged until a reviewed draft is applied", async () => {
  const { project, state } = setup();
  const original = fs.readFileSync(path.join(project, source), "utf8");
  const snapshot = readSnapshot(project);
  const node = snapshot.project.nodes.find((item) => item.type === "query" && item.label === "SubscriptionStatusForCustomerAccount");
  if (!node) throw new Error("The subscription status fixture is missing.");
  const handler = consultationHandler(project, "test-token", state);
  const candidate = { kind: "proposal", cases: [
    { name: "Card declined", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }], then: "failure" },
    { name: "Later success", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }, { event: "PaymentCollected", checkoutSessionId: "C-17" }], then: "success" }
  ] };
  const server = http.createServer((req, res) => { void handler(req, res).then((handled) => { if (!handled) { res.statusCode = 404; res.end(); } }); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (route: string, body?: object, agent = false) => fetch(origin + route, {
    method: body ? "POST" : "GET",
    headers: { "X-Emviz-Token": agent ? handler.agentToken : "test-token", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  expect((await fetch(origin + "/api/consultation")).status).toBe(403);
  expect((await call("/api/consultation/start", { nodeId: node.id, revision: snapshot.revision, field: "latestFailureReason" })).status).toBe(200);
  await call("/api/consultation/message", { message: "I want to show the reason for failure." });
  expect((await call("/api/consultation/agent/poll")).status).toBe(403);
  expect((await call("/api/consultation", undefined, true)).status).toBe(403);
  const first = (await (await call("/api/consultation/agent/poll", undefined, true)).json()).request;
  expect((await call("/api/consultation/agent/reply", { job: first.job, generation: first.generation, result: { kind: "clarification", audience: "customer-or-support" } }, true)).status).toBe(200);
  expect((await (await call("/api/consultation")).json()).active.reply.text).toBe("Is this for customers, and should they see only whether payment succeeded?");
  await call("/api/consultation/retarget", {});
  const second = (await (await call("/api/consultation/agent/poll", undefined, true)).json()).request;
  expect((await call("/api/consultation/agent/reply", { job: second.job, generation: second.generation, result: candidate }, true)).status).toBe(200);
  const payload = await (await call("/api/consultation")).json();
  expect(payload.active.proposed.cases.map((item: { name: string }) => item.name)).toEqual(["Card declined", "Later success"]);
  expect((await call("/api/consultation/save", {})).status).toBe(200);
  await call("/api/consultation/message", { message: "Please check the customer payment status again." });
  const failed = (await (await call("/api/consultation/agent/poll", undefined, true)).json()).request;
  expect((await call("/api/consultation/agent/fail", { job: failed.job, generation: failed.generation }, true)).status).toBe(200);
  const afterFailure = await (await call("/api/consultation")).json();
  expect(afterFailure.active.reply.text).toBe("The isolated Agent could not answer. Check the Agent process and ask again.");
  expect(afterFailure.saved.draft.cases[1].name).toBe("Later success");
  await call("/api/consultation/message", { message: "Please check the customer payment status again." });
  const authFailure = (await (await call("/api/consultation/agent/poll", undefined, true)).json()).request;
  expect((await call("/api/consultation/agent/fail", { job: authFailure.job, generation: authFailure.generation, reason: "unexpected" }, true)).status).toBe(400);
  expect((await call("/api/consultation/agent/fail", { job: authFailure.job, generation: authFailure.generation, reason: "authentication", error: "test-only diagnostic detail" }, true)).status).toBe(200);
  const afterAuthFailure = await (await call("/api/consultation")).json();
  expect(afterAuthFailure.active.reply.text).toBe("Check your Codex sign-in and ask again.");
  expect(JSON.stringify(afterAuthFailure)).not.toContain("test-only diagnostic detail");
  await call("/api/consultation/message", { message: "Please check the customer payment status again." });
  const versionFailure = (await (await call("/api/consultation/agent/poll", undefined, true)).json()).request;
  expect((await call("/api/consultation/agent/fail", { job: versionFailure.job, generation: versionFailure.generation, reason: "unsupported-version" }, true)).status).toBe(200);
  expect((await (await call("/api/consultation")).json()).active.reply.text).toBe("This consultation requires Codex CLI 0.159.2.");
  expect((await call("/api/consultation/apply", {})).status).toBe(400);
  expect(fs.readFileSync(path.join(project, source), "utf8")).toBe(original);
  const restarted = consultationHandler(project, "test-token", state);
  const secondServer = http.createServer((req, res) => { void restarted(req, res); });
  servers.push(secondServer);
  await new Promise<void>((resolve) => secondServer.listen(0, "127.0.0.1", resolve));
  const restored = await fetch(`http://127.0.0.1:${(secondServer.address() as AddressInfo).port}/api/consultation`, { headers: { "X-Emviz-Token": "test-token" } });
  expect((await restored.json()).saved.draft.cases[1].name).toBe("Later success");
});

it("rejects a same-ID draft change after GET before applying, as requested", async () => {
  const { project, state } = setup();
  const store = new ConsultationDraftStore(project, state);
  const query = "SubscriptionStatusForCustomerAccount";
  const draft: ConsultationDraft = {
    version: 1, id: "subscription-c17", project: fs.realpathSync(project), sourcePath: source, query,
    basedOn: canonicalYamlRevision(readSnapshot(project).files),
    cases: [
      { name: "Card declined", before: "", after: `Given: PaymentCollectionRequested → PaymentFailed (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates failure` },
      { name: "Later success", before: "", after: `Given: PaymentCollectionRequested → PaymentFailed → PaymentCollected (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates success` }
    ]
  };
  store.save(draft);
  const handler = consultationHandler(project, "test-token", state);
  const server = http.createServer((req, res) => { void handler(req, res); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = () => fetch(origin + "/api/consultation", { headers: { "X-Emviz-Token": "test-token" } });
  const post = (token: string, body: object) => fetch(origin + "/api/consultation/apply", {
    method: "POST", headers: { "X-Emviz-Token": token, "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const reviewed = (await (await get()).json()).saved;
  expect(reviewed.applyAvailable).toBe(true);
  const before = fs.readFileSync(path.join(project, source));
  const updatedCase = { ...draft.cases[1], reviewNote: "Updated after review" };
  const changed: ConsultationDraft = { ...draft, cases: [draft.cases[0], updatedCase] };
  store.save(changed);
  const request = { draftId: reviewed.draft.id, draftDigest: reviewed.draftDigest };
  expect((await post(handler.agentToken, request)).status).toBe(403);
  expect((await post("test-token", request)).status).toBe(409);
  expect(fs.readFileSync(path.join(project, source))).toEqual(before);
  expect(store.load()).toEqual(changed);
  store.save(draft);
  expect((await post("test-token", request)).status).toBe(200);
  const after = fs.readFileSync(path.join(project, source));
  expect(after.subarray(0, before.length)).toEqual(before);
  expect((await post("test-token", request)).status).toBe(409);
  expect(fs.readFileSync(path.join(project, source))).toEqual(after);
});
