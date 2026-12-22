import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalYamlRevision, consultationDraftDigest, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";

const scratch: string[] = [];
const fixture = fileURLToPath(new URL("../../../event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml", import.meta.url));

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consultation-"));
  scratch.push(root);
  const project = path.join(root, "project");
  const state = path.join(root, "state");
  fs.mkdirSync(project);
  fs.copyFileSync(fixture, path.join(project, "subscription.slice.yaml"));
  const draft: ConsultationDraft = {
    version: 1,
    id: "subscription-c17",
    project,
    sourcePath: "subscription.slice.yaml",
    query: "SubscriptionStatusForCustomerAccount",
    basedOn: "revision-before-review",
    cases: [
      { name: "Card declined", before: "", after: "PaymentCollectionRequested, PaymentFailed: payment failed" },
      { name: "Later success", before: "", after: "PaymentCollectionRequested, PaymentFailed, PaymentCollected: payment succeeded" }
    ]
  };
  return { project, state, draft };
}

afterEach(() => {
  for (const root of scratch.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("consultation draft recovery", () => {
  it("distinguishes a changed saved draft with the same ID for the requested review check", () => {
    const { project, state, draft } = setup();
    const store = new ConsultationDraftStore(project, state);
    store.save(draft);
    const reviewed = store.load()!;
    const digest = consultationDraftDigest(reviewed);
    store.save({ ...draft, cases: [draft.cases[0], { ...draft.cases[1], after: "PaymentCollected: payment succeeded" }] });
    const changed = store.load()!;
    expect(changed.id).toBe(reviewed.id);
    expect(consultationDraftDigest(changed)).not.toBe(digest);
    expect(consultationDraftDigest({ ...reviewed })).toBe(digest);
  });

  it("restores the last saved C-17 proposal without changing the canonical YAML, as requested", () => {
    const { project, state, draft } = setup();
    const source = path.join(project, "subscription.slice.yaml");
    const original = fs.readFileSync(source);
    const first = new ConsultationDraftStore(project, state);
    first.save(draft);
    const later: ConsultationDraft = { ...draft, cases: [draft.cases[0], { ...draft.cases[1], after: "PaymentFailed remains after PaymentCollected" }] };
    first.save(later);
    expect(new ConsultationDraftStore(project, state).load()).toEqual(later);
    expect(fs.readFileSync(source)).toEqual(original);
  });

  it("does not restore a discarded proposal after reopening the store, as requested", () => {
    const { project, state, draft } = setup();
    const store = new ConsultationDraftStore(project, state);
    store.save(draft);
    store.discard();
    const reopened = new ConsultationDraftStore(project, state);
    expect(reopened.load()).toBeUndefined();
    expect(() => reopened.save(draft)).toThrow("was discarded");
    const next: ConsultationDraft = { ...draft, id: "subscription-c17-new" };
    reopened.save(next);
    expect(() => store.save(draft)).toThrow("was discarded");
    expect(new ConsultationDraftStore(project, state).load()).toEqual(next);
  });

  it("marks a recovered proposal as based on an older version when YAML changes, as requested", () => {
    const { project, state, draft } = setup();
    const source = path.join(project, "subscription.slice.yaml");
    const readRevision = () => canonicalYamlRevision(new Map([["subscription.slice.yaml", fs.readFileSync(source, "utf8")]]));
    const saved: ConsultationDraft = { ...draft, basedOn: readRevision() };
    const store = new ConsultationDraftStore(project, state);
    store.save(saved);
    expect(store.review(readRevision())).toEqual({ draft: saved, basedOnOlderRevision: false });
    fs.appendFileSync(source, "\n# Updated independently\n");
    expect(new ConsultationDraftStore(project, state).review(readRevision())).toEqual({ draft: saved, basedOnOlderRevision: true });
  });

  it("allows draft recovery when an ancestor has an empty .git directory, as required by the consultation-start bug fix", () => {
    const { project, state, draft } = setup();
    fs.mkdirSync(path.join(path.dirname(project), ".git"));
    new ConsultationDraftStore(project, state).save(draft);
    expect(new ConsultationDraftStore(project, state).load()).toEqual(draft);
  });

  it("refuses to store a draft inside real Git repositories, as requested", () => {
    for (const separate of [false, true]) {
      const { project } = setup();
      const args = separate ? ["init", "--quiet", "--separate-git-dir", path.join(path.dirname(project), "metadata"), project] : ["init", "--quiet", project];
      execFileSync("git", args);
      expect(() => new ConsultationDraftStore(project, path.join(project, "state"))).toThrow("outside Git repositories");
    }
  });
});
