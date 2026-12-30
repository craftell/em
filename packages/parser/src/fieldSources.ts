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

export function parseFieldSources(value: unknown, owner: FieldOwner): FieldSource[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!record(value)) return [{ problem: "field_sources must be a mapping of field names to sources." }];
  const expected = owner === "event"
    ? "a list of Command or Command.field names, or generated"
    : "a list of Event or Event.field names";
  const entries = Object.entries(value).flatMap(([field, written]): FieldSource[] => {
    if (owner === "event" && written === "generated") return [{ field, generated: true }];
    if (!Array.isArray(written) || !written.length) return [{ field, problem: `must be ${expected}.` }];
    const from = [...new Set(written.filter(reference))];
    const unreadable = written.filter((item) => !reference(item))
      .map((item) => ({ field, problem: `lists ${JSON.stringify(item)}, which is not ${owner === "event" ? "a Command or Command.field" : "an Event or Event.field"} name.` }));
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

function suppliers(node: GraphNode, nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Supplier[] {
  const kind = node.type === "query" ? "event-query" : "command-event";
  const byId = new Map(nodes.map((item) => [item.id, item]));
  const found = new Map<string, Supplier>();
  for (const edge of edges) {
    if (edge.kind !== kind || edge.target !== node.id) continue;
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

export function traceFields(node: GraphNode, nodes: readonly GraphNode[], edges: readonly GraphEdge[]): FieldTrace {
  if (node.type !== "query" && node.type !== "event") return { fields: [], problems: [] };
  const owner = node.type;
  const from = suppliers(node, nodes, edges);
  const names = parseFieldNames(node.fields);
  const declared = node.fieldSources ?? [];
  const problems: string[] = [];
  for (const source of declared) {
    if (source.field !== undefined && !names.includes(source.field)) problems.push(`field_sources names "${source.field}", which is not one of its fields.`);
    else if ("problem" in source) problems.push(source.field === undefined ? source.problem : `field "${source.field}" source ${source.problem}`);
  }
  const fields = names.map((field): TracedField => {
    const written = declared.flatMap((source) => {
      if (source.field !== field || "problem" in source) return [];
      return "from" in source ? source.from.map((text) => declaredOrigin(text, owner, from)) : [{ text: "generated" }];
    });
    for (const origin of written) {
      if (origin.broken) problems.push(`field "${field}" lists source "${origin.text}", but ${origin.broken}.`);
    }
    const resolved = written.some((origin) => !origin.broken);
    const inferred = resolved ? [] : from.flatMap((supplier): FieldOrigin[] => {
      if (supplier.fields.has(field)) return [{ text: `${supplier.name}.${field}` }];
      return owner === "query" && supplier.known && namedAfterEvent(field, supplier.name) ? [{ text: supplier.name }] : [];
    });
    return { field, origins: [...written, ...inferred], sourced: resolved || inferred.length > 0 };
  });
  return { fields, problems };
}
