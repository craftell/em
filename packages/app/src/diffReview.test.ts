import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { describe, expect, it } from "vitest";
import { diffListEntries, nodeChangeSections, orderedLineChanges } from "./diffReview";
import type { GraphDiff, ProjectNode } from "./types";

const node = (overrides: Partial<ProjectNode> & Pick<ProjectNode, "id" | "type" | "label">): ProjectNode => ({ ...overrides });

const diffOf = (nodeStatus: GraphDiff["nodeStatus"], previousNodes: GraphDiff["previousNodes"] = {}): GraphDiff => ({
  base: { label: "before" },
  target: { label: "after" },
  nodeStatus,
  edgeStatus: {},
  previousNodes,
  summary: { nodes: { added: 0, removed: 0, changed: 0 } as GraphDiff["summary"]["nodes"], edges: { added: 0, removed: 0, changed: 0 } as GraphDiff["summary"]["edges"] }
});

const changedNodes = (...versions: Parameters<typeof diffEventModelProjects>) => {
  const { project, diff } = diffEventModelProjects(...versions);
  return diffListEntries(diff, project.nodes).map(({ nodeId, label, status }) => ({
    label, status, changes: nodeChangeSections(diff.previousNodes![nodeId], project.nodes.find((item) => item.id === nodeId)!)
  }));
};

describe("diffListEntries", () => {
  const nodes = [
    node({ id: "cmd_charge", type: "command", label: "ChargePayment", sliceTitle: "Collect Payment", sourcePath: "slices/collect.slice.yaml" }),
    node({ id: "cmd_start", type: "command", label: "StartSubscription", sliceTitle: "Start Subscription", sourcePath: "slices/start.slice.yaml" }),
    node({ id: "cmd_retry_a", type: "command", label: "Retry", sliceTitle: "Billing", sourcePath: "slices/billing-a.slice.yaml" }),
    node({ id: "cmd_retry_b", type: "command", label: "Retry", sliceTitle: "Billing", sourcePath: "slices/billing-b.slice.yaml" }),
    node({ id: "unchanged_one", type: "event", label: "SubscriptionStarted", sliceTitle: "Start Subscription" })
  ];

  it("lists changed and removed nodes by name, kind and Slice, without internal ids", () => {
    const diff = diffOf({ cmd_charge: "added", cmd_start: "changed", unchanged_one: "unchanged", "removed:cmd_collect": "removed" }, {
      "removed:cmd_collect": node({ id: "cmd_collect", type: "command", label: "CollectPayment", sliceTitle: "Collect Payment", sourcePath: "slices/old.slice.yaml" })
    });

    expect(diffListEntries(diff, nodes)).toEqual([
      { nodeId: "cmd_charge", status: "added", label: "ChargePayment", type: "command", place: "Collect Payment" },
      { nodeId: "cmd_start", status: "changed", label: "StartSubscription", type: "command", place: "Start Subscription" },
      { nodeId: "removed:cmd_collect", status: "removed", label: "CollectPayment", type: "command", place: "Collect Payment" }
    ]);
  });

  it("adds the source path when two rows would read the same", () => {
    const diff = diffOf({ cmd_retry_a: "changed", cmd_retry_b: "changed" });

    expect(diffListEntries(diff, nodes).map((entry) => entry.place)).toEqual([
      "Billing · slices/billing-a.slice.yaml",
      "Billing · slices/billing-b.slice.yaml"
    ]);
  });
});

// Intent (the person's request): the changes are seen before Apply, and line order and indentation are meaning in YAML.
describe("orderedLineChanges", () => {
  it("shows a moved line, which changes what a list means", () => {
    expect(orderedLineChanges(["steps:", "  - pay", "  - ship", "end"], ["steps:", "  - ship", "  - pay", "end"]))
      .toEqual([{ sign: "-", text: "  - pay" }, { sign: "+", text: "  - pay" }]);
  });

  it("shows a changed indentation and keeps the file's order of changes", () => {
    expect(orderedLineChanges(["a:", "  b: 1", "c: 2", "d: 3"], ["a:", "b: 1", "c: 2", "d: 4"]))
      .toEqual([{ sign: "-", text: "  b: 1" }, { sign: "+", text: "b: 1" }, { sign: "-", text: "d: 3" }, { sign: "+", text: "d: 4" }]);
  });
});

