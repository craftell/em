import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles, type EventModelProject } from "@emviz/parser";
import { consultationHandler } from "./consultationHttp.js";
import { applyConsultation } from "./consultationApply.js";
import { canonicalYamlRevision, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";
import { ExampleConsultation, type ExampleJob } from "./exampleConsultation.js";
import { contextDigest, freshness, readOutcome, resolveExample, type ExampleRef } from "./exampleTarget.js";
import { readSnapshot } from "./feedback.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const payment = "event-model/features/checkout/payment.slice.yaml", status = "event-model/features/checkout/status.slice.yaml", cart = "event-model/features/cart/remove.slice.yaml", feature = "event-model/features/checkout/checkout.feature.yaml";
const base: Record<string, string> = {
  ".event-modeling/config.yaml": "paths:\n  features_dir: event-model/features\n",
  "event-model/events.yaml": read("event-model/events.yaml") + "\n  ItemAdded:\n    fields: |\n      lineId: string\n      sku: string\n  ItemRemoved:\n    fields: 'lineId: string'\n",
  [payment]: read("event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml"),
  [status]: read("packages/cli/test-fixtures/consultation-apply/existing.slice.yaml"),
  [cart]: `slice: Remove item
screen: { type: user, name: Cart, executes: [RemoveItem] }
commands:
  - { name: RemoveItem, fields: 'lineId: string', produces: [ItemRemoved] }
gwt:
  - name: Remove one of two lines
    given:
      - { name: ItemAdded, type: event, fields: "lineId: L1" }
      - { name: ItemAdded, type: event, fields: "lineId: L2" }
    when:
      - { name: RemoveItem, type: command, fields: "lineId: L1" }
    then:
      - { name: ItemRemoved, type: event, fields: "lineId: L1" }
      - { name: CartError, type: error }
  - name: Other
    given: []
    when: [{ name: RemoveItem, type: command }]
    then: [{ name: ItemRemoved, type: event }]
`,
  [feature]: `kind: feature
id: checkout
schema_version: 1
name: Checkout
stories:
  - { id: pay, name: Pay, slices: [${payment}] }
  - { id: read, name: Read, slices: [${status}] }
  - { id: both, name: Both, slices: [${payment}, ${status}] }
  - { id: cart, name: Cart, slices: [${cart}] }
timelines:
  - id: lifecycle
    name: Lifecycle
    steps:
      - { id: decline, story: pay, slice: ${payment}, examples: [Card declined] }
      - { id: retry, story: pay, slice: ${payment}, after: [decline] }
      - { id: hidden, story: pay, slice: ${payment}, after: [retry], examples: [] }
      - { id: status, story: read, slice: ${status}, after: [hidden], examples: [Card declined] }
      - { id: remove, story: cart, slice: ${cart}, after: [status], screen_state: { id: two, name: Two lines, values: { items: 2 } } }
  - id: mixed
    name: Mixed
    steps:
      - { id: whole, story: both }
      - { id: one, story: cart, slice: ${cart}, after: [whole] }
`
};
type Loaded = { project: EventModelProject; revision: string };
const load = (files: Record<string, string>): Loaded => { const map = new Map(Object.entries(files)); return { project: loadEventModelProjectFromFiles([...map].map(([name, content]) => ({ path: name, content })), { root: "/m" }), revision: canonicalYamlRevision(map) }; };
const now = load(base);
const scene = (step: string, timeline = "lifecycle") => JSON.stringify(["checkout", timeline, step]);
const removeRef: ExampleRef = { occurrenceId: scene("remove"), sourcePath: cart, name: "Remove one of two lines" };
const context = (ref: ExampleRef, at = now) => { const result = resolveExample(at.project, ref); if (result.status === "broken") throw new Error(result.reason); return result; };
const change = (section: string, index: number, type: string, name: string, field: string, before: unknown, after: unknown) => ({ section, index, type, name, field, ...(before === undefined ? {} : { before }), after });
const proposal = (...changes: unknown[]) => ({ kind: "proposal", text: "because", changes });
const l2 = proposal(change("when", 0, "command", "RemoveItem", "lineId", "L1", "L2"));

describe("target", () => {
  it("same-named scenarios stay apart, also inside one occurrence", () => {
    expect(now.project.modelIssues).toEqual([]);
    const pay = context({ occurrenceId: scene("decline"), sourcePath: payment, name: "Card declined" });
    expect(pay.alsoShownIn).toEqual([scene("retry"), scene("whole", "mixed")]);
    const whole = scene("whole", "mixed");
    expect(contextDigest(context({ occurrenceId: whole, sourcePath: payment, name: "Card declined" }).context)).not.toBe(contextDigest(context({ occurrenceId: whole, sourcePath: status, name: "Card declined" }).context));
  });
  it.each([
    [{ occurrenceId: scene("hidden"), sourcePath: payment, name: "Card declined" }, "not-shown-in-scene"],
    [{ occurrenceId: scene("decline"), sourcePath: status, name: "Card declined" }, "not-shown-in-scene"],
    [{ occurrenceId: scene("gone"), sourcePath: payment, name: "Card declined" }, "scene-not-found"],
    [{ occurrenceId: null, sourcePath: payment, name: "Nope" }, "unknown-scenario"]
  ])("refuses %j", (ref, reason) => { expect(resolveExample(now.project, ref)).toEqual({ status: "broken", reason }); });
});

describe("freshness", () => {
  const basedOn = { model: now.revision, target: contextDigest(context(removeRef).context), definitions: contextDigest(context(removeRef).definitions) };
  const edit = (name: string, from: string, to: string) => { const next = { ...base, [name]: base[name].replace(from, to) }; if (next[name] === base[name]) throw new Error("edit did not match"); return load(next); };
  it.each([
    ["no edit", (): Loaded => now, { state: "current" }],
    ["comment elsewhere", () => load({ ...base, [payment]: base[payment] + "# note\n" }), { state: "changed-elsewhere" }],
    ["other scenario in the file", () => edit(cart, "- name: Other", "- name: Different"), { state: "changed-elsewhere" }],
    ["target value", () => edit(cart, `type: command, fields: "lineId: L1"`, `type: command, fields: "lineId: L9"`), { state: "target-changed" }],
    ["inserted Given", () => edit(cart, "    given:\n", `    given:\n      - { name: ItemAdded, type: event, fields: "lineId: L0" }\n`), { state: "target-changed" }],
    ["event field renamed", () => edit("event-model/events.yaml", "fields: 'lineId: string'", "fields: 'line: string'"), { state: "target-changed" }],
    ["screen state", () => edit(feature, "items: 2", "items: 3"), { state: "target-changed" }],
    ["renamed", () => edit(cart, "Remove one of two lines", "Remove a line"), { state: "target-missing", reason: "unknown-scenario" }],
    ["duplicated", () => edit(cart, "- name: Other", "- name: Remove one of two lines"), { state: "target-missing", reason: "ambiguous-scenario" }],
    ["step renamed", () => edit(feature, "id: remove", "id: removed"), { state: "target-missing", reason: "scene-not-found" }],
    ["hidden by examples", () => edit(feature, "after: [status],", "after: [status], examples: [Other],"), { state: "target-missing", reason: "not-shown-in-scene" }],
    ["unreadable", (): Loaded | undefined => undefined, { state: "unreadable" }]
  ] as const)("%s", (_name, next, expected) => { expect(freshness(basedOn, removeRef, next())).toEqual(expected); });
});

it("accepts only exactly addressed places in every bounded combination", () => {
  const target = context(removeRef).context;
  let accepted = 0;
  const valid = new Set([
    ["given", 0, "event", "ItemAdded", "lineId", "L1"],
    ["given", 0, "event", "ItemAdded", "sku", undefined],
    ["given", 1, "event", "ItemAdded", "lineId", "L2"],
    ["given", 1, "event", "ItemAdded", "sku", undefined],
    ["when", 0, "command", "RemoveItem", "lineId", "L1"],
    ["then", 0, "event", "ItemRemoved", "lineId", "L1"]
  ].map((entry) => JSON.stringify(entry)));
  for (const section of ["given", "when", "then", "other"]) for (const index of [-1, 0, 1, 2]) for (const type of ["event", "command", "error"]) for (const name of ["ItemAdded", "RemoveItem", "ItemRemoved", "CartError"]) for (const field of ["lineId", "sku", "missing"]) for (const before of ["L1", "L2", undefined]) {
    const wanted = valid.has(JSON.stringify([section, index, type, name, field, before]));
    const outcome = readOutcome(target, proposal(change(section, index, type, name, field, before, "L3")));
    expect(outcome.kind === "proposal").toBe(wanted);
    if (outcome.kind === "proposal") { accepted++; expect(outcome.changes).toEqual([change(section, index, type, name, field, before, "L3")]); }
  }
  expect(accepted).toBe(6);
});

describe("session", () => {
  let dir: string, project: string, state: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-example-")); project = path.join(dir, "project"); state = path.join(dir, "state");
    for (const [name, content] of Object.entries(base)) { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), content); }
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const yaml = () => canonicalYamlRevision(readSnapshot(project).files);

  // Intent: .agents/skills/verify-emviz/features/scenario-consultation.md. The scenario stays pinned, answers never edit YAML, and a draft can be saved and discarded.
  it.each([0, 1, 2])("every short sequence in shard %i keeps the pinned target and YAML, and only the current job can answer", (shard) => {
    const before = yaml(), revision = readSnapshot(project).revision;
    const actions = ["ask", "poll", "answer", "stale", "bad", "fail", "save", "discard", "start-other"] as const;
    let sequences = 0, proposals = 0, expired = 0;
    const visit = (sequence: (typeof actions)[number][]) => {
      const directory = path.join(state, `shard-${shard}`, String(sequences++));
      const session = new ExampleConsultation(project, directory);
      session.start(removeRef, revision);
      let job: ExampleJob | undefined, old: ExampleJob | undefined, live = true, asked = false, settled = false, saved = false, showing = false;
      let acted = true;
      for (const action of sequence) {
        acted = true;
        if (action === "ask") { if (live) { session.ask("q"); old = job ?? old; job = undefined; asked = true; settled = false; showing = false; } else expect(() => session.ask("q")).toThrow(); }
        else if (action === "poll") { const next = session.poll(); expect(Boolean(next)).toBe(live && asked && !settled); if (next) { expect(next.example.name).toBe(removeRef.name); job = next; } }
        else if (action === "answer" && job) { const open = live && !settled; const result = session.settle(job.job, job.generation, l2); expect(result).toBe(open ? "accepted" : "expired"); if (open) { settled = true; showing = true; proposals++; } else expired++; }
        else if (action === "stale" && old) { const view = JSON.stringify(session.view()); expect(session.settle(old.job, old.generation, l2)).toBe("expired"); expect(session.fail(old.job, old.generation, "other")).toBe("expired"); expect(JSON.stringify(session.view())).toBe(view); expired++; }
        else if (action === "bad" && job && live && !settled) { expect(session.settle(job.job, job.generation, null)).toBe("rejected"); settled = true; }
        else if (action === "fail" && job && live && !settled) { expect(session.fail(job.job, job.generation, "other")).toBe("accepted"); settled = true; }
        else if (action === "save") { if (live && showing) { session.save(); saved = true; } else expect(() => session.save()).toThrow(); }
        else if (action === "discard") { session.discard(); live = false; saved = false; showing = false; old = job ?? old; }
        else if (action === "start-other" && (live || saved)) expect(() => session.start({ occurrenceId: scene("decline"), sourcePath: payment, name: "Card declined" }, revision)).toThrow("Discard");
        else acted = false;
      }
      if (!acted) return false;
      const view = session.view();
      expect(Boolean(view.active)).toBe(live); if (view.active) expect(view.active.ref).toEqual(removeRef);
      expect(view.active?.result?.kind === "proposal").toBe(live && showing);
      expect(Boolean(view.saved)).toBe(saved);
      return true;
    };
    // Every shorter prefix is its own sequence, so checking the view once at the end still covers each intermediate state.
    // An action with nothing to act on makes no call. Sequences that continue after it repeat the calls of a shorter one, so they are skipped.
    const mine = actions.filter((_, index) => index % 3 === shard);
    visit(["ask", "poll"]);
    for (const a of mine) if (visit(["ask", "poll", a])) for (const b of actions) if (visit(["ask", "poll", a, b])) for (const c of actions) visit(["ask", "poll", a, b, c]);
    expect(yaml()).toBe(before);
    console.log("sequences", { sequences, proposals, expired });
    expect(proposals).toBeGreaterThan(0); expect(expired).toBeGreaterThan(0);
  }, 40000);

  it("carries only the preceding clarification exchange when the user gives a short answer", () => {
    const session = new ExampleConsultation(project, path.join(state, "clarification"));
    const before = yaml();
    session.start(removeRef, readSnapshot(project).revision);
    session.ask("Remove one of the cart lines.");
    const first = session.poll()!;
    expect(first.previous).toBeUndefined();
    expect(session.settle(first.job, first.generation, { kind: "clarification", text: "Which line should be removed?" })).toBe("accepted");
    session.ask("L2");
    const second = session.poll()!;
    expect(second.question).toBe("L2");
    expect(second.previous).toEqual({ question: "Remove one of the cart lines.", clarification: "Which line should be removed?" });
    expect(session.settle(second.job, second.generation, { kind: "clarification", text: "Remove it entirely?" })).toBe("accepted");
    session.ask("Yes");
    const third = session.poll()!;
    expect(third.previous).toEqual({ question: "L2", clarification: "Remove it entirely?" });
    expect(session.settle(third.job, third.generation, l2)).toBe("accepted");
    session.ask("Why?");
    const fourth = session.poll()!;
    expect(fourth.previous).toBeUndefined();
    expect(session.settle(fourth.job, fourth.generation, { kind: "reply", text: "The other line remains." })).toBe("accepted");
    session.ask("Explain again.");
    expect(session.poll()!.previous).toBeUndefined();
    expect(yaml()).toBe(before);
  });

  it.each([
    ["clarification", { kind: "clarification", text: "Which line?" }, { question: "Remove a cart line.", clarification: "Which line?" }],
    ["reply", { kind: "reply", text: "Two lines are present." }, undefined],
    ["unsupported", { kind: "unsupported" }, undefined],
    ["invalid", null, undefined],
    ["failure", undefined, undefined],
    ["pending", undefined, undefined]
  ])("only includes a previous exchange after %s", (label, answer, expected) => {
    const session = new ExampleConsultation(project, path.join(state, `previous-${label}`));
    session.start(removeRef, readSnapshot(project).revision);
    session.ask("Remove a cart line.");
    const job = session.poll()!;
    if (label === "failure") expect(session.fail(job.job, job.generation, "other")).toBe("accepted");
    else if (label !== "pending") expect(session.settle(job.job, job.generation, answer)).toBe(label === "invalid" ? "rejected" : "accepted");
    session.ask("L2");
    expect(session.poll()!.previous).toEqual(expected);
  });

  it("restores the draft after a restart and still shows it when the target is gone", () => {
    const directory = path.join(state, "restart"), revision = readSnapshot(project).revision;
    const first = new ExampleConsultation(project, directory);
    first.start(removeRef, revision); first.ask("q"); const job = first.poll()!; first.settle(job.job, job.generation, l2); first.save();
    const file = path.join(project, cart);
    try {
      fs.writeFileSync(file, base[cart].replace("Remove one of two lines", "Renamed"));
      const again = new ExampleConsultation(project, directory).view();
      expect(again.saved).toMatchObject({ changes: l2.changes, freshness: { state: "target-missing", reason: "unknown-scenario" } });
      expect(() => first.ask("more")).toThrow("changed");
    } finally { fs.writeFileSync(file, base[cart]); }
  });

  it("keeps the reviewed version short after a proposal with a long escaped prior value", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-long-scenario-"));
    try {
      const large = "\\".repeat(7800);
      const modified = base[cart].replace('fields: "lineId: L1"', `fields: ${JSON.stringify(`lineId: ${JSON.stringify(large)}`)}`);
      for (const [name, content] of Object.entries({ ...base, [cart]: modified })) {
        fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
        fs.writeFileSync(path.join(folder, name), content);
      }
      const session = new ExampleConsultation(folder, path.join(state, "long"));
      session.start(removeRef, readSnapshot(folder).revision);
      session.ask("Change the line identifier.");
      const job = session.poll()!;
      const candidate = proposal(change("given", 0, "event", "ItemAdded", "lineId", large, "L2"));
      expect(Buffer.byteLength(JSON.stringify(candidate))).toBeLessThan(16384);
      expect(session.settle(job.job, job.generation, candidate)).toBe("accepted");
      expect(session.view().version).toMatch(/^[0-9a-f]{64}$/);
      expect(Buffer.byteLength(JSON.stringify({ version: session.view().version, message: "a".repeat(2000) }))).toBeLessThan(32768);
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  });

  it("a scenario draft cannot reach the subscription apply path", () => {
    const directory = path.join(state, "isolation");
    const example = new ExampleConsultation(project, directory);
    example.start(removeRef, readSnapshot(project).revision);
    example.ask("Change the removed line to L2.");
    const job = example.poll()!;
    expect(example.settle(job.job, job.generation, l2)).toBe("accepted");
    example.save();
    expect(example.view().saved?.changes).toEqual(l2.changes);
    const store = new ConsultationDraftStore(project, directory);
    expect(store.load()).toBeUndefined();
    expect(() => applyConsultation(project, store, "x", "0".repeat(64))).toThrow("The draft changed");
    // @ts-expect-error A scenario draft store is not a subscription draft store.
    const wrong: Parameters<typeof applyConsultation>[1] = (example as unknown as { store: import("./consultationDraft.js").DraftFile<import("./exampleConsultation.js").ExampleDraft> }).store;
    void wrong;
  });
});

