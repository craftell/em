import { fieldSourceFindings } from "@emviz/validator/browser";
import type { EventModelProject, ValidationFinding } from "./types";

const FIELD_SOURCE_CHECKS = new Set(["P1", "P2", "P3"]);

/**
 * A node's findings while Details shows its old version. The report describes the new version,
 * so the field source findings are made again from `before`, the model that version belongs to.
 */
export function oldVersionFindings(findings: ValidationFinding[], before: EventModelProject, nodeId: string): ValidationFinding[] {
  // The server's model and the validator's type describe the same JSON.
  const fieldFindings = fieldSourceFindings(before as unknown as Parameters<typeof fieldSourceFindings>[0]);
  return [
    ...findings.filter((finding) => !FIELD_SOURCE_CHECKS.has(finding.check)),
    ...fieldFindings.filter((finding) => finding.nodeId === nodeId)
  ];
}
