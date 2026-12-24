import { createHash } from "node:crypto";
import { parse } from "yaml";
import { parseFieldNames, type EventModelProject, type GwtItemRef, type ScreenState } from "@emviz/parser";

export type Scalar = string | number | boolean | null;
export type ExampleRef = { occurrenceId: string | null; sourcePath: string; name: string };
export type ItemRef = { section: "given" | "when" | "then"; index: number; type: string; name: string };
export type ExampleItem = ItemRef & { knownFields: string[]; values: Record<string, Scalar> | "unreadable" };
export type ExampleContext = { scene: { occurrenceId: string; state?: ScreenState } | null; name: string; description?: string; items: ExampleItem[] };
export type TargetProblem = "scene-not-found" | "not-shown-in-scene" | "unknown-scenario" | "ambiguous-scenario";
export type Resolution = { status: "resolved"; context: ExampleContext; definitions: unknown[]; alsoShownIn: string[] } | { status: "broken"; reason: TargetProblem };
export type Change = ItemRef & { field: string; before?: Scalar; after: Scalar };
export type Outcome = { kind: "reply" | "clarification"; text: string } | { kind: "unsupported" } | { kind: "proposal"; text: string; changes: Change[] } | { kind: "rejected"; reason: string };

const sections = ["given", "when", "then"] as const;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const scalar = (value: unknown): value is Scalar => value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, required: string[], optional: string[] = []) => required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

function values(fields?: string): ExampleItem["values"] {
  if (!fields?.trim()) return {};
  try {
    const parsed: unknown = parse(fields, { uniqueKeys: true });
    return record(parsed) && Object.values(parsed).every(scalar) ? parsed as Record<string, Scalar> : "unreadable";
  } catch { return "unreadable"; }
}

export function resolveExample(project: EventModelProject, ref: ExampleRef): Resolution {
  const broken = (reason: TargetProblem): Resolution => ({ status: "broken", reason });
  const steps = (project.timelines ?? []).flatMap((timeline) => timeline.steps.flatMap((step) => step.occurrenceId ? [{ ...step, occurrenceId: step.occurrenceId }] : []));
  const shows = (step: typeof steps[number]) =>
    (step.slice ? [step.slice] : project.stories.find((story) => story.id === step.storyId)?.slices ?? []).includes(ref.sourcePath) &&
    (!step.links?.examples || step.links.examples.some((item) => item.name === ref.name));
  const step = steps.find((item) => item.occurrenceId === ref.occurrenceId);
  if (ref.occurrenceId !== null && !step) return broken("scene-not-found");
  if (step && !shows(step)) return broken("not-shown-in-scene");
  const slice = project.slices.find((item) => item.path === ref.sourcePath);
  const matches = slice?.gwt.filter((item) => item.name === ref.name) ?? [];
  if (!slice || !matches.length) return broken("unknown-scenario");
  if (matches.length > 1) return broken("ambiguous-scenario");
  const known = (item: GwtItemRef): string[] => {
    if (item.type === "event") return parseFieldNames(project.events.find((event) => event.name === item.name)?.fields);
    const definitions = (item.type === "command" ? slice.commands : item.type === "query" ? slice.queries : []).filter((entry) => entry.name === item.name);
    return definitions.length === 1 ? parseFieldNames(definitions[0].fields) : [];
  };
  const entries = sections.flatMap((section) => matches[0][section]);
  const definitions = entries.map((item) => ({
    fields: item.type === "event" ? project.events.find((event) => event.name === item.name)?.fields : (item.type === "command" ? slice.commands : item.type === "query" ? slice.queries : []).filter((entry) => entry.name === item.name).map((entry) => entry.fields),
    ...(values(item.fields) === "unreadable" ? { unreadableValues: item.fields } : {})
  }));
  const items = sections.flatMap((section) => matches[0][section].map((item, index): ExampleItem => ({ section, index, type: item.type ?? "", name: item.name ?? "", knownFields: known(item), values: values(item.fields) })) );
  return {
    status: "resolved",
    definitions,
    context: {
      scene: step ? { occurrenceId: step.occurrenceId, ...(step.screenState ? { state: step.screenState } : {}) } : null,
      name: ref.name, ...(matches[0].description ? { description: matches[0].description } : {}), items
    },
    alsoShownIn: steps.filter((item) => item !== step && shows(item)).map((item) => item.occurrenceId)
  };
}

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : record(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, canonical(item)])) : value;
export const contextDigest = (context: unknown): string => createHash("sha256").update(JSON.stringify(canonical(context))).digest("hex");

export type BasedOn = { model: string; target: string; definitions?: string };
export type Freshness = { state: "current" | "changed-elsewhere" | "target-changed" | "unreadable" } | { state: "target-missing"; reason: TargetProblem };
export function freshness(basedOn: BasedOn, ref: ExampleRef, now: { project: EventModelProject; revision: string } | undefined): Freshness {
  if (!now) return { state: "unreadable" };
  if (now.revision === basedOn.model) return { state: "current" };
  const target = resolveExample(now.project, ref);
  if (target.status === "broken") return { state: "target-missing", reason: target.reason };
  return { state: contextDigest(target.context) === basedOn.target && basedOn.definitions === contextDigest(target.definitions) ? "changed-elsewhere" : "target-changed" };
}

export function readOutcome(context: ExampleContext, value: unknown): Outcome {
  const rejected = (reason: string): Outcome => ({ kind: "rejected", reason });
  if (!record(value)) return rejected("invalid-shape");
  if (keys(value, ["kind"]) && value.kind === "unsupported") return { kind: "unsupported" };
  if (keys(value, ["kind", "text"]) && (value.kind === "reply" || value.kind === "clarification") && text(value.text)) return value.text.length <= 1000 ? { kind: value.kind, text: value.text } : rejected("too-large");
  if (!keys(value, ["kind", "text", "changes"]) || value.kind !== "proposal" || !text(value.text) || !Array.isArray(value.changes) || !value.changes.length) return rejected("invalid-shape");
  if (value.text.length > 1000 || value.changes.length > 20) return rejected("too-large");
  const changes: Change[] = [];
  for (const entry of value.changes) {
    if (!record(entry) || !keys(entry, ["section", "index", "type", "name", "field", "after"], ["before"]) || !text(entry.field) || !scalar(entry.after)) return rejected("invalid-shape");
    const item = context.items.find((candidate) => candidate.section === entry.section && candidate.index === entry.index);
    if (!item) return rejected("unknown-item");
    if (item.type !== entry.type || item.name !== entry.name) return rejected("item-mismatch");
    if (!item.knownFields.includes(entry.field)) return rejected("unknown-field");
    if (item.values === "unreadable") return rejected("unreadable-item");
    const before = Object.hasOwn(item.values, entry.field) ? item.values[entry.field] : undefined;
    if (before !== entry.before || Object.hasOwn(entry, "before") !== (before !== undefined)) return rejected("before-mismatch");
    if (before === entry.after) return rejected("no-change");
    if (typeof entry.after === "string" && (entry.after.length > 200 || /[\r\n]/.test(entry.after))) return rejected("too-large");
    if (changes.some((other) => other.section === item.section && other.index === item.index && other.field === entry.field)) return rejected("duplicate-change");
    changes.push({ section: item.section, index: item.index, type: item.type, name: item.name, field: entry.field, ...(before === undefined ? {} : { before }), after: entry.after });
  }
  return { kind: "proposal", text: value.text, changes };
}
