import { parseFieldNames } from "./fieldNames.js";
import type { EventModelProject, GraphNode, ModelIssue, ScreenStateValue, SliceModel, TimelineModel, TimelineStep } from "./types.js";

export type SceneRef = { featureId: string; timelineId: string; stepId: string };
export type EventFieldRef = { scene: SceneRef; event: string; field: string };
type LocatedEventFieldRef = EventFieldRef & { at: string };
export type ValueTarget = { kind: "command" | "query"; name: string; field: string };
export type Malformed = { at: string; message: string; target?: ValueTarget };

export type SceneDeclarations = {
  valueSources: { at: string; to: ValueTarget; from: LocatedEventFieldRef[] }[];
  branches: { at: string; condition: string; to: SceneRef; basis: LocatedEventFieldRef[]; basisMalformed: Malformed[] }[];
  eventValues: { event: string; field: string; value: ScreenStateValue }[];
  examples?: { name: string; at: string }[];
  malformed: Malformed[];
};

export type BrokenReason =
  | "unknown-feature" | "unknown-timeline" | "unknown-step" | "scene-without-slice"
  | "event-not-produced" | "unknown-field"
  | "unknown-target" | "ambiguous-target" | "unknown-target-field" | "duplicate-target"
  | "unknown-scenario" | "ambiguous-scenario";
export type Resolved<T> = ({ status: "resolved" } & T) | { status: "broken"; reason: BrokenReason; written: string };

export type ScenePlace = { timelineId: string; occurrenceId: string; canonicalNodeId: string };
export type EventFieldPlace = ScenePlace & { event: string; field: string; value?: ScreenStateValue };
export type SceneLinks = {
  values: { target: ValueTarget; receiver: Resolved<ScenePlace>; from: Resolved<EventFieldPlace>[] }[];
  outcomes: { condition: string; to: Resolved<ScenePlace>; basis: Resolved<EventFieldPlace>[]; basisMalformed: Malformed[] }[];
  incoming: { condition: string; from: ScenePlace; basis: Resolved<EventFieldPlace>[]; basisMalformed: Malformed[] }[];
  eventValues: Resolved<EventFieldPlace>[];
  examples?: Resolved<{ canonicalNodeId: string }>[];
  malformed: Malformed[];
};

type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;

const KEYS = ["value_sources", "branches", "event_values", "examples"] as const;

