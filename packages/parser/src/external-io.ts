import type { ExternalIO, ModelIssue } from "./types.js";

export function parseExternalIO(raw: unknown, path = ""): { entries: ExternalIO[]; issues: ModelIssue[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, "external_io")) return { entries: [], issues: [] };
  const screen = raw as Record<string, unknown>;
  const issues: ModelIssue[] = [];
  const issue = (message: string) => issues.push({ check: "L11", path, message });
  if (screen.type !== "system") {
    issue("screen.external_io is only supported on system processors.");
    return { entries: [], issues };
  }
  if (!Array.isArray(screen.external_io)) {
    issue("screen.external_io must be an array.");
    return { entries: [], issues };
  }
  const entries: ExternalIO[] = [];
  const seen = new Set<string>();
  for (const [index, value] of screen.external_io.entries()) {
    const prefix = `screen.external_io[${index}]`;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      issue(`${prefix} must be a mapping.`);
      continue;
    }
    const { direction, system, signal } = value as Record<string, unknown>;
    if ((direction !== "in" && direction !== "out") || typeof system !== "string" || !system.trim() || system !== system.trim() || typeof signal !== "string" || !signal.trim() || signal !== signal.trim()) {
      issue(`${prefix} requires direction in or out, a nonempty system identifier, and a nonempty signal.`);
      continue;
    }
    const key = JSON.stringify([direction, system, signal]);
    if (seen.has(key)) {
      issue(`${prefix} duplicates an earlier declaration.`);
      continue;
    }
    seen.add(key);
    entries.push({ direction, system, signal });
  }
  return { entries, issues };
}
