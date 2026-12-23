import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "./browser.js";

const path = "event-model/features/cart/cart.slice.yaml";
const base = `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [${path}]
timelines:
  - id: ordering
    name: Cart ordering
    steps:
      - id: add-first
        story: cart
        slice: ${path}
        event_values: { ItemAdded: { lineId: L1 } }
      - id: add-second
        story: cart
        slice: ${path}
        after: [add-first]
        event_values: { ItemAdded: { lineId: L2 } }
      - id: remove
        story: cart
        slice: ${path}
        after: [add-second]
        value_sources:
          - to: { command: RemoveItem, field: lineId }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]
`;
function model(feature = base, sliceExtra = "", extra: { path: string; content: string }[] = [], events = "events:\n  ItemAdded:\n    fields: 'lineId: string'\n  OtherAdded:\n    fields: 'lineId: string'\n") {
  return loadEventModelProjectFromFiles([
    ...extra,
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: events },
    { path: "event-model/features/cart/cart.feature.yaml", content: feature },
    { path, content: `slice: Cart
screen:
  executes: [AddItem, RemoveItem]
commands:
  - name: AddItem
    fields: 'lineId: string'
    produces: [ItemAdded]
  - name: RemoveItem
    fields: 'lineId: string'
    produces: []
${sliceExtra}` }
  ]);
}

describe("scene links from the approved value provenance request", () => {
  it("resolves the specified first addition rather than the nearest addition", () => {
    const project = model();
    expect(project.modelIssues).toEqual([]);
    const source = project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0];
    expect(source).toMatchObject({ status: "resolved", occurrenceId: '["cart","ordering","add-first"]', event: "ItemAdded", field: "lineId", value: "L1" });
  });

  it("reports malformed and broken references as F2 without removing the timeline", () => {
    const project = model(base.replace("step: add-first, event: ItemAdded", "step: missing, event: ItemAdded").replace("event_values: { ItemAdded: { lineId: L2 } }", "branches: wrong"));
    expect(project.timelines).toHaveLength(1);
    expect(project.modelIssues?.map((issue) => issue.check)).toEqual(["F2", "F2"]);
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0]).toMatchObject({ status: "broken", reason: "unknown-step" });
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "add-second"])].malformed).toMatchObject([{ at: "branches" }]);
  });

  it("does not confuse another event's field or an ambiguous receiver", () => {
    const wrongEvent = model(base.replace("step: add-first, event: ItemAdded", "step: add-first, event: OtherAdded"));
    expect(wrongEvent.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0]).toMatchObject({ status: "broken", reason: "event-not-produced" });
    const duplicate = model(base, "  - name: RemoveItem\n    fields: 'lineId: string'\n    produces: []\n");
    expect(duplicate.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].receiver).toMatchObject({ status: "broken", reason: "ambiguous-target" });
  });

  it.each([
    ["unknown-feature", base.replace("step: add-first, event:", "feature: missing, timeline: ordering, step: add-first, event:")],
    ["unknown-timeline", base.replace("step: add-first, event:", "feature: cart, timeline: missing, step: add-first, event:")],
    ["unknown-step", base.replace("step: add-first, event:", "step: missing, event:")],
    ["event-not-produced", base.replace("step: add-first, event: ItemAdded", "step: add-first, event: OtherAdded")],
    ["unknown-field", base.replace("step: add-first, event: ItemAdded, field: lineId", "step: add-first, event: ItemAdded, field: missing")],
    ["unknown-target", base.replace("command: RemoveItem, field:", "command: Missing, field:")],
    ["unknown-target-field", base.replace("command: RemoveItem, field: lineId", "command: RemoveItem, field: missing")]
  ])("keeps the timeline and reports %s for explicit invalid references", (reason, feature) => {
    const project = model(feature);
    expect(project.timelines).toHaveLength(1);
    expect(project.modelIssues?.some((issue) => issue.check === "F2" && new RegExp(`: ${reason}(?=[: (])`).test(issue.message))).toBe(true);
  });

  it("rejects a duplicate receiver rather than silently choosing a source", () => {
    const entry = `          - to: { command: RemoveItem, field: lineId }
            from: [{ step: add-second, event: ItemAdded, field: lineId }]
`;
    const project = model(base + entry);
    expect(project.timelines).toHaveLength(1);
    expect(project.modelIssues?.some((issue) => issue.check === "F2" && issue.message.includes("duplicate-target"))).toBe(true);
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[1].receiver).toMatchObject({ status: "broken", reason: "duplicate-target" });
  });

  it("rejects a partial cross-timeline reference as malformed without dropping its timeline", () => {
    const project = model(base.replace("step: add-first, event:", "timeline: ordering, step: add-first, event:"));
    expect(project.timelines).toHaveLength(1);
    expect(project.modelIssues?.some((issue) => issue.check === "F2" && issue.message.includes("requires feature, timeline and step"))).toBe(true);
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].malformed[0].at).toBe("value_sources[0].from[0]");
  });

  it("reports an unknown field when an explicitly produced Event has no registry entry", () => {
    const project = model(base, "", [], "events: {}\n");
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0]).toMatchObject({ status: "broken", reason: "unknown-field" });
  });

  it("records branch basis and its incoming destination without changing graph edges", () => {
    const withBranch = base.replace("event_values: { ItemAdded: { lineId: L1 } }", `event_values: { ItemAdded: { lineId: L1 } }
        branches:
          - condition: Item can be removed
            to: { step: remove }
            basis: [{ step: add-first, event: ItemAdded, field: lineId }]`);
    const plain = model();
    const branched = model(withBranch);
    expect(branched.edges).toEqual(plain.edges);
    const links = branched.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])];
    expect(links.incoming).toMatchObject([{ condition: "Item can be removed", basis: [{ status: "resolved", value: "L1" }] }]);
    expect(branched.modelIssues).toEqual([]);
  });

  it("keeps identically named timeline and step IDs in their feature", () => {
    const other = base.replace("id: cart\nschema_version", "id: stock\nschema_version").replace("lineId: L1", "lineId: STOCK");
    const reference = base.replace("step: add-first, event: ItemAdded", "feature: stock, timeline: ordering, step: add-first, event: ItemAdded");
    const project = model(reference, "", [{ path: "event-model/features/stock.feature.yaml", content: other }]);
    expect(project.modelIssues).toEqual([]);
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0]).toMatchObject({ status: "resolved", occurrenceId: '["stock","ordering","add-first"]', value: "STOCK" });
  });

  it("keeps each explicitly named source for all combinations of two local scenes and two fields", () => {
    for (const [step, expectedValue] of [["add-first", "L1"], ["add-second", "L2"]] as const) {
      for (const field of ["lineId", "missingField"]) {
        const input = base.replace("step: add-first, event: ItemAdded, field: lineId", `step: ${step}, event: ItemAdded, field: ${field}`);
        const actual = model(input).sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0];
        if (field === "lineId") expect(actual).toMatchObject({ status: "resolved", occurrenceId: JSON.stringify(["cart", "ordering", step]), field, value: expectedValue });
        else expect(actual).toMatchObject({ status: "broken", reason: "unknown-field" });
      }
    }
  });

  it("leaves models without new keys unchanged", () => {
    const feature = base.replace(/^        event_values:.*\n/gm, "").replace(/        value_sources:\n          - to:.*\n            from:.*\n/, "");
    const project = model(feature);
    expect(project.sceneLinks).toBeUndefined();
    expect(project.modelIssues).toEqual([]);
    expect(project.timelines?.[0].steps.every((step) => step.links === undefined)).toBe(true);
  });
});

