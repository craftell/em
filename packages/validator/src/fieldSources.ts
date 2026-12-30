import { fieldTracer } from "@emviz/parser/browser";
import type { EventModelProject, GraphNode } from "@emviz/parser";
import type { FieldTrace } from "@emviz/parser/browser";
import type { ValidationFinding, ValidationSeverity } from "./browser.js";

/** P1 and P2: a Query or Event field with no source. P3: a `field_sources` entry that is unreadable or resolves to nothing. */
export function nodeFieldFindings(node: Pick<GraphNode, "id" | "type" | "label">, trace: FieldTrace, path?: string): ValidationFinding[] {
  if (node.type !== "query" && node.type !== "event") return [];
  const subject = `${node.type === "query" ? "Query" : "Event"} "${node.label}"`;
  const finding = (severity: ValidationSeverity, check: string, message: string): ValidationFinding =>
    ({ id: `${check}:${node.id}:${message}`, severity, check, message, path, nodeId: node.id });
  const missing = node.type === "query"
    ? { severity: "warning" as const, check: "P1", hint: "No Event in from_events has it. Declare it in field_sources." }
    : { severity: "info" as const, check: "P2", hint: "No producing Command has it. Declare it in field_sources, or as generated." };
  return [
    ...trace.fields.filter((field) => !field.sourced).map(({ field }) => finding(missing.severity, missing.check, `${subject} field "${field}" has no source. ${missing.hint}`)),
    ...[...new Set(trace.problems)].map((problem) => finding("error", "P3", `${subject}: ${problem}`))
  ];
}

export function fieldSourceFindings(project: EventModelProject): ValidationFinding[] {
  const paths = new Map(project.events.map((event) => [event.name, event.sourcePath]));
  const trace = fieldTracer(project.nodes, project.edges);
  return project.nodes.flatMap((node) => node.type === "query" || node.type === "event"
    ? nodeFieldFindings(node, trace(node), node.sourcePath ?? paths.get(node.label))
    : []);
}
