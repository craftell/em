import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ConsultationSession } from "./consultation.js";
import { readSnapshot } from "./feedback.js";

const roots: string[] = [];
const repository = fileURLToPath(new URL("../../..", import.meta.url));
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consultation-session-"));
  roots.push(root);
  const project = path.join(root, "project");
  const state = path.join(root, "state");
  fs.mkdirSync(project);
  fs.cpSync(path.join(repository, ".event-modeling"), path.join(project, ".event-modeling"), { recursive: true });
  fs.cpSync(path.join(repository, "event-model"), path.join(project, "event-model"), { recursive: true });
  const snapshot = readSnapshot(project);
  const node = snapshot.project.nodes.find((item) => item.type === "query" && item.label === "SubscriptionStatusForCustomerAccount");
  if (!node) throw new Error("The subscription status fixture is missing.");
  return { project, state, snapshot, node };
}

const candidate = {
  kind: "proposal",
  cases: [
    { name: "Card declined", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }], then: "failure" },
    { name: "Later success", given: [{ event: "PaymentCollectionRequested", checkoutSessionId: "C-17" }, { event: "PaymentFailed", checkoutSessionId: "C-17" }, { event: "PaymentCollected", checkoutSessionId: "C-17" }], then: "success" }
  ]
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("subscription consultation", () => {
  it("preserves the requested C-17 review across restart, warns about changed YAML, and does not restore a discarded draft", () => {
    const { project, state, snapshot, node } = setup();
    const original = fs.readFileSync(path.join(project, source), "utf8");
    const session = new ConsultationSession(project, state);
    session.start(node.id, snapshot.revision, "latestFailureReason");
    session.message("I want to show the reason for failure.");
    const initial = session.claim()!;
    expect(initial.field).toBe("latestFailureReason");
    expect(() => session.submit(initial.job, initial.generation, candidate)).toThrow("clarification");
    session.submit(initial.job, initial.generation, { kind: "clarification", audience: "customer-or-support" });
    session.retarget();
    expect(() => session.submit(initial.job, initial.generation, candidate)).toThrow("expired");
    const confirmed = session.claim()!;
    expect(confirmed.field).toBe("paymentStatus");
    session.submit(confirmed.job, confirmed.generation, candidate);
    const review = session.view().active?.proposed;
    expect(review?.cases.map((item) => item.name)).toEqual(["Card declined", "Later success"]);
    expect(review?.cases[0].after).toBe("Given: PaymentCollectionRequested → PaymentFailed (checkoutSessionId: C-17)\nThen: SubscriptionStatusForCustomerAccount.paymentStatus indicates failure");
    expect(review?.cases[1].after).toBe("Given: PaymentCollectionRequested → PaymentFailed → PaymentCollected (checkoutSessionId: C-17)\nThen: SubscriptionStatusForCustomerAccount.paymentStatus indicates success");
    session.save();
    expect(fs.readFileSync(path.join(project, source), "utf8")).toBe(original);
    const restarted = new ConsultationSession(project, state);
    expect(restarted.view().saved).toMatchObject({ draft: review, basedOnOlderRevision: false });
    fs.writeFileSync(path.join(project, source), "slice: [unterminated");
    expect(restarted.view().saved?.draft).toEqual(review);
    expect(restarted.view().comparisonUnavailable).toBe(true);
    fs.writeFileSync(path.join(project, source), original);
    fs.appendFileSync(path.join(project, source), "\n# Independently edited\n");
    expect(restarted.view().saved).toMatchObject({ draft: review, basedOnOlderRevision: true, applyAvailable: false });
    restarted.discard();
    expect(() => session.save()).toThrow("was discarded");
    expect(new ConsultationSession(project, state).view().saved).toBeUndefined();
    expect(fs.readFileSync(path.join(project, source), "utf8")).toBe(original + "\n# Independently edited\n");
  });

  it("rejects a C-17 proposal that includes a different checkout session", () => {
    const { project, state, snapshot, node } = setup();
    const session = new ConsultationSession(project, state);
    session.start(node.id, snapshot.revision, "latestFailureReason");
    session.message("What should the customer see?");
    const initial = session.claim()!;
    session.submit(initial.job, initial.generation, { kind: "clarification", audience: "customer-or-support" });
    session.retarget();
    const job = session.claim()!;
    const invalid = structuredClone(candidate);
    invalid.cases[1].given[2].checkoutSessionId = "C-18";
    expect(() => session.submit(job.job, job.generation, invalid)).toThrow("checkout session");
    expect(session.view().active?.proposed).toBeUndefined();
  });
});