export function parseSceneDeclarations(step: Raw, own: SceneRef, hasSlice: boolean, json: (value: unknown) => value is ScreenStateValue): SceneDeclarations | undefined {
  const written = KEYS.filter((key) => step[key] !== undefined);
  if (!written.length) return undefined;
  const result: SceneDeclarations = { valueSources: [], branches: [], eventValues: [], malformed: [] };
  const bad = (at: string, message: string, target?: ValueTarget) => { result.malformed.push({ at, message, ...(target ? { target } : {}) }); return undefined; };
  if (!hasSlice) {
    for (const key of written) bad(key, "requires slice on the same step.");
    return result;
  }
  if (step.examples !== undefined) {
    result.examples = [];
    if (!Array.isArray(step.examples)) bad("examples", "must be an array of scenario names.");
    else step.examples.forEach((name, index) => {
      if (text(name)) result.examples!.push({ name, at: `examples[${index}]` });
      else bad(`examples[${index}]`, "must be a scenario name.");
    });
  }
  const scene = (value: Raw, at: string): SceneRef | undefined => {
    if (!text(value.step)) return bad(`${at}.step`, "must be a step id.");
    if (value.feature === undefined && value.timeline === undefined) return { ...own, stepId: value.step };
    if (!text(value.feature) || !text(value.timeline)) return bad(at, "another timeline requires feature, timeline and step together.");
    return { featureId: value.feature, timelineId: value.timeline, stepId: value.step };
  };
  const eventField = (value: unknown, at: string): LocatedEventFieldRef | undefined => {
    if (!record(value)) return bad(at, "must be a mapping with step, event and field.");
    if (!text(value.event)) return bad(`${at}.event`, "must be an event name.");
    if (!text(value.field)) return bad(`${at}.field`, "must be a field name.");
    const at_ = scene(value, at);
    return at_ && { scene: at_, event: value.event, field: value.field, at };
  };
  const list = (key: string, value: unknown): unknown[] => {
    if (value === undefined) return [];
    if (Array.isArray(value)) return value;
    bad(key, "must be an array.");
    return [];
  };
  list("value_sources", step.value_sources).forEach((entry, index) => {
    const at = `value_sources[${index}]`;
    if (!record(entry) || !record(entry.to)) return bad(`${at}.to`, "must name a command or query and a field.");
    const { command, query, field } = entry.to;
    if ((command === undefined) === (query === undefined) || (command !== undefined && !text(command)) || (query !== undefined && !text(query)) || !text(field)) return bad(`${at}.to`, "must name exactly one command or query and a field.");
    const target: ValueTarget = { kind: text(command) ? "command" : "query", name: (text(command) ? command : query) as string, field };
    if (!Array.isArray(entry.from) || !entry.from.length) {
      return bad(`${at}.from`, "must be a nonempty array.", target);
    }
    const malformedStart = result.malformed.length;
    const from = entry.from.map((item, position) => eventField(item, `${at}.from[${position}]`)).filter((item) => item !== undefined);
    result.malformed.slice(malformedStart).forEach((item) => { item.target = target; });
    if (from.length) result.valueSources.push({ at, to: target, from });
  });
  list("branches", step.branches).forEach((entry, index) => {
    const at = `branches[${index}]`;
    if (!record(entry) || typeof entry.condition !== "string" || !entry.condition.trim()) return bad(`${at}.condition`, "must be nonempty text.");
    if (!record(entry.to)) return bad(`${at}.to`, "must be a mapping with step.");
    const to = scene(entry.to, `${at}.to`);
    const malformedStart = result.malformed.length;
    const basis = list(`${at}.basis`, entry.basis).map((item, position) => eventField(item, `${at}.basis[${position}]`)).filter((item) => item !== undefined);
    if (to) result.branches.push({ at, condition: entry.condition, to, basis, basisMalformed: result.malformed.slice(malformedStart) });
  });
  if (step.event_values !== undefined && !record(step.event_values)) bad("event_values", "must be a mapping of event name to field values.");
  else for (const [event, fields] of Object.entries((step.event_values ?? {}) as Raw)) {
    if (!record(fields)) { bad(`event_values.${event}`, "must be a mapping of field name to value."); continue; }
    for (const [field, value] of Object.entries(fields)) {
      if (json(value)) result.eventValues.push({ event, field, value });
      else bad(`event_values.${event}.${field}`, "must be a JSON-compatible value.");
    }
  }
  return result;
}

const occurrence = (ref: SceneRef) => JSON.stringify([ref.featureId, ref.timelineId, ref.stepId]);
const sceneText = (ref: SceneRef) => `${ref.featureId}/${ref.timelineId}/${ref.stepId}`;

