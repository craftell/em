import { fieldTracer, loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { describe, expect, it } from "vitest";
import { validateEventModelProject } from "./browser.js";

// Intent: a field with no source is named, with its Query or Event, and `field_sources` supplies what
// same names cannot (a Query warning, an Event info, a broken declaration reported apart).

/** `resolves`: at least one listed source exists. `broken`: how many complaints the declaration earns. */
type Declaration = { written?: string; resolves: boolean; broken: number };

const queryDeclarations: Declaration[] = [
  { resolves: false, broken: 0 },
  { written: "[OrderPlaced.amount]", resolves: true, broken: 0 },
  { written: "[OrderPlaced]", resolves: true, broken: 0 },
  { written: "[OrderPlaced.amount, ParcelShipped]", resolves: true, broken: 1 },
  { written: "[OrderPlaced, OrderPlaced]", resolves: true, broken: 0 },
  { written: "[ParcelShipped]", resolves: false, broken: 1 },
  { written: "[OrderPlaced.discount]", resolves: false, broken: 1 },
  { written: "[OrderLost]", resolves: false, broken: 1 },
  { written: "[OrderPlaced., 3]", resolves: false, broken: 2 },
  { written: "[]", resolves: false, broken: 1 },
  { written: "OrderPlaced", resolves: false, broken: 1 },
  { written: "generated", resolves: false, broken: 1 }
];

const eventDeclarations: Declaration[] = [
  { resolves: false, broken: 0 },
  { written: "generated", resolves: true, broken: 0 },
  { written: "[PlaceOrder.amount]", resolves: true, broken: 0 },
  { written: "[PlaceOrder]", resolves: true, broken: 0 },
  { written: "[PlaceOrder, ShipParcel]", resolves: true, broken: 1 },
  { written: "[ShipParcel]", resolves: false, broken: 1 },
  { written: "[PlaceOrder.discount]", resolves: false, broken: 1 },
  { written: "[generated]", resolves: false, broken: 1 },
  { written: "[]", resolves: false, broken: 1 },
  { written: "always", resolves: false, broken: 1 }
];

function load(files: { events: string; slice: string }) {
  return loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: files.events },
    { path: "src/features/order.slice.yaml", content: files.slice }
  ]);
}

const sources = (field: string, written: string | undefined, indent: string) =>
  written === undefined ? "" : `${indent}field_sources:\n${indent}  ${field}: ${written}\n`;

/** An order model with one field under test on the Query `OrderSummary` or on the Event `OrderPlaced`. */
function order(options: { query?: { field: string; declared?: string }; event?: { field: string; declared?: string }; eventHas?: string; commandHas?: string }) {
  const { query, event } = options;
  const eventFields = [...new Set(["amount", ...(options.eventHas ? [options.eventHas] : []), ...(event ? [event.field] : [])])];
  const commandFields = [...new Set(["amount", ...(options.commandHas ? [options.commandHas] : [])])];
  const block = (fields: string[], indent: string) => `${indent}fields: |\n${fields.map((field) => `${indent}  ${field}: string\n`).join("")}`;
  return load({
    events: `events:\n  OrderPlaced:\n${block(eventFields, "    ")}${event ? sources(event.field, event.declared, "    ") : ""}  ParcelShipped:\n    fields: "amount: int"\n    field_sources: { amount: [ShipParcel.amount] }\n`,
    slice: `slice: Order
screen: { type: user, name: Checkout }
commands:
  - name: PlaceOrder
${block(commandFields, "    ")}    produces: [OrderPlaced]
  - name: ShipParcel
    fields: "amount: int"
    produces: [ParcelShipped]
queries:
  - name: OrderSummary
    from_events: [OrderPlaced, OrderLost]
${block(query ? [query.field] : ["amount"], "    ")}${query ? sources(query.field, query.declared, "    ") : ""}`
  });
}

const reported = (project: ReturnType<typeof load>, label: string) => validateEventModelProject(project).findings
  .filter((finding) => finding.check.startsWith("P") && finding.message.includes(`"${label}"`));

const count = (findings: ReturnType<typeof reported>) => ({
  missing: findings.filter((finding) => finding.check === "P1" || finding.check === "P2").map((finding) => `${finding.check} ${finding.severity}`),
  broken: findings.filter((finding) => finding.check === "P3").length
});

const graph = (project: ReturnType<typeof load>) => ({
  nodes: project.nodes.map(({ fieldSources: _, raw: __, ...node }) => node),
  edges: project.edges
});

