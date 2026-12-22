import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { planConsultationYaml } from "./consultationApply.js";
import type { ConsultationDraft } from "./consultationDraft.js";

const source = fileURLToPath(new URL("../../../event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml", import.meta.url));
const original = fs.readFileSync(source, "utf8");
const query = "SubscriptionStatusForCustomerAccount";
const examples = [
  { name: "Card declined", events: "PaymentCollectionRequested → PaymentFailed", status: "failure" },
  { name: "Later success", events: "PaymentCollectionRequested → PaymentFailed → PaymentCollected", status: "success" }
] as const;
const draft: ConsultationDraft = {
  version: 1, id: "subscription-c17", project: "/project", sourcePath: "subscription.slice.yaml", query, basedOn: "revision",
  cases: [
    { name: examples[0].name, before: "", after: `Given: ${examples[0].events} (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates failure` },
    { name: examples[1].name, before: "", after: `Given: ${examples[1].events} (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates success` }
  ]
};
const existing = `
gwt: # examples
  - name: Card declined
    given:
      - name: PaymentCollectionRequested
        type: event
        fields: |
          checkoutSessionId: 'C-17'
      - name: PaymentFailed
        type: event
        fields: |
          checkoutSessionId: 'C-17'
    then:
      - name: SubscriptionStatusForCustomerAccount
        type: query
        fields: | # customer-facing state
          paymentStatus: 'pending'
  - name: Later success
    given:
      - name: PaymentCollectionRequested
        type: event
        fields: |
          checkoutSessionId: 'C-17'
      - name: PaymentFailed
        type: event
        fields: |
          checkoutSessionId: 'C-17'
      - name: PaymentCollected
        type: event
        fields: |
          checkoutSessionId: 'C-17'
    then:
      - name: SubscriptionStatusForCustomerAccount
        type: query
        fields: | # customer-facing state
          paymentStatus: 'pending'
`;
const withBefore: ConsultationDraft = {
  ...draft,
  cases: [
    { ...draft.cases[0], before: `Given: ${examples[0].events} (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus: 'pending'` },
    { ...draft.cases[1], before: `Given: ${examples[1].events} (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus: 'pending'` }
  ]
};

describe("requested C-17 YAML range edits", () => {
  it("adds the two cases when gwt is absent without changing existing bytes", () => {
    const result = planConsultationYaml(original, draft);
    expect(result.candidate.startsWith(original)).toBe(true);
    const model = parse(result.candidate);
    expect(model.gwt.map((item: { name: string }) => item.name)).toEqual(["Card declined", "Later success"]);
    expect(model.gwt.map((item: { then: { fields: string }[] }) => item.then[0].fields.trim())).toEqual(["paymentStatus: 'failure'", "paymentStatus: 'success'"]);
  });

  it("keeps the remaining bytes and CRLF when an empty gwt is replaced", () => {
    const input = original.replaceAll("\n", "\r\n") + "gwt: [] # existing examples\r\n";
    const { candidate } = planConsultationYaml(input, draft);
    expect(candidate.startsWith(input.slice(0, input.indexOf("[]")))).toBe(true);
    expect(candidate.endsWith(" # existing examples\r\n")).toBe(true);
    expect(candidate.replaceAll("\r\n", "")).not.toContain("\n");
    expect(parse(candidate).gwt.map((item: { name: string }) => item.name)).toEqual(["Card declined", "Later success"]);
  });

  it("changes only the two status values in existing C-17 cases", () => {
    const input = original + existing;
    const { candidate } = planConsultationYaml(input, withBefore);
    const expected = input.replace("paymentStatus: 'pending'", "paymentStatus: 'failure'").replace("paymentStatus: 'pending'", "paymentStatus: 'success'");
    expect(candidate).toBe(expected);
  });

  it("rejects an ambiguous case or a draft that differs from the reviewed examples", () => {
    expect(() => planConsultationYaml(original + existing + "  - name: Card declined\n", withBefore)).toThrow();
    expect(() => planConsultationYaml(original + existing.replace("gwt: # examples", "gwt: &examples # examples"), withBefore)).toThrow();
    expect(() => planConsultationYaml(original + "\ngwt: &examples []\n", draft)).toThrow();
    const changed: ConsultationDraft = { ...draft, cases: [draft.cases[0], { ...draft.cases[1], after: "Show a different payment state" }] };
    expect(() => planConsultationYaml(original, changed)).toThrow();
  });
});
