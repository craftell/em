import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { FeedbackError, readSnapshot } from "./feedback.js";
import { canonicalYamlRevision, DraftFile, stateDirectory } from "./consultationDraft.js";
import { contextDigest, freshness, readOutcome, resolveExample, type BasedOn, type Change, type ExampleContext, type ExampleRef, type Outcome } from "./exampleTarget.js";
import type { AgentFailure } from "./consultationAgentError.js";

type Target = { ref: ExampleRef; context: ExampleContext; basedOn: BasedOn };
export type ExampleDraft = Target & { version: 1; id: string; project: string; text: string; changes: Change[] };
type Result = Outcome | { kind: "error"; reason: AgentFailure };
type PreviousExchange = { question: string; clarification: string };
type Active = Target & { id: string; generation: number; question: string; previous?: PreviousExchange; claimed?: string; result?: Result };
export type ExampleJob = { kind: "example"; job: string; generation: number; question: string; example: ExampleContext; previous?: PreviousExchange };

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function isExampleDraft(value: unknown, project: string): value is ExampleDraft {
  if (!record(value) || value.version !== 1 || value.project !== project || typeof value.id !== "string" || !record(value.ref) || typeof value.ref.sourcePath !== "string" || typeof value.ref.name !== "string" || (value.ref.occurrenceId !== null && typeof value.ref.occurrenceId !== "string") ||
      !record(value.basedOn) || typeof value.basedOn.model !== "string" || !record(value.context) || !Array.isArray(value.context.items)) return false;
  return contextDigest(value.context as ExampleContext) === value.basedOn.target && readOutcome(value.context as ExampleContext, { kind: "proposal", text: value.text, changes: value.changes }).kind === "proposal";
}

export class ExampleConsultation {
  private active?: Active;
  private readonly project: string;
  private readonly store: DraftFile<ExampleDraft>;

  constructor(project: string, directory = stateDirectory()) {
    this.project = fs.realpathSync(project);
    this.store = new DraftFile(this.project, directory, ".example.json", isExampleDraft);
  }

  start(ref: ExampleRef, revision: string): void {
    if (this.active || this.store.load()) throw new FeedbackError(409, "Discard the current scenario consultation before starting another.");
    const snapshot = readSnapshot(this.project);
    if (snapshot.revision !== revision) throw new FeedbackError(409, "The model changed before consultation started.");
    const target = resolveExample(snapshot.project, ref);
    if (target.status === "broken") throw new FeedbackError(409, `The scenario could not be located uniquely (${target.reason}).`);
    this.active = { id: randomUUID(), ref, context: target.context, basedOn: { model: canonicalYamlRevision(snapshot.files), target: contextDigest(target.context), definitions: contextDigest(target.definitions) }, generation: 0, question: "" };
  }

  ask(message: string): void {
    const active = this.require();
    if (!message.trim() || message.length > 4000) throw new FeedbackError(400, "A consultation message of at most 4000 characters is required.");
    const state = this.freshness(active).state;
    if (state !== "current" && state !== "changed-elsewhere") throw new FeedbackError(409, "The scenario changed. Discard this consultation and start again.");
    const previous = active.result?.kind === "clarification" ? { question: active.question, clarification: active.result.text } : undefined;
    this.active = { ...active, generation: active.generation + 1, question: message, previous, claimed: undefined, result: undefined };
  }

  poll(): ExampleJob | undefined {
    const active = this.active;
    if (!active?.question || active.result) return undefined;
    active.claimed ??= randomUUID();
    return { kind: "example", job: active.claimed, generation: active.generation, question: active.question, example: active.context, ...(active.previous ? { previous: active.previous } : {}) };
  }

  settle(job: string, generation: number, value: unknown): "accepted" | "rejected" | "expired" {
    const active = this.owner(job, generation);
    if (!active) return "expired";
    const result = readOutcome(active.context, value);
    this.active = { ...active, claimed: undefined, result };
    return result.kind === "rejected" ? "rejected" : "accepted";
  }

  fail(job: string, generation: number, reason: AgentFailure): "accepted" | "expired" {
    const active = this.owner(job, generation);
    if (!active) return "expired";
    this.active = { ...active, claimed: undefined, result: { kind: "error", reason } };
    return "accepted";
  }

  save(): void {
    const { id, ref, context, basedOn, result } = this.require();
    if (result?.kind !== "proposal") throw new FeedbackError(409, "There is no proposal to save.");
    this.store.save({ version: 1, id, project: this.project, ref, context, basedOn, text: result.text, changes: result.changes });
  }

  discard(): void { this.store.discard(); this.active = undefined; }

  assertVersion(version: unknown): void {
    if (typeof version !== "string" || version !== this.version()) throw new FeedbackError(409, "The consultation changed. Review the current scenario before continuing.");
  }

  private version(): string {
    const active = this.active;
    const saved = this.store.load();
    return createHash("sha256").update(JSON.stringify({ active: active && { id: active.id, generation: active.generation, result: active.result }, saved: saved?.id })).digest("hex");
  }

  view() {
    const active = this.active;
    const draft = this.store.load();
    const current = active ?? draft;
    const now = current ? this.now() : undefined;
    const located = now && current ? resolveExample(now.project, current.ref) : undefined;
    return {
      version: this.version(),
      active: active ? { ref: active.ref, context: active.context, generation: active.generation, pending: Boolean(active.question && !active.result), result: active.result, freshness: freshness(active.basedOn, active.ref, now) } : undefined,
      saved: draft ? { ref: draft.ref, context: draft.context, text: draft.text, changes: draft.changes, freshness: freshness(draft.basedOn, draft.ref, now) } : undefined,
      alsoShownIn: located?.status === "resolved" ? located.alsoShownIn : []
    };
  }

  private now() { try { const snapshot = readSnapshot(this.project); return { project: snapshot.project, revision: canonicalYamlRevision(snapshot.files) }; } catch { return undefined; } }
  private freshness(target: Target) { return freshness(target.basedOn, target.ref, this.now()); }
  private owner(job: string, generation: number): Active | undefined { return this.active?.claimed === job && this.active.generation === generation ? this.active : undefined; }
  private require(): Active { if (!this.active) throw new FeedbackError(409, "There is no active scenario consultation."); return this.active; }
}
