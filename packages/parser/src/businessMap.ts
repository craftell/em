import YAML from "yaml";
import type { BusinessLink, BusinessMapModel, ModelIssue, StoryModel } from "./types.js";

export type Feature = { id: string; name: string };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;

/** The features that follow each other in a circle, first repeated at the end, if any do. */
function findCycle(after: ReadonlyMap<string, readonly BusinessLink[]>): string[] | undefined {
  const done = new Set<string>();
  const trail: string[] = [];
  const visit = (id: string): string[] | undefined => {
    const start = trail.indexOf(id);
    if (start >= 0) return [...trail.slice(start), id].reverse();
    if (done.has(id)) return undefined;
    trail.push(id);
    for (const link of after.get(id) ?? []) {
      const cycle = visit(link.feature);
      if (cycle) return cycle;
    }
    trail.pop();
    done.add(id);
    return undefined;
  };
  for (const id of after.keys()) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return undefined;
}

/** A map with any finding is left out whole, so that no half of an order is ever drawn. */
export function parseBusinessMap(
  file: { path: string; content: string },
  features: readonly Feature[],
  stories: readonly StoryModel[]
): { businessMap?: BusinessMapModel; issues: ModelIssue[] } {
  const issues: ModelIssue[] = [];
  const issue = (message: string) => issues.push({ check: "F3", path: file.path, message });
  const failed = () => ({ issues });
  let raw: unknown;
  try {
    raw = YAML.parse(file.content);
  } catch (error) {
    issue(`Invalid business map YAML: ${error instanceof Error ? error.message : String(error)}`);
    return failed();
  }
  if (!record(raw) || raw.kind !== "business-map" || raw.schema_version !== 1) {
    issue('Business map requires kind "business-map" and schema_version 1.');
    return failed();
  }
  if (!Array.isArray(raw.features) || raw.features.length === 0) {
    issue("Business map features must be a nonempty array.");
    return failed();
  }

  const names = new Map(features.map((feature) => [feature.id, feature.name]));
  const listed = new Set(raw.features.flatMap((entry) => record(entry) && identifier(entry.feature) ? [entry.feature] : []));
  const after = new Map<string, BusinessLink[]>();
  for (const entry of raw.features) {
    if (!record(entry) || !identifier(entry.feature)) {
      issue("Each business map entry requires a feature id.");
      continue;
    }
    const id = entry.feature;
    if (after.has(id)) {
      issue(`Business map lists feature "${id}" more than once.`);
      continue;
    }
    const links: BusinessLink[] = [];
    after.set(id, links);
    if (!names.has(id)) issue(`Business map lists unknown feature "${id}".`);
    if (entry.after === undefined) continue;
    if (!Array.isArray(entry.after)) {
      issue(`Business map feature "${id}" after must be an array.`);
      continue;
    }
    for (const item of entry.after) {
      const previous = record(item) ? item.feature : item;
      const condition = record(item) ? item.condition : undefined;
      if (!identifier(previous)) {
        issue(`Business map feature "${id}" after entries must be a feature id, or a mapping with feature and condition.`);
        continue;
      }
      if (condition !== undefined && !identifier(condition)) {
        issue(`Business map feature "${id}" condition after "${previous}" must be nonempty text.`);
        continue;
      }
      if (links.some((link) => link.feature === previous)) {
        issue(`Business map feature "${id}" repeats predecessor "${previous}".`);
        continue;
      }
      if (!names.has(previous)) issue(`Business map feature "${id}" follows unknown feature "${previous}".`);
      else if (!listed.has(previous)) issue(`Business map feature "${id}" follows "${previous}", which the map does not list.`);
      links.push({ feature: previous, ...(condition === undefined ? {} : { condition }) });
    }
  }
  const cycle = findCycle(after);
  if (cycle) issue(`Business map contains a cycle: ${cycle.join(" -> ")}.`);
  if (issues.length) return failed();

  const storyIds = (id: string) => stories.flatMap((story) => story.id && (JSON.parse(story.id) as [string])[0] === id ? [story.id] : []);
  const business = (id: string, onMap: boolean) => ({ id, name: names.get(id)!, storyIds: storyIds(id), after: after.get(id) ?? [], onMap });
  return {
    businessMap: {
      path: file.path,
      businesses: [
        ...[...after.keys()].map((id) => business(id, true)),
        ...features.filter((feature) => !after.has(feature.id)).map((feature) => business(feature.id, false))
      ]
    },
    issues
  };
}