describe("independent review: preserve explicit references and diagnostics", () => {
  it("distinguishes receiver names and fields containing the same separator", () => {
    const feature = base.replace("command: RemoveItem, field: lineId", "command: Read.Item, field: id") + `          - to: { command: Read, field: Item.id }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]
`;
    const project = model(feature, `  - name: Read.Item
    fields: 'id: string'
    produces: []
  - name: Read
    fields: 'Item.id: string'
    produces: []
`);
    expect(project.modelIssues).toEqual([]);
    expect(project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values.map((value) => value.receiver.status)).toEqual(["resolved", "resolved"]);
  });

  it("keeps malformed source entries associated with their receiver and retains valid alternatives", () => {
    const feature = base.replace("from: [{ step: add-first, event: ItemAdded, field: lineId }]", "from: [invalid, { step: add-first, event: ItemAdded, field: lineId }]");
    const links = model(feature).sceneLinks![JSON.stringify(["cart", "ordering", "remove"])];
    expect(links.malformed).toMatchObject([{ at: "value_sources[0].from[0]", target: { kind: "command", name: "RemoveItem", field: "lineId" } }]);
    expect(links.values[0].from).toMatchObject([{ status: "resolved", value: "L1" }]);
  });

  it("reports original array positions after malformed entries", () => {
    const feature = base.replace(`          - to: { command: RemoveItem, field: lineId }
            from: [{ step: add-first, event: ItemAdded, field: lineId }]`, `          - invalid
          - to: { command: RemoveItem, field: lineId }
            from: [invalid, { step: missing, event: ItemAdded, field: lineId }]
        branches:
          - invalid
          - condition: Continue
            to: { step: missing }
            basis: [invalid, { step: missing, event: ItemAdded, field: lineId }]`);
    const messages = model(feature).modelIssues!.map((issue) => issue.message);
    expect(messages.some((message) => message.includes("value_sources[1].from[1]: unknown-step"))).toBe(true);
    expect(messages.some((message) => message.includes("branches[1].to: unknown-step"))).toBe(true);
    expect(messages.some((message) => message.includes("branches[1].basis[1]: unknown-step"))).toBe(true);
    const missingTarget = model(feature.replace("command: RemoveItem, field: lineId", "command: Missing, field: lineId"));
    expect(missingTarget.modelIssues!.some((issue) => issue.message.includes("value_sources[1].to: unknown-target"))).toBe(true);
  });

  it("carries malformed basis diagnostics to the destination without discarding valid basis", () => {
    const feature = base.replace("event_values: { ItemAdded: { lineId: L1 } }", `event_values: { ItemAdded: { lineId: L1 } }
        branches:
          - condition: Continue
            to: { step: remove }
            basis: [invalid, { step: add-first, event: ItemAdded, field: lineId }]`);
    const project = model(feature);
    const source = project.sceneLinks![JSON.stringify(["cart", "ordering", "add-first"])].outcomes[0];
    const destination = project.sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].incoming[0];
    expect(source.basis).toMatchObject([{ status: "resolved", value: "L1" }]);
    expect(source.basisMalformed).toMatchObject([{ at: "branches[0].basis[0]" }]);
    expect(destination.basisMalformed).toEqual(source.basisMalformed);
  });

  it("keeps two explicitly valid fields distinct across both occurrences", () => {
    const events = "events:\n  ItemAdded:\n    fields: |\n      lineId: string\n      sku: string\n";
    for (const step of ["add-first", "add-second"]) for (const field of ["lineId", "sku"]) {
      const feature = base.replace("step: add-first, event: ItemAdded, field: lineId", `step: ${step}, event: ItemAdded, field: ${field}`);
      const source = model(feature, "", [], events).sceneLinks![JSON.stringify(["cart", "ordering", "remove"])].values[0].from[0];
      expect(source).toMatchObject({ status: "resolved", occurrenceId: JSON.stringify(["cart", "ordering", step]), field });
    }
  });
});

