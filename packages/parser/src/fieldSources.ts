import { parseFieldNames } from "./fieldNames.js";
import type { FieldSource, GraphEdge, GraphNode } from "./types.js";

/** Events carry values, so only they can be generated. */
export type FieldOwner = "query" | "event";

export type FieldOrigin = { text: string; broken?: string };
export type TracedField = { field: string; origins: FieldOrigin[]; sourced: boolean };
export type FieldTrace = {
  fields: TracedField[];
  /** What is wrong with the declarations: unreadable entries and references that resolve to nothing. */
  problems: string[];
};

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const reference = (value: unknown): value is string => typeof value === "string" && value.trim() === value && /^[^.\s]+(\.[^\s]+)?$/.test(value);

/** A YAML alias can make a value contain itself, so it is named by its type and never serialized. */
function kind(value: unknown): string {
  if (typeof value === "string") return `"${value}"`;
  if (value === null) return "empty";
  if (Array.isArray(value)) return "a list";
  return typeof value === "object" ? "a mapping" : `a ${typeof value}`;
}

export function parseFieldSources(value: unknown, owner: FieldOwner): FieldSource[] | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) return [{ problem: "field_sources must be a mapping of field names to sources." }];
  const expected = owner === "event"
    ? "a list of Command or Command.field names, or generated"
    : "a list of Event or Event.field names";
  const entries = Object.entries(value).flatMap(([field, written]): FieldSource[] => {
    if (owner === "event" && written === "generated") return [{ field, generated: true }];
    if (!Array.isArray(written) || !written.length) return [{ field, problem: `must be ${expected}.` }];
    const from = [...new Set(written.filter(reference))];
    const unreadable = written.flatMap((item, index) => reference(item)
      ? []
      : [{ field, problem: `lists item ${index + 1} (${kind(item)}), which is not ${owner === "event" ? "a Command or Command.field" : "an Event or Event.field"} name.` }]);
    return [...(from.length ? [{ field, from }] : []), ...unreadable];
  });
  return entries.length ? entries : undefined;
}

export function describeFieldSource(source: FieldSource): string {
  if ("problem" in source) return source.field === undefined ? source.problem : `${source.field}: ${source.problem}`;
  return `${source.field} ← ${"from" in source ? source.from.join(", ") : "generated"}`;
}

/** Whether a field is named after an Event, such as hasWelcomeEmailBeenSent after WelcomeEmailSent. */
export function namedAfterEvent(fieldName: string, eventName: string): boolean {
  return normalize(fieldName).includes(normalize(eventName));
}

function normalize(value: string): string {
  return value
    .replace(/^(has|is|was|were)/i, "")
    .replace(/been/gi, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toLowerCase();
}

/** What a field can come from: an Event that a Query reads, or a Command that produces an Event. */
type Supplier = { name: string; known: boolean; fields: Set<string> };

function suppliersOf(node: GraphNode, byId: ReadonlyMap<string, GraphNode>, incoming: readonly GraphEdge[]): Supplier[] {
  const kind = node.type === "query" ? "event-query" : "command-event";
  const found = new Map<string, Supplier>();
  for (const edge of incoming) {
    if (edge.kind !== kind) continue;
    const source = byId.get(edge.source);
    // An event-query edge is labelled with the Event's name, also when the registry lacks the Event.
    const name = source?.sourceName ?? source?.label ?? edge.label;
    if (name === undefined) continue;
    const supplier = found.get(name) ?? { name, known: false, fields: new Set<string>() };
    supplier.known ||= source !== undefined;
    for (const field of parseFieldNames(source?.fields)) supplier.fields.add(field);
    found.set(name, supplier);
  }
  return [...found.values()];
}

function declaredOrigin(text: string, owner: FieldOwner, from: Supplier[]): FieldOrigin {
  const dot = text.indexOf(".");
  const name = dot < 0 ? text : text.slice(0, dot);
  const supplier = from.find((item) => item.name === name);
  if (!supplier) return { text, broken: owner === "query" ? `${name} is not in from_events` : `no Command named ${name} produces this Event` };
  if (!supplier.known) return { text, broken: `${name} is not a registered Event` };
  if (dot >= 0 && !supplier.fields.has(text.slice(dot + 1))) return { text, broken: `${name} has no field ${text.slice(dot + 1)}` };
  return { text };
}

/** Indexes the graph once, to trace the fields of any of its Query and Event nodes. */
export function fieldTracer(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): (node: GraphNode) => FieldTrace {
  const byId = new Map(nodes.map((item) => [item.id, item]));
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const list = incoming.get(edge.target);
    if (list) list.push(edge);
    else incoming.set(edge.target, [edge]);
  }
  return (node) => traceNode(node, suppliersOf(node, byId, incoming.get(node.id) ?? []));
}

function traceNode(node: GraphNode, from: Supplier[]): FieldTrace {
  if (node.type !== "query" && node.type !== "event") return { fields: [], problems: [] };
  const owner = node.type;
  const names = parseFieldNames(node.fields);
  const declared = node.fieldSources ?? [];
  const problems: string[] = [];
  for (const source of declared) {
    if (source.field !== undefined && !names.includes(source.field)) problems.push(`field_sources names "${source.field}", which is not one of its fields.`);
    else if ("problem" in source) problems.push(source.field === undefined ? source.problem : `field "${source.field}" source ${source.problem}`);
  }
  const fields = names.map((field): TracedField => {
    const written = declared.flatMap((source): FieldOrigin[] => {
      if (source.field !== field) return [];
      if ("problem" in source) return [{ text: "field_sources", broken: source.problem.replace(/\.$/, "") }];
      if (!("from" in source)) return [{ text: "generated" }];
      return source.from.map((text) => {
        const origin = declaredOrigin(text, owner, from);
        if (origin.broken) problems.push(`field "${field}" lists source "${text}", but ${origin.broken}.`);
        return origin;
      });
    });
    const resolved = written.some((origin) => !origin.broken);
    const inferred = resolved ? [] : from.flatMap((supplier): FieldOrigin[] => {
      if (supplier.fields.has(field)) return [{ text: `${supplier.name}.${field}` }];
      return owner === "query" && supplier.known && namedAfterEvent(field, supplier.name) ? [{ text: supplier.name }] : [];
    });
    return { field, origins: [...written, ...inferred], sourced: resolved || inferred.length > 0 };
  });
  return { fields, problems };
}
