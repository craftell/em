/** What the diff reports that no graph node carries: Timelines, orders and the registries' own entries. */
import type { Business, EventModelProject, SceneDeclarations, SceneLinks, StoryModel, TimelineModel, TimelineStep } from "@emviz/parser";
import { businessLabels } from "@emviz/parser/browser";
import { stableJson } from "./stableJson.js";

export type ModelChangeItem = { place?: string; title: string; before: string[]; after: string[] };
export type ModelChange = {
  kind: "timeline" | "business-map" | "story" | "slice" | "actor" | "status" | "model";
  name: string;
  status: "added" | "removed" | "changed";
  items: ModelChangeItem[];
};

/** `key` decides whether a value differs; `lines` is how it reads. */
type Value = { key: unknown; lines: string[] };
type Values = Map<string, Value>;

/** What identifies a Story without an ID is its file, as in the viewer's layout. Its name can change or repeat. */
export function storyKey(story: StoryModel): string {
  return story.id ?? story.path;
}

function differing(before: Values, after: Values, place?: string): ModelChangeItem[] {
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((title) => {
    const previous = before.get(title), next = after.get(title);
    if (previous && next && stableJson(previous.key) === stableJson(next.key)) return [];
    return [{ ...(place === undefined ? {} : { place }), title, before: previous?.lines ?? [], after: next?.lines ?? [] }];
  });
}

/** One row when the items in both versions stand in another order. An added or removed item alone moves none. */
function reordered(title: string, before: readonly [string, string][], after: readonly [string, string][]): ModelChangeItem[] {
  const beforeIds = new Set(before.map(([id]) => id)), afterIds = new Set(after.map(([id]) => id));
  const previous = before.filter(([id]) => afterIds.has(id)), next = after.filter(([id]) => beforeIds.has(id));
  if (stableJson(previous.map(([id]) => id)) === stableJson(next.map(([id]) => id))) return [];
  return [{ title, before: previous.map(([, name]) => name), after: next.map(([, name]) => name) }];
}

function set(values: Values, title: string, key: unknown, lines: string[]): void {
  values.set(title, { key, lines });
}

const json = (value: unknown) => typeof value === "string" ? value : stableJson(value);

type Ref = { scene: { featureId: string; timelineId: string; stepId: string }; event: string; field: string };
type Resolution = { status: "resolved" } | { status: "broken"; reason: string } | undefined;

const broken = (resolution: Resolution) => resolution?.status === "broken" ? ` (broken: ${resolution.reason})` : "";

function sceneText(timeline: TimelineModel, scene: Ref["scene"]): string {
  const [featureId, timelineId] = JSON.parse(timeline.id) as [string, string];
  return scene.featureId === featureId && scene.timelineId === timelineId
    ? scene.stepId : `${scene.featureId}/${scene.timelineId}/${scene.stepId}`;
}

/**
 * A reference reads as its scene, Event and field, and says when it no longer resolves: an edit elsewhere can
 * break it while the Timeline stays as written.
 */
function refValue(timeline: TimelineModel, ref: Ref, resolution: Resolution): { key: unknown; line: string } {
  return {
    key: [ref.scene, ref.event, ref.field, broken(resolution)],
    line: `${sceneText(timeline, ref.scene)} · ${ref.event}.${ref.field}${broken(resolution)}`
  };
}

function sorted(entries: { key: unknown; line: string }[]): Value {
  const ordered = [...entries].sort((a, b) => stableJson(a.key).localeCompare(stableJson(b.key)));
  return { key: ordered.map((entry) => entry.key), lines: ordered.map((entry) => entry.line) };
}

