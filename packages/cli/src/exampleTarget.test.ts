import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSnapshot } from "./feedback.js";
import { contextDigest, freshness, readOutcome, resolveExample } from "./exampleTarget.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const sourcePath = "event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml";
const ref = { occurrenceId: null, sourcePath, name: "Card declined" };

describe("confirmation example consultation from the approved Canvas plan", () => {
  it("resolves the named example from its own slice and rejects an ambiguous definition", () => {
    const project = readSnapshot(root).project;
    const result = resolveExample(project, ref);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") throw new Error("The payment example was not resolved.");
    expect(result.context.items.map(({ section, name }) => [section, name])).toEqual([
      ["given", "PendingPaymentCollectionsForBillingProcessor"],
      ["when", "CollectPayment"],
      ["then", "PaymentFailed"]
    ]);
    const duplicated = structuredClone(project);
    const slice = duplicated.slices.find((item) => item.path === sourcePath);
    if (!slice) throw new Error("The payment slice was not found.");
    slice.gwt.push(structuredClone(slice.gwt[0]));
    expect(resolveExample(duplicated, ref)).toEqual({ status: "broken", reason: "ambiguous-scenario" });
  });

  it("treats a referenced field definition change as a changed target without exposing it to the Agent", () => {
    const project = readSnapshot(root).project;
    const initial = resolveExample(project, ref);
    if (initial.status !== "resolved") throw new Error("The payment example was not resolved.");
    const basedOn = { model: "old", target: contextDigest(initial.context), definitions: contextDigest(initial.definitions) };
    const changed = structuredClone(project);
    const event = changed.events.find((item) => item.name === "PaymentFailed")!;
    const original = event.fields;
    event.fields = original!.replace("reason: string", "reason: int");
    expect(event.fields).not.toBe(original);
    expect(freshness(basedOn, ref, { project: changed, revision: "new" }).state).toBe("target-changed");
    const after = resolveExample(changed, ref);
    if (after.status !== "resolved") throw new Error("The payment example was not resolved.");
    expect(after.context).toEqual(initial.context);
  });

  it("does not turn non-finite YAML values or proposed values into null", () => {
    const project = structuredClone(readSnapshot(root).project);
    const item = project.slices.find((slice) => slice.path === sourcePath)!.gwt.find((scenario) => scenario.name === ref.name)!.given[0];
    item.fields = "paymentStatus: .inf";
    const result = resolveExample(project, ref);
    if (result.status !== "resolved") throw new Error("The payment example was not resolved.");
    expect(result.context.items[0].values).toBe("unreadable");
    const basedOn = { model: "old", target: contextDigest(result.context), definitions: contextDigest(result.definitions) };
    item.fields = "paymentStatus: .nan";
    expect(freshness(basedOn, ref, { project, revision: "new" }).state).toBe("target-changed");
    const ordinary = resolveExample(readSnapshot(root).project, ref);
    if (ordinary.status !== "resolved") throw new Error("The payment example was not resolved.");
    expect(readOutcome(ordinary.context, { kind: "proposal", text: "Update the status.", changes: [{ section: "given", index: 0, type: "query", name: "PendingPaymentCollectionsForBillingProcessor", field: "paymentStatus", after: Infinity }] })).toEqual({ kind: "rejected", reason: "invalid-shape" });
  });

  it("accepts a proposal only when its item and field match the selected example", () => {
    const result = resolveExample(readSnapshot(root).project, ref);
    if (result.status !== "resolved") throw new Error("The payment example was not resolved.");
    const change = {
      section: "given", index: 0, type: "query", name: "PendingPaymentCollectionsForBillingProcessor",
      field: "paymentStatus", after: "failed"
    };
    const candidate = { kind: "proposal", text: "Show the failed payment status.", changes: [change] };
    expect(readOutcome(result.context, candidate)).toEqual(candidate);
    expect(readOutcome(result.context, { ...candidate, changes: [{ ...change, name: "CustomerHomeForCustomer" }] }))
      .toEqual({ kind: "rejected", reason: "item-mismatch" });
    expect(readOutcome(result.context, { ...candidate, changes: [{ ...change, field: "unlistedField" }] }))
      .toEqual({ kind: "rejected", reason: "unknown-field" });
  });
});