describe("nodeChangeSections", () => {
  it("reports added and removed fields and scenario steps as line changes", () => {
    const before = node({
      id: "gwt_expired",
      type: "gwt",
      label: "Expired coupon",
      fields: "checkoutSessionId: uuid\namountCents: int",
      given: [{ type: "event", name: "SubscriptionStarted" }],
      then: [{ type: "event", name: "PaymentRejected" }]
    });
    const after = node({
      id: "gwt_expired",
      type: "gwt",
      label: "Expired coupon",
      fields: "checkoutSessionId: uuid\namountCents: int\ncouponCode: string",
      given: [{ type: "event", name: "SubscriptionStarted" }],
      then: [{ type: "event", name: "CouponExpired" }]
    });

    expect(nodeChangeSections(before, after)).toEqual([
      { title: "Fields", lines: [{ sign: "+", text: "couponCode: string" }] },
      { title: "Then", lines: [{ sign: "-", text: "event · PaymentRejected" }, { sign: "+", text: "event · CouponExpired" }] }
    ]);
  });

  // Intent (approved plan, "all" scope): Details names Actor and name changes, says when
  // only the order changed, and shows connections beside field changes.
  it("names actor, name and connection changes, and says when only the order changed", () => {
    const before = node({ id: "screen", type: "screen", label: "Plan Checkout", actors: ["Customer"], fields: "planId: string\namountCents: int" });
    const after = node({ id: "screen", type: "screen", label: "Checkout", actors: ["Customer", "Support Agent"], fields: "amountCents: int\nplanId: string" });

    expect(nodeChangeSections(before, after, { before: ["executes: StartSubscription"], after: [] })).toEqual([
      { title: "Name", lines: [{ sign: "-", text: "Plan Checkout" }, { sign: "+", text: "Checkout" }] },
      { title: "Actors", lines: [{ sign: "+", text: "Support Agent" }] },
      { title: "Fields", lines: [], note: "Only the order changed." },
      { title: "Connections", lines: [{ sign: "-", text: "executes: StartSubscription" }] }
    ]);
  });
});

// Intent: a reported bug. An edit to only an Event's domain moves the Event to another lane, but the diff said "No node changes."
describe("an Event whose domain alone differs", () => {
  const model = (domain?: string) => loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: `events:\n  PaymentCollectionRequested:\n${domain ? `    domain: ${domain}\n` : ""}    fields: "subscriptionId: uuid"\n  PaymentCollected:\n    domain: payment\n` },
    { path: "src/features/start.slice.yaml", content: "slice: Start Subscription\nscreen:\n  executes: [StartSubscription]\ncommands:\n  - name: StartSubscription\n    produces: [PaymentCollectionRequested]\n" }
  ]);

  it.each([
    ["changed", "payment", "subscription", [{ sign: "-", text: "payment" }, { sign: "+", text: "subscription" }]],
    ["added", undefined, "subscription", [{ sign: "+", text: "subscription" }]],
    ["removed", "payment", undefined, [{ sign: "-", text: "payment" }]]
  ])("is the one changed node, with the %s domain under Changes", (_, before, after, lines) => {
    expect(changedNodes(model(before), model(after))).toEqual([{ label: "PaymentCollectionRequested", status: "changed", changes: [{ title: "Domain", lines }] }]);
  });
});

// Intent: a reported bug. A diff draws the new external line of a Processor whose external_io alone differs, but it said "No node changes."
describe("a Processor whose external inputs and outputs alone differ", () => {
  const delivery = { direction: "in", system: "mail-provider", signal: "DeliveryStatusReceived" };
  const send = { direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" };
  const resend = { direction: "out", system: "backup-mail-provider", signal: "ResendWelcomeEmailRequest" };
  const model = (external: object[]) => loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: "events: {}\n" },
    { path: "src/features/send.slice.yaml", content: `slice: Send Welcome Email\nscreen:\n  type: system\n  name: Welcome Email Processor\n  external_io: ${JSON.stringify(external)}\n  executes: [SendWelcomeEmail]\ncommands:\n  - name: SendWelcomeEmail\n` }
  ]);

  it.each([
    ["changed", [delivery, send], [delivery, resend], [{ sign: "-", text: "Output to mail-provider: SendWelcomeEmailRequest" }, { sign: "+", text: "Output to backup-mail-provider: ResendWelcomeEmailRequest" }]],
    ["added", [], [delivery], [{ sign: "+", text: "Input from mail-provider: DeliveryStatusReceived" }]],
    ["removed", [delivery, send], [delivery], [{ sign: "-", text: "Output to mail-provider: SendWelcomeEmailRequest" }]]
  ])("is the one changed node, with the %s entry under Changes", (_, before, after, lines) => {
    expect(changedNodes(model(before), model(after))).toEqual([{ label: "Welcome Email Processor", status: "changed", changes: [{ title: "External input and output", lines }] }]);
  });
});

// Intent: "the diff names a changed source".
describe("a Query whose field sources alone differ", () => {
  const model = (planSource: string) => loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: "events:\n  SubscriptionStarted:\n    fields: \"planId: string\\nstartedAt: datetime\"\n    field_sources: { startedAt: generated }\n" },
    { path: "src/features/view.slice.yaml", content: `slice: View Subscription\nscreen:\n  reads: [CustomerAccount]\nqueries:\n  - name: CustomerAccount\n    fields: "activePlanId: string"\n    from_events: [SubscriptionStarted]\n    field_sources: { activePlanId: [${planSource}] }\n` }
  ]);

  it("lists the old and new source of the field by name", () => {
    expect(changedNodes(model("SubscriptionStarted"), model("SubscriptionStarted.planId"))).toEqual([{ label: "CustomerAccount", status: "changed", changes: [{ title: "Field sources", lines: [
      { sign: "-", text: "activePlanId ← SubscriptionStarted" },
      { sign: "+", text: "activePlanId ← SubscriptionStarted.planId" }
    ] }] }]);
  });
});