function linkValues(values: Values, timeline: TimelineModel, declared: SceneDeclarations | undefined, links: SceneLinks | undefined): void {
  if (!declared) return;
  // resolveSceneLinks keeps the written order, so a declaration and its resolution share an index.
  declared.valueSources.forEach(({ to, from }, index) => {
    const resolved = links?.values[index];
    const title = `Value source of ${to.kind} ${to.name}.${to.field}`;
    const entries = from.map((ref, position) => refValue(timeline, ref, resolved?.from[position]));
    const source = sorted(entries);
    const receiver = broken(resolved?.receiver);
    // A field written twice keeps both entries.
    const known = values.get(title);
    set(values, title, [known?.key, source.key, receiver], [...(known?.lines ?? []), ...source.lines.map((line) => line + (receiver && ` · receiver${receiver}`))]);
  });
  if (declared.branches.length) {
    const entries = declared.branches.map(({ condition, to, basis, basisMalformed }, index) => {
      const resolved = links?.outcomes[index];
      const bases = sorted(basis.map((ref, position) => refValue(timeline, ref, resolved?.basis[position])));
      const bad = basisMalformed.map((item) => item.message).sort();
      const notes = [...bases.lines, ...bad];
      return {
        key: [condition, to, bases.key, bad, broken(resolved?.to)],
        line: `${condition} → ${sceneText(timeline, to)}${broken(resolved?.to)}${notes.length ? ` (basis: ${notes.join(", ")})` : ""}`
      };
    });
    const branches = sorted(entries);
    set(values, "Branches", branches.key, branches.lines);
  }
  declared.eventValues.forEach(({ event, field, value }, index) => {
    const reason = broken(links?.eventValues[index]);
    set(values, `Event value ${event}.${field}`, [value, reason], [JSON.stringify(value) + reason]);
  });
  if (declared.examples) {
    const examples = sorted(declared.examples.map(({ name }, index) => {
      const reason = broken(links?.examples?.[index]);
      return { key: [name, reason], line: name + reason };
    }));
    // No list shows every scenario of the Slice, and an empty one shows none.
    set(values, "Examples", examples.key, examples.lines.length ? examples.lines : ["none"]);
  }
  if (declared.malformed.length) {
    const entries = sorted(declared.malformed.map(({ message, target }) => {
      const line = target ? `${target.kind} ${target.name}.${target.field}: ${message}` : message;
      return { key: line, line };
    }));
    set(values, "Unreadable entries", entries.key, entries.lines);
  }
}

function stepValues(project: EventModelProject, timeline: TimelineModel, step: TimelineStep): Values {
  const values: Values = new Map();
  const story = project.stories.find((item) => item.id === step.storyId);
  set(values, "Story", step.storyId, [story?.name ?? step.storyId]);
  if (step.slice !== undefined) set(values, "Slice", step.slice, [sliceTitle(project, step.slice)]);
  if (step.after.length) set(values, "After", [...step.after].sort(), [...step.after].sort());
  const state = step.screenState;
  if (state) {
    set(values, "Screen state ID", state.id, [state.id]);
    set(values, "Screen state name", state.name, [state.name]);
    if (state.values) set(values, "Screen state values", state.values, Object.entries(state.values).map(([name, value]) => `${name}: ${json(value)}`));
  }
  linkValues(values, timeline, step.links, project.sceneLinks?.[step.occurrenceId ?? ""]);
  return values;
}

function sliceTitle(project: EventModelProject, path: string): string {
  return project.slices.find((slice) => slice.path === path)?.title ?? path;
}

function stepName(project: EventModelProject, step: TimelineStep): string {
  const of = step.slice === undefined
    ? project.stories.find((item) => item.id === step.storyId)?.name
    : sliceTitle(project, step.slice);
  return of === undefined ? step.id : `${step.id} · ${of}`;
}

/** The whole of an added or removed step, so that nothing it held goes unnamed. */
function stepLines(project: EventModelProject, timeline: TimelineModel, step: TimelineStep): string[] {
  return [...stepValues(project, timeline, step)].map(([title, value]) => `${title}: ${value.lines.join(", ")}`);
}

function timelineChange(base: EventModelProject, target: EventModelProject, before: TimelineModel | undefined, after: TimelineModel | undefined): ModelChange[] {
  const items: ModelChangeItem[] = [];
  if (before && after && before.name !== after.name) items.push({ title: "Name", before: [before.name], after: [after.name] });
  const previous = new Map(before?.steps.map((step) => [step.id, step]));
  const next = new Map(after?.steps.map((step) => [step.id, step]));
  for (const step of after?.steps ?? []) {
    const old = previous.get(step.id);
    if (!old) items.push({ place: stepName(target, step), title: "Step added", before: [], after: stepLines(target, after!, step) });
    else items.push(...differing(stepValues(base, before!, old), stepValues(target, after!, step), stepName(target, step)));
  }
  for (const step of before?.steps ?? []) {
    if (!next.has(step.id)) items.push({ place: stepName(base, step), title: "Step removed", before: stepLines(base, before!, step), after: [] });
  }
  if (before && after) {
    const ids = (timeline: TimelineModel) => timeline.steps.map((step): [string, string] => [step.id, step.id]);
    items.push(...reordered("Step order", ids(before), ids(after)));
  }
  const status = !before ? "added" : !after ? "removed" : "changed";
  return status === "changed" && !items.length ? [] : [{ kind: "timeline", name: (after ?? before)!.name, status, items }];
}