export function resolveSceneLinks(project: Omit<EventModelProject, "sceneLinks">): { sceneLinks: Record<string, SceneLinks>; issues: ModelIssue[] } {
  const slices = new Map(project.slices.map((slice) => [slice.path, slice]));
  const featureIds = new Set((project.stories ?? []).flatMap((story) => story.id ? [JSON.parse(story.id)[0] as string] : []));
  const timelines = new Map((project.timelines ?? []).map((timeline) => [timeline.id, timeline]));
  const eventNodes = new Map(project.nodes.filter((node) => node.type === "event").map((node) => [node.sourceName, node]));
  const sceneLinks: Record<string, SceneLinks> = {};
  const issues: ModelIssue[] = [];

  type Scene = { timeline: TimelineModel; step: TimelineStep; slice: SliceModel; occurrenceId: string };
  const broken = (reason: BrokenReason, written: string) => ({ status: "broken" as const, reason, written });
  const findScene = (ref: SceneRef): Scene | BrokenReason => {
    if (!featureIds.has(ref.featureId)) return "unknown-feature";
    const timeline = timelines.get(JSON.stringify([ref.featureId, ref.timelineId]));
    if (!timeline) return "unknown-timeline";
    const step = timeline.steps.find((item) => item.id === ref.stepId);
    if (!step) return "unknown-step";
    const slice = step.slice === undefined ? undefined : slices.get(step.slice);
    return slice ? { timeline, step, slice, occurrenceId: occurrence(ref) } : "scene-without-slice";
  };
  const nodesIn = (slice: SliceModel, type: GraphNode["type"], name: string) => project.nodes.filter((node) => node.type === type && node.sourcePath === slice.path && node.sourceName === name);
  const place = (scene: Scene, canonicalNodeId: string): ScenePlace => ({ timelineId: scene.timeline.id, occurrenceId: scene.occurrenceId, canonicalNodeId });
  const slicePlace = (scene: Scene) => place(scene, project.nodes.find((node) => node.type === "slice" && node.sourcePath === scene.slice.path)!.id);
  const eventField = (ref: EventFieldRef): Resolved<EventFieldPlace> => {
    const written = `${sceneText(ref.scene)} ${ref.event}.${ref.field}`;
    const scene = findScene(ref.scene);
    if (typeof scene === "string") return broken(scene, written);
    const event = eventNodes.get(ref.event);
    if (!scene.slice.commands.some((command) => command.produces.includes(ref.event))) return broken("event-not-produced", written);
    if (!event || !parseFieldNames(event.fields).includes(ref.field)) return broken("unknown-field", written);
    const example = scene.step.links?.eventValues.find((item) => item.event === ref.event && item.field === ref.field);
    return { status: "resolved", ...place(scene, event.id), event: ref.event, field: ref.field, ...(example ? { value: example.value } : {}) };
  };

  for (const timeline of project.timelines ?? []) for (const step of timeline.steps) {
    const declared = step.links;
    if (!declared) continue;
    const [featureId, timelineId] = JSON.parse(timeline.id) as [string, string];
    const own: SceneRef = { featureId, timelineId, stepId: step.id };
    const label = `Timeline "${timelineId}" step "${step.id}"`;
    const report = (at: string, message: string) => issues.push({ check: "F2", path: timeline.path, message: `${label} ${at}: ${message}` });
    const check = <T>(at: string, value: Resolved<T>): Resolved<T> => {
      if (value.status === "broken") report(at, `${value.reason === "unknown-timeline" ? "unknown-timeline: not found or could not be loaded" : value.reason} (${value.written}).`);
      return value;
    };
    declared.malformed.forEach((item) => report(item.at, item.message));
    const scene = findScene(own);
    const links = sceneLinks[occurrence(own)] ??= { values: [], outcomes: [], incoming: [], eventValues: [], malformed: [] };
    links.malformed = declared.malformed;
    if (typeof scene === "string") {
      if (step.slice !== undefined) report("slice", `scene-without-slice (${step.slice}).`);
      continue;
    }
    if (declared.examples !== undefined) {
      links.examples = declared.examples.map(({ name, at }) => {
        const matches = nodesIn(scene.slice, "gwt", name);
        const result: Resolved<{ canonicalNodeId: string }> = matches.length === 0 ? broken("unknown-scenario", name)
          : matches.length > 1 ? broken("ambiguous-scenario", name)
          : { status: "resolved", canonicalNodeId: matches[0].id };
        return check(at, result);
      });
    }
    const seen = new Set<string>();
    links.values = declared.valueSources.map(({ at, to, from }) => {
      const written = `${to.kind} ${to.name}.${to.field}`;
      const matches = nodesIn(scene.slice, to.kind, to.name);
      const identity = JSON.stringify([to.kind, to.name, to.field]);
      const receiver: Resolved<ScenePlace> = seen.has(identity) ? broken("duplicate-target", written)
        : matches.length === 0 ? broken("unknown-target", written)
        : matches.length > 1 ? broken("ambiguous-target", written)
        : !parseFieldNames(matches[0].fields).includes(to.field) ? broken("unknown-target-field", written)
        : { status: "resolved", ...place(scene, matches[0].id) };
      seen.add(identity);
      return { target: to, receiver: check(`${at}.to`, receiver), from: from.map((ref) => check(ref.at, eventField(ref))) };
    });
    links.outcomes = declared.branches.map(({ at, condition, to, basis, basisMalformed }) => {
      const destination = findScene(to);
      const outcome = {
        condition,
        to: check<ScenePlace>(`${at}.to`, typeof destination === "string" ? broken(destination, sceneText(to)) : { status: "resolved", ...slicePlace(destination) }),
        basis: basis.map((ref) => check(ref.at, eventField(ref))),
        basisMalformed
      };
      if (typeof destination !== "string") {
        const target = sceneLinks[destination.occurrenceId] ??= { values: [], outcomes: [], incoming: [], eventValues: [], malformed: [] };
        target.incoming.push({ condition, from: slicePlace(scene), basis: outcome.basis, basisMalformed });
      }
      return outcome;
    });
    links.eventValues = declared.eventValues.map(({ event, field }) => check(`event_values.${event}.${field}`, eventField({ scene: own, event, field })));
  }
  return { sceneLinks, issues };
}