describe("inventory branch basis from the approved request", () => {
  it("links each destination to its explicitly declared stock example", () => {
    const stock = "event-model/features/stock/count.slice.yaml";
    const order = "event-model/features/order/order.slice.yaml";
    const project = loadEventModelProjectFromFiles([
      { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
      { path: "event-model/events.yaml", content: "events:\n  StockCounted:\n    fields: 'available: number'\n" },
      { path: stock, content: "slice: Count stock\nscreen:\n  executes: [CountStock]\ncommands:\n  - name: CountStock\n    produces: [StockCounted]\n" },
      { path: order, content: "slice: Place order\nscreen:\n  executes: [PlaceOrder]\ncommands:\n  - name: PlaceOrder\n    produces: []\n" },
      { path: "event-model/features/stock/stock.feature.yaml", content: `kind: feature
schema_version: 1
id: stock
name: Stock
stories:
  - id: count
    name: Count
    slices: [${stock}]
timelines:
  - id: counting
    name: Counting
    steps:
      - id: count-two
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 2 } }
      - id: count-zero
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 0 } }
` },
      { path: "event-model/features/order/order.feature.yaml", content: `kind: feature
schema_version: 1
id: order
name: Order
stories:
  - id: order
    name: Order
    slices: [${order}]
timelines:
  - id: ordering
    name: Ordering
    steps:
      - id: check
        story: order
        slice: ${order}
        branches:
          - condition: Available stock is at least one
            to: { step: place }
            basis: [{ feature: stock, timeline: counting, step: count-two, event: StockCounted, field: available }]
          - condition: Available stock is zero
            to: { step: reject }
            basis: [{ feature: stock, timeline: counting, step: count-zero, event: StockCounted, field: available }]
      - id: place
        story: order
        slice: ${order}
      - id: reject
        story: order
        slice: ${order}
` }
    ]);
    expect(project.modelIssues).toEqual([]);
    const place = project.sceneLinks![JSON.stringify(["order", "ordering", "place"])].incoming[0];
    const reject = project.sceneLinks![JSON.stringify(["order", "ordering", "reject"])].incoming[0];
    expect(place).toMatchObject({ condition: "Available stock is at least one", basis: [{ status: "resolved", occurrenceId: '["stock","counting","count-two"]', event: "StockCounted", field: "available", value: 2 }] });
    expect(reject).toMatchObject({ condition: "Available stock is zero", basis: [{ status: "resolved", occurrenceId: '["stock","counting","count-zero"]', event: "StockCounted", field: "available", value: 0 }] });
  });
});