function registryChanges<T>(kind: ModelChange["kind"], before: readonly T[], after: readonly T[], id: (item: T) => string, name: (item: T) => string, values: (item: T) => Values): ModelChange[] {
  const previous = new Map(before.map((item) => [id(item), item]));
  const next = new Map(after.map((item) => [id(item), item]));
  return [...new Set([...next.keys(), ...previous.keys()])].flatMap((key) => {
    const old = previous.get(key), current = next.get(key);
    const items = differing(old ? values(old) : new Map(), current ? values(current) : new Map());
    if (old && current && !items.length) return [];
    return [{ kind, name: name((current ?? old)!), status: !old ? "added" as const : !current ? "removed" as const : "changed" as const, items }];
  });
}

const plain = (entries: [string, string][]): Values => new Map(entries.map(([title, value]) => [title, { key: value, lines: [value] }]));

const listed = (project: EventModelProject) => project.businessMap?.businesses.filter((business) => business.onMap) ?? [];

type MapState = "drawn" | "invalid" | "absent";
const mapState = (project: EventModelProject): MapState =>
  project.businessMap ? "drawn" : project.invalidBusinessMap !== undefined ? "invalid" : "absent";
const mapStatus = (base: MapState, target: MapState) => base === "absent" ? "added" : target === "absent" ? "removed" : "changed";

/** A map with a finding has no order to compare, so the findings of the two versions stand in for it. */
function undrawnMapChange(base: EventModelProject, target: EventModelProject): ModelChange[] {
  const lines = (project: EventModelProject) => {
    if (project.businessMap) return ["No findings"];
    if (project.invalidBusinessMap === undefined) return ["No business map file"];
    return project.modelIssues?.filter((issue) => issue.check === "F3").map((issue) => `${issue.path}: ${issue.message}`) ?? [];
  };
  const before = lines(base), after = lines(target);
  const sameFindings = before.join("\n") === after.join("\n");
  // The same text can gain or lose a finding when the features it names change.
  if (sameFindings && base.invalidBusinessMap === target.invalidBusinessMap) return [];
  const title = sameFindings ? "File edited, findings unchanged" : "Check result";
  return [{ kind: "business-map", name: "Business map", status: mapStatus(mapState(base), mapState(target)), items: [{ title, before, after }] }];
}

/** Each arrow of the business map reads as the business it comes from and its branch name. */
function businessMapChanges(base: EventModelProject, target: EventModelProject): ModelChange[] {
  if (mapState(base) === "invalid" || mapState(target) === "invalid") return undrawnMapChange(base, target);
  if (!base.businessMap && !target.businessMap) return [];
  const beforeLabels = businessLabels(base.businessMap?.businesses ?? []);
  const afterLabels = businessLabels(target.businessMap?.businesses ?? []);
  const arrows = (labels: Map<string, string>, business: Business): Value => {
    const links = [...business.after].sort((a, b) => a.feature.localeCompare(b.feature));
    return {
      key: links.map((link) => [link.feature, link.condition ?? null]),
      lines: links.map((link) => (labels.get(link.feature) ?? link.feature) + (link.condition === undefined ? "" : ` (${link.condition})`))
    };
  };
  const previous = new Map(listed(base).map((business) => [business.id, business]));
  const next = new Map(listed(target).map((business) => [business.id, business]));
  const items: ModelChangeItem[] = [];
  for (const business of next.values()) {
    const old = previous.get(business.id);
    const after = arrows(afterLabels, business);
    const label = afterLabels.get(business.id)!;
    if (!old) items.push({ title: "Business added", before: [], after: [label, ...after.lines.map((line) => `After: ${line}`)] });
    else items.push(...differing(new Map([["After", arrows(beforeLabels, old)]]), new Map([["After", after]]), label));
  }
  for (const business of previous.values()) {
    if (!next.has(business.id)) items.push({ title: "Business removed", before: [beforeLabels.get(business.id)!, ...arrows(beforeLabels, business).lines.map((line) => `After: ${line}`)], after: [] });
  }
  const names = (project: EventModelProject, labels: Map<string, string>) => listed(project).map((business): [string, string] => [business.id, labels.get(business.id)!]);
  items.push(...reordered("Business order", names(base, beforeLabels), names(target, afterLabels)));
  const status = mapStatus(mapState(base), mapState(target));
  return status === "changed" && !items.length ? [] : [{ kind: "business-map", name: "Business map", status, items }];
}

