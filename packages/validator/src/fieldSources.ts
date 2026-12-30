import { fieldTracer } from "@emviz/parser/browser";
import type { EventModelProject, GraphNode } from "@emviz/parser";
import type { ValidationFinding, ValidationSeverity } from "./browser.js";

/** P1 and P2: a Query or Event field with no source. P3: a `field_sources` entry that is unreadable or resolves to nothing. */
export function fieldSourceFindings(project: EventModelProject): ValidationFinding[] {
  const paths = new Map(project.events.map((event) => [event.name, event.sourcePath]));
  const trace = fieldTracer(project.nodes, project.edges);
  return project.nodes.flatMap((node: GraphNode) => {
    if (node.type !== "query" && node.type !== "event") return [];
    const subject = `${node.type === "query" ? "Query" : "Event"} "${node.label}"`;
    const path = node.sourcePath ?? paths.get(node.label);
    const finding = (severity: ValidationSeverity, check: string, message: string): ValidationFinding =>
      ({ id: `${check}:${node.id}:${message}`, severity, check, message, path, nodeId: node.id });
    const { fields, problems } = trace(node);
    const missing = node.type === "query"
      ? { severity: "warning" as const, check: "P1", hint: "No Event in from_events has it. Declare it in field_sources." }
      : { severity: "info" as const, check: "P2", hint: "No producing Command has it. Declare it in field_sources, or as generated." };
    return [
      ...fields.filter((field) => !field.sourced).map(({ field }) => finding(missing.severity, missing.check, `${subject} field "${field}" has no source. ${missing.hint}`)),
      ...[...new Set(problems)].map((problem) => finding("error", "P3", `${subject}: ${problem}`))
    ];
  });
}
