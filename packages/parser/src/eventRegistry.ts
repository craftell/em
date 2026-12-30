import { parseFieldSources } from "./fieldSources.js";
import { parseYamlSource } from "./yamlSource.js";
import type { EventRegistryEntry, ModelIssue } from "./types.js";

type RawEventsFile = {
  events?: Record<string, { fields?: unknown; field_sources?: unknown; description?: unknown; domain?: unknown }> | null;
} & Record<string, unknown>;

export function parseEventsText(sourcePath: string, content: string): { events: EventRegistryEntry[]; issues: ModelIssue[] } {
  const raw = parseYamlSource(sourcePath, content) as RawEventsFile | null;
  // YAML reads a key with nothing under it as null, so a Registry without Events may have null here, not {}.
  const eventMap = typeof raw?.events === "object"
    ? raw.events ?? {}
    : (raw as Record<string, { fields?: unknown; field_sources?: unknown; description?: unknown; domain?: unknown }> | null) ?? {};
  const issues: ModelIssue[] = [];
  const events = Object.entries(eventMap).map(([name, entry]) => {
    const value = entry?.domain;
    const domain = typeof value === "string" && value.length > 0 && value.trim() === value ? value : undefined;
    if (value !== undefined && value !== null && value !== "" && domain === undefined) {
      issues.push({ check: "F1", path: sourcePath, message: `Event "${name}" domain must be a nonempty identifier without surrounding whitespace.` });
    }
    const fieldSources = parseFieldSources(entry?.field_sources, "event");
    return {
      name,
      fields: typeof entry?.fields === "string" ? entry.fields : undefined,
      description: typeof entry?.description === "string" ? entry.description : undefined,
      ...(domain === undefined ? {} : { domain }),
      ...(fieldSources === undefined ? {} : { fieldSources }),
      sourcePath
    };
  });
  return { events, issues };
}