/** `base` carries the target's Story names, as diffEventModelProjects gives it. */
export function modelChanges(base: EventModelProject, target: EventModelProject): ModelChange[] {
  const changes: ModelChange[] = [];
  const previousTimelines = new Map((base.timelines ?? []).map((timeline) => [timeline.id, timeline]));
  const nextTimelines = new Map((target.timelines ?? []).map((timeline) => [timeline.id, timeline]));
  for (const timeline of target.timelines ?? []) changes.push(...timelineChange(base, target, previousTimelines.get(timeline.id), timeline));
  for (const timeline of base.timelines ?? []) {
    if (!nextTimelines.has(timeline.id)) changes.push(...timelineChange(base, target, timeline, undefined));
  }

  changes.push(...businessMapChanges(base, target));

  const previousStories = new Map(base.stories.map((story) => [storyKey(story), story]));
  for (const story of target.stories) {
    const old = previousStories.get(storyKey(story));
    if (!old) continue;
    const titles = (project: EventModelProject, paths: string[]) => paths.map((path): [string, string] => [path, sliceTitle(project, path)]);
    const items = reordered("Slice order", titles(base, old.slices), titles(target, story.slices));
    if (items.length) changes.push({ kind: "story", name: story.name, status: "changed", items });
  }

  const previousSlices = new Map(base.slices.map((slice) => [slice.path, slice]));
  for (const slice of target.slices) {
    const old = previousSlices.get(slice.path);
    if (!old) continue;
    // A name can repeat in one Slice, so the occurrence is part of which item this is.
    const named = (items: readonly { name?: string }[]) => {
      const seen = new Map<string, number>();
      return items.map((item, index): [string, string] => {
        const name = item.name ?? `Case ${index + 1}`;
        const occurrence = seen.get(name) ?? 0;
        seen.set(name, occurrence + 1);
        return [stableJson([item.name ?? index, occurrence]), name];
      });
    };
    const items = [
      ...reordered("Command order", named(old.commands), named(slice.commands)),
      ...reordered("Query order", named(old.queries), named(slice.queries)),
      ...reordered("Scenario order", named(old.gwt), named(slice.gwt))
    ];
    if (items.length) changes.push({ kind: "slice", name: slice.title, status: "changed", items });
  }

  changes.push(...registryChanges("actor", base.actors ?? [], target.actors ?? [], (actor) => actor.id, (actor) => actor.name,
    (actor) => plain([["Name", actor.name], ["Color", actor.color]])));
  // A model lists its statuses only while a Slice writes one, so one side alone says nothing about the config.
  if (base.sliceStatuses && target.sliceStatuses) {
    changes.push(...registryChanges("status", base.sliceStatuses, target.sliceStatuses, (status) => status.id, (status) => status.name,
      (status) => plain([["Name", status.name], ["Color", status.color], ["Counts as", status.countsAs]])));
  }

  const names = <T>(items: readonly T[] | undefined, id: (item: T) => string, name: (item: T) => string) =>
    (items ?? []).map((item): [string, string] => [id(item), name(item)]);
  const orders = [
    ...reordered("Story order", names(base.stories, storyKey, (story) => story.name), names(target.stories, storyKey, (story) => story.name)),
    ...reordered("Event order", names(base.events, (event) => event.name, (event) => event.name), names(target.events, (event) => event.name, (event) => event.name)),
    ...reordered("Actor order", names(base.actors, (actor) => actor.id, (actor) => actor.name), names(target.actors, (actor) => actor.id, (actor) => actor.name)),
    ...reordered("Timeline order", names(base.timelines, (timeline) => timeline.id, (timeline) => timeline.name), names(target.timelines, (timeline) => timeline.id, (timeline) => timeline.name)),
    ...reordered("Status order", names(base.sliceStatuses, (status) => status.id, (status) => status.name), names(target.sliceStatuses, (status) => status.id, (status) => status.name))
  ];
  if (orders.length) changes.push({ kind: "model", name: "Model", status: "changed", items: orders });
  return changes;
}
