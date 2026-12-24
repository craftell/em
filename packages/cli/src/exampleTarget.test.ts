import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSnapshot } from "./feedback.js";
import { readOutcome, resolveExample } from "./exampleTarget.js";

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
