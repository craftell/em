import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { readSnapshot, FeedbackError } from "./feedback.js";
import { canonicalYamlRevision, consultationDraftDigest, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";
import { applyConsultation, prepareConsultationApply } from "./consultationApply.js";
import type { AgentFailure } from "./consultationAgentError.js";

type Given = { event: string; checkoutSessionId: "C-17" };
type ProposedCase = { name: "Card declined" | "Later success"; given: Given[]; then: "failure" | "success" };
type Proposal = { kind: "proposal"; cases: [ProposedCase, ProposedCase] };
type Contract = { job: string; generation: number; question: string; query: string; field: "latestFailureReason" | "paymentStatus"; example: "C-17"; events: string[] };
type Active = {
  id: string;
  generation: number;
  sourcePath: string;
  nodeId: string;
  query: string;
  basedOn: string;
  field: "latestFailureReason" | "paymentStatus";
  question: string;
  before: [string, string];
  reply?: { kind: "clarification" | "unsupported" | "error"; text: string };
  proposed?: ConsultationDraft;
  claimed?: string;
};

function strictKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function proposal(value: unknown): Proposal {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new FeedbackError(400, "A structured proposal is required.");
  const body = value as Record<string, unknown>;
  if (!strictKeys(body, ["kind", "cases"]) || body.kind !== "proposal" || !Array.isArray(body.cases) || body.cases.length !== 2) throw new FeedbackError(400, "The proposal must contain exactly the two C-17 cases.");
  const expected = [
    { name: "Card declined", given: ["PaymentCollectionRequested", "PaymentFailed"], then: "failure" },
    { name: "Later success", given: ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"], then: "success" }
  ];
  for (let index = 0; index < expected.length; index++) {
    const item: unknown = body.cases[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new FeedbackError(400, "Invalid C-17 case.");
    const record = item as Record<string, unknown>;
    const wanted = expected[index];
    if (!strictKeys(record, ["name", "given", "then"]) || record.name !== wanted.name || record.then !== wanted.then || !Array.isArray(record.given) || record.given.length !== wanted.given.length) throw new FeedbackError(400, "The proposal is outside the C-17 review scope.");
    for (let i = 0; i < wanted.given.length; i++) {
      const input: unknown = record.given[i];
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new FeedbackError(400, "Invalid C-17 event.");
      const event = input as Record<string, unknown>;
      if (!strictKeys(event, ["event", "checkoutSessionId"]) || event.event !== wanted.given[i] || event.checkoutSessionId !== "C-17") throw new FeedbackError(400, "The C-17 event order or checkout session is invalid.");
    }
  }
  return value as Proposal;
}

export class ConsultationSession {
  private active?: Active;
  private readonly project: string;
  private readonly store: ConsultationDraftStore;

  constructor(project: string, directory?: string) {
    this.project = fs.realpathSync(project);
    this.store = new ConsultationDraftStore(this.project, directory);
  }

  start(nodeId: string, revision: string, field: string): void {
    if (this.active || this.store.load()) throw new FeedbackError(409, "Discard the current consultation before starting another.");
    const snapshot = readSnapshot(this.project);
    if (snapshot.revision !== revision) throw new FeedbackError(409, "The model changed before consultation started.");
    const matching = snapshot.project.nodes.filter((node) => node.type === "query" && node.label === "SubscriptionStatusForCustomerAccount");
    const node = matching.find((item) => item.id === nodeId);
    if (matching.length !== 1 || !node?.sourcePath || field !== "latestFailureReason" || !node.fields?.includes("latestFailureReason:") || !node.fields.includes("paymentStatus:")) throw new FeedbackError(400, "Select the subscription status failure reason to start this consultation.");
    const required = ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"];
    const incoming = snapshot.project.edges.filter((edge) => edge.kind === "event-query" && edge.target === node.id).map((edge) => edge.label);
    if (!required.every((name) => incoming.includes(name)) || required.some((name) => snapshot.project.events.filter((event) => event.name === name).length !== 1)) throw new FeedbackError(400, "The subscription status event context is incomplete or ambiguous.");
    const examples = snapshot.project.nodes.filter((item) => item.type === "gwt" && item.sourcePath === node.sourcePath && (item.label === "Card declined" || item.label === "Later success"));
    let before: [string, string] = ["", ""];
    if (examples.length) {
      const expected = [["PaymentCollectionRequested", "PaymentFailed"], ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"]];
      const ordered = ["Card declined", "Later success"].map((name) => examples.filter((item) => item.label === name));
      if (ordered.some((items) => items.length !== 1)) throw new FeedbackError(409, "The existing C-17 examples are incomplete or ambiguous.");
      for (let index = 0; index < ordered.length; index++) {
        const example = ordered[index][0];
        if (!example.given || example.given.length !== expected[index].length || example.given.some((item, i) => item.type !== "event" || item.name !== expected[index][i] || !/^\s*checkoutSessionId:\s*['\"]?C-17['\"]?\s*$/.test(item.fields ?? "")) ||
            example.when?.length || example.then?.length !== 1 || example.then[0].type !== "query" || example.then[0].name !== node.label || !/^\s*paymentStatus:\s*[^\n]+\s*$/.test(example.then[0].fields ?? "")) {
          throw new FeedbackError(409, "The existing C-17 examples do not match the allowed Given and Then scope.");
        }
        before[index] = `Given: ${example.given.map((item) => item.name).join(" → ")} (checkoutSessionId: C-17)\nThen: ${example.then[0].name}.${example.then[0].fields?.trim()}`;
      }
    }
    this.active = { id: randomUUID(), generation: 0, nodeId: node.id, sourcePath: node.sourcePath, query: node.label, basedOn: canonicalYamlRevision(snapshot.files), field: "latestFailureReason", question: "", before };
  }

  message(text: string): void {
    const active = this.requireActive();
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new FeedbackError(400, "A consultation message of at most 4000 characters is required.");
    active.generation++;
    active.proposed = undefined;
    active.question = text;
    active.reply = undefined;
    active.claimed = undefined;
  }

  retarget(): void {
    const active = this.requireActive();
    if (active.reply?.kind !== "clarification" || active.field !== "latestFailureReason") throw new FeedbackError(409, "Confirm the customer-facing scope before changing the target.");
    active.generation++;
    active.field = "paymentStatus";
    active.question = "Show the customer only payment status for C-17.";
    active.reply = undefined;
    active.claimed = undefined;
  }

  poll(): Contract | undefined {
    if (!this.active) return undefined;
    return this.claim();
  }

  claim(): Contract | undefined {
    const active = this.requireActive();
    if (!active.question || active.reply || active.proposed) return undefined;
    active.claimed ??= randomUUID();
    return { job: active.claimed, generation: active.generation, question: active.question, query: active.query, field: active.field, example: "C-17", events: ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"] };
  }

  submit(job: string, generation: number, value: unknown): void {
    const active = this.requireActive();
    if (!active.claimed || active.claimed !== job || active.generation !== generation) throw new FeedbackError(409, "The proposal belongs to an expired consultation generation.");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const result = value as Record<string, unknown>;
      if (strictKeys(result, ["kind"]) && result.kind === "unsupported") {
        active.reply = { kind: "unsupported", text: "This consultation supports only the C-17 customer payment status examples." };
        active.claimed = undefined;
        return;
      }
    }
    if (active.field === "latestFailureReason") {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new FeedbackError(400, "A clarification is required.");
      const result = value as Record<string, unknown>;
      if (!strictKeys(result, ["kind", "audience"]) || result.kind !== "clarification" || result.audience !== "customer-or-support") throw new FeedbackError(400, "A clarification is required before proposing a change.");
      active.reply = { kind: "clarification", text: "Is this for customers, and should they see only whether payment succeeded?" };
      active.claimed = undefined;
      return;
    }
    const candidate = proposal(value);
    const cases = candidate.cases.map((item, index) => ({ name: item.name, before: active.before[index], after: `Given: ${item.given.map((event) => event.event).join(" → ")} (checkoutSessionId: C-17)\nThen: ${active.query}.paymentStatus indicates ${item.then}` })) as [ConsultationDraft["cases"][0], ConsultationDraft["cases"][1]];
    active.proposed = { version: 1, id: active.id, project: this.project, sourcePath: active.sourcePath, query: active.query, basedOn: active.basedOn, cases };
    active.claimed = undefined;
  }

  fail(job: string, generation: number, reason: AgentFailure = "other"): void {
    const active = this.requireActive();
    if (!active.claimed || active.claimed !== job || active.generation !== generation) throw new FeedbackError(409, "The Agent error belongs to an expired consultation generation.");
    active.claimed = undefined;
    const text = reason === "authentication" ? "Check your Codex sign-in and ask again."
      : reason === "unsupported-version" ? "This consultation requires Codex CLI 0.159.2."
        : "The isolated Agent could not answer. Check the Agent process and ask again.";
    active.reply = { kind: "error", text };
  }

  save(): void {
    const active = this.requireActive();
    if (!active.proposed) throw new FeedbackError(409, "There is no proposal to save.");
    this.store.save(active.proposed);
  }

  apply(draftId: string, draftDigest: string): void {
    applyConsultation(this.project, this.store, draftId, draftDigest);
  }

  discard(): void {
    this.store.discard();
    this.active = undefined;
  }

  view() {
    let snapshot: ReturnType<typeof readSnapshot> | undefined;
    try { snapshot = readSnapshot(this.project); } catch { snapshot = undefined; }
    const revision = snapshot ? canonicalYamlRevision(snapshot.files) : undefined;
    const draft = this.store.load();
    let applyAvailable = false;
    if (draft && snapshot) {
      try { prepareConsultationApply(this.project, draft, snapshot); applyAvailable = true; } catch { applyAvailable = false; }
    }
    const saved = draft ? { draft, draftDigest: consultationDraftDigest(draft), basedOnOlderRevision: revision !== undefined && draft.basedOn !== revision, applyAvailable } : undefined;
    const active = this.active;
    return {
      active: active ? { nodeId: active.nodeId, sourcePath: active.sourcePath, query: active.query, field: active.field, generation: active.generation, reply: active.reply, proposed: active.proposed, pending: Boolean(active.question && !active.reply && !active.proposed), basedOnOlderRevision: revision !== undefined && active.basedOn !== revision } : undefined,
      saved,
      comparisonUnavailable: revision === undefined
    };
  }

  private requireActive(): Active {
    if (!this.active) throw new FeedbackError(409, "There is no active consultation.");
    return this.active;
  }
}