describe("field sources, every case up to one field, its same names and one declaration", () => {
  // `placedAt` is not named after an Event; `orderPlacedAt` is, so a Query derives it.
  const queryCases = ["placedAt", "orderPlacedAt"].flatMap((field) => [false, true].flatMap((sameName) =>
    queryDeclarations.map((declaration) => ({ field, sameName, ...declaration }))));

  it.each(queryCases)("Query field $field, same name $sameName, declared $written", ({ field, sameName, written, resolves, broken }) => {
    const options = { eventHas: sameName ? field : undefined, commandHas: sameName ? field : undefined };
    const project = order({ ...options, query: { field, declared: written } });
    const sourced = sameName || field === "orderPlacedAt" || resolves;

    expect(count(reported(project, "OrderSummary"))).toEqual({ missing: sourced ? [] : ["P1 warning"], broken });
    expect(graph(project)).toEqual(graph(order({ ...options, query: { field } })));
  });

  // `placeOrderedAt` is named after the Command; only a Query derives a field from a name.
  const eventCases = ["placedAt", "placeOrderedAt"].flatMap((field) => [false, true].flatMap((sameName) =>
    eventDeclarations.map((declaration) => ({ field, sameName, ...declaration }))));

  it.each(eventCases)("Event field $field, same name $sameName, declared $written", ({ field, sameName, written, resolves, broken }) => {
    const options = { commandHas: sameName ? field : undefined };
    const project = order({ ...options, event: { field, declared: written } });

    expect(count(reported(project, "OrderPlaced"))).toEqual({ missing: sameName || resolves ? [] : ["P2 info"], broken });
    expect(graph(project)).toEqual(graph(order({ ...options, event: { field } })));
  });

  // Intent: "broken and malformed field_sources are reported apart", and the rest of the model loads.
  it.each([
    ["is left empty", "    field_sources:\n", "field_sources must be a mapping of field names to sources."],
    ["lists a value that contains itself", "    field_sources: { orderId: &loop [*loop] }\n", "field \"orderId\" source lists item 1 (a list), which is not a Command or Command.field name."]
  ])("reports a declaration that %s", (_, declaration, message) => {
    const project = load({
      events: `events:\n  OrderPlaced:\n    fields: "orderId: uuid"\n${declaration}`,
      slice: "slice: Order\nscreen: { type: user, name: Checkout }\ncommands:\n  - { name: PlaceOrder, fields: \"orderId: uuid\", produces: [OrderPlaced] }\n"
    });

    expect(reported(project, "OrderPlaced").map((finding) => finding.message)).toEqual([`Event "OrderPlaced": ${message}`]);
  });

  // Intent: the Fields list says which declaration is broken, also when a same name supplies the field.
  it("marks an unreadable entry on its field", () => {
    const project = order({ commandHas: "amount", event: { field: "amount", declared: "PlaceOrder" } });
    const node = project.nodes.find((item) => item.label === "OrderPlaced")!;

    expect(fieldTracer(project.nodes, project.edges)(node).fields).toEqual([{ field: "amount", sourced: true, origins: [
      { text: "field_sources", broken: "must be a list of Command or Command.field names, or generated" },
      { text: "PlaceOrder.amount" }
    ] }]);
  });

  // Intent: a Query warning names the field and the Query it belongs to, so it can be reached.
  it("pins a Query's missing field to the Query and its file", () => {
    const project = load({
      events: "events:\n  OrderPlaced:\n    fields: \"orderId: uuid\"\n    field_sources: { orderId: generated }\n",
      slice: "slice: Order\nqueries:\n  - { name: OrderSummary, fields: \"total: int\", from_events: [OrderPlaced] }\n"
    });
    const node = project.nodes.find((item) => item.type === "query" && item.label === "OrderSummary")!;

    expect(validateEventModelProject(project).findings.filter((finding) => finding.check.startsWith("P"))
      .map(({ check, severity, message, nodeId, path }) => ({ check, severity, message, nodeId, path }))).toEqual([
      { check: "P1", severity: "warning", message: "Query \"OrderSummary\" field \"total\" has no source. No Event in from_events has it. Declare it in field_sources.", nodeId: node.id, path: "src/features/order.slice.yaml" }
    ]);
  });

  it("names the field, the node and the file, and reports a declaration for a field that is not there", () => {
    const project = load({
      events: "events:\n  OrderPlaced:\n    fields: \"orderId: uuid\"\n    field_sources: { placedAt: generated }\n",
      slice: "slice: Order\nscreen: { type: user, name: Checkout }\ncommands:\n  - { name: PlaceOrder, produces: [OrderPlaced] }\n"
    });
    const node = project.nodes.find((item) => item.label === "OrderPlaced")!;

    expect(validateEventModelProject(project).findings.filter((finding) => finding.check.startsWith("P"))
      .map(({ check, severity, message, nodeId, path }) => ({ check, severity, message, nodeId, path }))).toEqual([
      { check: "P2", severity: "info", message: "Event \"OrderPlaced\" field \"orderId\" has no source. No producing Command has it. Declare it in field_sources, or as generated.", nodeId: node.id, path: "event-model/events.yaml" },
      { check: "P3", severity: "error", message: "Event \"OrderPlaced\": field_sources names \"placedAt\", which is not one of its fields.", nodeId: node.id, path: "event-model/events.yaml" }
    ]);
  });
});