it("HTTP: both consultations coexist and an old Agent never receives a scenario job", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-example-http-")), project = path.join(dir, "project"), state = path.join(dir, "state");
  for (const name of [".event-modeling", "event-model"]) fs.cpSync(path.join(root, name), path.join(project, name), { recursive: true });
  const handler = consultationHandler(project, "t", state);
  const server = http.createServer((req, res) => { void handler(req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/consultation`;
  const call = async (route: string, body?: object, agent = false) => { const response = await fetch(origin + route, { method: body ? "POST" : "GET", headers: { "X-Emviz-Token": agent ? handler.agentToken : "t", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
  try {
    const store = new ConsultationDraftStore(project, state);
    const snapshot = readSnapshot(project), realProject = fs.realpathSync(project);
    const draft: ConsultationDraft = { version: 1, id: "d", project: realProject, sourcePath: "x", query: "q", basedOn: "r", cases: [{ name: "a", before: "", after: "" }, { name: "b", before: "", after: "" }] };
    store.save(draft);
    const subscriptionBefore = (await call("")).body;
    const query = snapshot.project.nodes.find((node) => node.label === "SubscriptionStatusForCustomerAccount")!;
    expect((await call("/start", { nodeId: query.id, revision: snapshot.revision, field: "latestFailureReason" })).status).toBe(409);
    const sourcePath = "event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml";
    const started = await call("/example/start", { occurrenceId: null, sourcePath, name: "Card declined", revision: snapshot.revision });
    expect(started.status).toBe(200);
    expect(started.body.version).toMatch(/^[0-9a-f]{64}$/);
    expect((await call("/example/message", { message: "Show why it failed", version: started.body.version })).status).toBe(200);
    expect((await call("/agent/poll", undefined, true)).body.status).toBe("timeout");
    const job = (await call("/agent/poll?accepts=example", undefined, true)).body.request;
    expect(JSON.stringify(job)).not.toContain(sourcePath); expect(JSON.stringify(job)).not.toContain(realProject);
    const reply = (result: unknown, target = job) => call("/agent/reply", { kind: "example", job: target.job, generation: target.generation, result }, true);
    expect((await call("/agent/unknown", { kind: "example", job: job.job, generation: job.generation }, true)).status).toBe(404);
    expect((await call("/agent/fail", { kind: "example", job: job.job, generation: job.generation, reason: "unexpected" }, true)).status).toBe(400);
    expect(await reply(null)).toEqual({ status: 200, body: { status: "rejected" } });
    expect(await reply(null)).toEqual({ status: 200, body: { status: "expired" } });
    expect((await call("/example/message", { message: "unseen answer", version: started.body.version })).status).toBe(409);
    const reviewed = (await call("/example")).body;
    await call("/example/message", { message: "again", version: reviewed.version });
    const next = (await call("/agent/poll?accepts=example", undefined, true)).body.request;
    expect((await reply(proposal(change("then", 0, "event", "PaymentFailed", "reason", undefined, "card_declined")), next)).body).toEqual({ status: "accepted" });
    const proposed = (await call("/example")).body;
    expect((await call("/example/save", { version: proposed.version })).status).toBe(200);
    expect((await call("/example/discard", { version: started.body.version })).status).toBe(409);
    const savedVersion = (await call("/example")).body.version;
    expect((await call("/example/discard", { version: savedVersion })).status).toBe(200);
    const replacement = await call("/example/start", { occurrenceId: null, sourcePath: "event-model/features/subscription-checkout/start-subscription/start-subscription.slice.yaml", name: "Already subscribed", revision: snapshot.revision });
    expect(replacement.status).toBe(200);
    for (const route of ["message", "save", "discard"]) {
      expect((await call(`/example/${route}`, { version: savedVersion, message: "Change this example" })).status).toBe(409);
    }
    expect((await call("/agent/poll?accepts=example", undefined, true)).body.status).toBe("timeout");
    expect((await call("/example/message", { version: replacement.body.version, message: "Use the active plan." })).status).toBe(200);
    const otherJob = (await call("/agent/poll?accepts=example", undefined, true)).body.request;
    const otherProposal = proposal(change("given", 0, "query", "CustomerAccountForSubscriptionCheckout", "activePlanId", undefined, "plan-annual"));
    expect((await reply(otherProposal, otherJob)).body).toEqual({ status: "accepted" });
    const otherVersion = (await call("/example")).body.version;
    expect((await call("/example/save", { version: savedVersion })).status).toBe(409);
    expect((await call("/example")).body.saved).toBeUndefined();
    expect((await call("/example/save", { version: otherVersion })).status).toBe(200);
    expect((await call("")).body).toEqual(subscriptionBefore);
    expect(store.load()).toEqual(draft);
    expect(fs.readdirSync(state).map((name) => name.replace(/^[0-9a-f]{64}/, "")).sort()).toEqual([".example.json", ".json"]);
    expect((await call("/example/apply", {})).status).toBe(404);
    expect(canonicalYamlRevision(readSnapshot(project).files)).toBe(canonicalYamlRevision(snapshot.files));
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
