import { parseYamlSource } from "./yamlSource.js";

export type DocumentKind = "business-map" | "slice" | "story" | "feature" | "events" | "actors" | "graph" | "config";

type Mapping = Record<string, unknown>;

function isMapping(value: unknown): value is Mapping {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const configKeys = ["language", "paths", "notes"];

// Every key is checked because other formats, such as OpenAPI, also have a paths mapping.
const onlyKeys = (raw: Mapping, keys: string[]) => Object.keys(raw).length > 0 && Object.keys(raw).every((key) => keys.includes(key));

// The first match decides. A Slice comes first because an old one may still have a top-level events key.
const shapes: [DocumentKind, (raw: Mapping) => boolean][] = [
  ["business-map", (raw) => raw.kind === "business-map"],
  ["slice", (raw) => raw.slice !== undefined || isMapping(raw.screen)],
  ["story", (raw) => Array.isArray(raw.slices)],
  ["feature", (raw) => Array.isArray(raw.stories)],
  ["events", (raw) => raw.events === null || isMapping(raw.events)],
  ["actors", (raw) => isMapping(raw.actors)],
  ["graph", (raw) => isMapping(raw.model) && isMapping(raw.nodes)],
  ["config", (raw) => onlyKeys(raw, configKeys)],
  // An Event Registry may omit the events key and list the Events at the top level.
  ["events", (raw) => Object.keys(raw).length > 0 && Object.values(raw).every((event) =>
    isMapping(event) && [event.fields, event.description, event.domain].some((value) => typeof value === "string"))],
  // After the registry, which may name an Event slice_statuses.
  ["config", (raw) => onlyKeys(raw, [...configKeys, "slice_statuses"])]
];

/** Tells what an Event Model file is from its content alone. */
export function documentKind(file: { path: string; content: string }): DocumentKind | undefined {
  // A broken or mistyped map must not stop the other files from loading, so its fixed name is enough where the
  // content says nothing else. Its parser reports it.
  const byName = /(^|\/)business-map\.yaml$/.test(file.path) ? "business-map" : undefined;
  let raw: unknown;
  try {
    raw = parseYamlSource(file.path, file.content);
  } catch (error) {
    if (byName) return byName;
    throw error;
  }
  return (isMapping(raw) ? shapes.find(([, matches]) => matches(raw))?.[0] : undefined) ?? byName;
}
