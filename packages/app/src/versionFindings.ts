import type { FieldTrace } from "@emviz/parser/browser";
import { nodeFieldFindings } from "@emviz/validator/browser";
import type { ProjectNode, ValidationFinding } from "./types";

const FIELD_SOURCE_CHECKS = new Set(["P1", "P2", "P3"]);

/**
 * A node's findings while Details shows its old version. The report describes the new version,
 * so the field source findings come from `trace`, the old version's own. Only a Query or an Event has one.
 */
export function oldVersionFindings(findings: ValidationFinding[], node: ProjectNode, trace: FieldTrace | undefined): ValidationFinding[] {
  return [
    ...findings.filter((finding) => !FIELD_SOURCE_CHECKS.has(finding.check)),
    ...(trace ? nodeFieldFindings(node as Parameters<typeof nodeFieldFindings>[0], trace) : [])
  ];
}
