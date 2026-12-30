import YAML from "yaml";
import { parseScreenLink } from "./screen-link.js";
import { parseScreenMock } from "./screen-mock.js";
import { parseExternalIO } from "./external-io.js";
import { parseSceneDeclarations } from "./sceneLinks.js";
import type { Feature } from "./businessMap.js";
import type { ModelIssue, ScreenState, ScreenStateValue, StoryModel, TimelineModel } from "./types.js";

type SourceFile = { path: string; content: string };
type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function sliceReference(value: unknown): string | undefined {
  if (!identifier(value) || value.startsWith("/") || /^[A-Za-z]:/.test(value) || value.includes("\\")) return undefined;
  if (value.split("/").includes("..")) return undefined;
  const normalized = value.split("/").filter((part) => part && part !== ".").join("/");
  return normalized || undefined;
}

function jsonCompatible(value: unknown, ancestors = new Set<object>()): value is ScreenStateValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  ancestors.add(value);
  const valid = Array.isArray(value)
    ? value.every((item) => jsonCompatible(item, ancestors))
    : Object.values(value).every((item) => jsonCompatible(item, ancestors));
  ancestors.delete(value);
  return valid;
}

function parseScreenState(value: unknown, issue: (message: string) => void): ScreenState | undefined {
  if (!record(value)) {
    issue("screen_state must be a mapping.");
    return undefined;
  }
  if (!identifier(value.id)) issue("screen_state requires a nonempty string id.");
  if (!identifier(value.name)) issue("screen_state requires a nonempty string name.");
  if (value.values !== undefined && (!record(value.values) || !jsonCompatible(value.values))) {
    issue("screen_state values must be a JSON-compatible mapping.");
  }
  if (!identifier(value.id) || !identifier(value.name) ||
    (value.values !== undefined && (!record(value.values) || !jsonCompatible(value.values)))) return undefined;
  return {
    id: value.id,
    name: value.name,
    ...(value.values === undefined ? {} : { values: value.values as Record<string, ScreenStateValue> })
  };
}

export function documentIssues(content: string, path: string, kind: string): ModelIssue[] {
  let raw: unknown;
  try {
    raw = YAML.parse(content);
  } catch (error) {
    return [{ check: "F1", path, message: `Invalid YAML: ${error instanceof Error ? error.message : String(error)}` }];
  }
  if (!record(raw)) return [];
  const issues: ModelIssue[] = kind === "slice" ? [...parseScreenLink(raw.screen, path).issues, ...parseScreenMock(raw.screen, path).issues, ...parseExternalIO(raw.screen, path).issues] : [];
  if (raw.kind !== undefined && raw.kind !== kind) {
    issues.push({ check: "F1", path, message: `Expected kind "${kind}", received "${String(raw.kind)}".` });
  }
  if (raw.schema_version !== undefined && raw.schema_version !== 1) {
    issues.push({ check: "F1", path, message: `Unsupported schema_version "${String(raw.schema_version)}". Supported version is 1.` });
  }
  if ((raw.kind === undefined) !== (raw.schema_version === undefined)) {
    issues.push({ check: "F1", path, message: "kind and schema_version must be supplied together." });
  }
  return issues;
}

export function parseFeatureFiles(files: SourceFile[]): { features: Feature[]; stories: StoryModel[]; timelines: TimelineModel[]; modelIssues: ModelIssue[] } {
  const features: Feature[] = [];
  const stories: StoryModel[] = [];
  const timelines: TimelineModel[] = [];
  const modelIssues: ModelIssue[] = [];
  const featureIds = new Set<string>();
  for (const file of files) {
    const issue = (message: string) => modelIssues.push({ check: "F1", path: file.path, message });
    let raw: unknown;
    try {
      raw = YAML.parse(file.content);
    } catch (error) {
      issue(`Invalid feature YAML: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!record(raw)) {
      issue("Feature document must be a mapping.");
      continue;
    }
    if (raw.kind !== "feature" || raw.schema_version !== 1) {
      issue('Feature document requires kind "feature" and schema_version 1.');
      continue;
    }
    if (!identifier(raw.id)) {
      issue("Feature requires a nonempty string id.");
      continue;
    }
    if (featureIds.has(raw.id)) {
      issue(`Duplicate feature id "${raw.id}".`);
      continue;
    }
    featureIds.add(raw.id);
    const featureIssueStart = modelIssues.length;
    if (!identifier(raw.name)) issue("Feature name must be a nonempty string without surrounding whitespace.");
    const featureName = identifier(raw.name) ? raw.name : file.path;
    features.push({ id: raw.id, name: featureName });
    const localStories = new Map<string, StoryModel>();
    if (!Array.isArray(raw.stories)) {
      issue("Feature stories must be an array.");
    } else {
      for (const entry of raw.stories) {
        if (!record(entry) || !identifier(entry.id)) {
          issue("Each story requires a nonempty string id.");
          continue;
        }
        if (localStories.has(entry.id)) {
          issue(`Duplicate story id "${entry.id}".`);
          continue;
        }
        if (!identifier(entry.name)) issue(`Story "${entry.id}" requires a nonempty name.`);
        const slices: string[] = [];
        if (!Array.isArray(entry.slices)) {
          issue(`Story "${entry.id}" slices must be an array.`);
        } else {
          for (const slice of entry.slices) {
            const normalized = sliceReference(slice);
            if (!normalized) {
              const root = typeof slice === "string" && slice.split("/").filter((part) => part && part !== ".").length === 0;
              if (root) issue(`Story "${entry.id}" slice reference must identify a file, not the project root.`);
              else issue(`Story "${entry.id}" slice references must be project-relative paths without parent traversal.`);
              continue;
            }
            if (slices.includes(normalized)) issue(`Story "${entry.id}" repeats slice "${normalized}".`);
            else slices.push(normalized);
          }
        }
        const story: StoryModel = {
          id: JSON.stringify([raw.id, entry.id]),
          localId: entry.id,
          featureName,
          name: identifier(entry.name) ? entry.name : entry.id,
          description: typeof entry.description === "string" ? entry.description : "",
          path: file.path,
          slices
        };
        localStories.set(entry.id, story);
        stories.push(story);
      }
    }
    if (modelIssues.length > featureIssueStart) continue;
    if (!Array.isArray(raw.timelines)) {
      issue("Feature timelines must be an array.");
      continue;
    }
    const timelineIds = new Set<string>();
    for (const entry of raw.timelines) {
      const issueStart = modelIssues.length;
      if (!record(entry) || !identifier(entry.id)) {
        issue("Each timeline requires a nonempty string id.");
        continue;
      }
      if (timelineIds.has(entry.id)) {
        issue(`Duplicate timeline id "${entry.id}".`);
        continue;
      }
      timelineIds.add(entry.id);
      if (!identifier(entry.name)) issue(`Timeline "${entry.id}" requires a nonempty name.`);
      if (!Array.isArray(entry.steps) || entry.steps.length === 0) {
        issue(`Timeline "${entry.id}" steps must be a nonempty array.`);
        continue;
      }
      const steps: TimelineModel["steps"] = [];
      const stepIds = new Set<string>();
      const usedStories = new Set<string>();
      const usedSlices = new Set<string>();
      const storyOnlySlices = new Set<string>();
      const timelineId = JSON.stringify([raw.id, entry.id]);
      for (const step of entry.steps) {
        if (!record(step) || !identifier(step.id)) {
          issue(`Timeline "${entry.id}" requires a string id for every step.`);
          continue;
        }
        if (stepIds.has(step.id)) issue(`Timeline "${entry.id}" repeats step id "${step.id}".`);
        stepIds.add(step.id);
        const story = typeof step.story === "string" ? localStories.get(step.story) : undefined;
        if (!story) {
          issue(`Timeline "${entry.id}" step "${step.id}" references unknown story "${String(step.story)}".`);
          continue;
        }
        const occurrenceId = JSON.stringify([raw.id, entry.id, step.id]);
        let slicePath: string | undefined;
        if (step.slice !== undefined) {
          slicePath = sliceReference(step.slice);
          if (!slicePath) issue(`Timeline "${entry.id}" step "${step.id}" slice must be a project-relative path without parent traversal.`);
          else if (!story.slices.includes(slicePath)) issue(`Timeline "${entry.id}" step "${step.id}" references slice "${slicePath}" outside story "${step.story}".`);
          else if (storyOnlySlices.has(slicePath)) issue(`Timeline "${entry.id}" repeats slice "${slicePath}" across stories.`);
        }
        const screenState = step.screen_state === undefined ? undefined : parseScreenState(step.screen_state, issue);
        if (step.screen_state !== undefined && slicePath === undefined) {
          issue(`Timeline "${entry.id}" step "${step.id}" screen_state requires slice.`);
        }
        if (slicePath === undefined) {
          if (usedStories.has(story.id!)) issue(`Timeline "${entry.id}" repeats story "${step.story}". Use a step slice for repeated occurrences.`);
          usedStories.add(story.id!);
          for (const slice of story.slices) {
            if (usedSlices.has(slice)) issue(`Timeline "${entry.id}" repeats slice "${slice}" across stories.`);
            usedSlices.add(slice);
            storyOnlySlices.add(slice);
          }
        } else {
          usedSlices.add(slicePath);
        }
        const after: string[] = [];
        if (step.after !== undefined) {
          if (!Array.isArray(step.after) || !step.after.every(identifier)) {
            issue(`Timeline "${entry.id}" step "${step.id}" after must be an array of step ids.`);
          } else {
            for (const predecessor of step.after) {
              if (after.includes(predecessor)) issue(`Step "${step.id}" repeats predecessor "${predecessor}".`);
              else after.push(predecessor);
            }
          }
        }
        const links = parseSceneDeclarations(step, { featureId: raw.id, timelineId: entry.id, stepId: step.id }, slicePath !== undefined, (value): value is ScreenStateValue => jsonCompatible(value));
        steps.push({ ...(links ? { links } : {}), id: step.id, storyId: story.id!, after, occurrenceId, ...(slicePath === undefined ? {} : { slice: slicePath }), ...(screenState === undefined ? {} : { screenState }) });
      }
      for (const step of steps) {
        for (const predecessor of step.after) {
          if (!stepIds.has(predecessor)) issue(`Step "${step.id}" references unknown predecessor "${predecessor}".`);
        }
      }
      const pending = new Set(steps.map((step) => step.id));
      while (pending.size > 0) {
        const ready = steps.filter((step) => pending.has(step.id) && step.after.every((id) => !pending.has(id)));
        if (ready.length === 0) {
          issue(`Timeline "${entry.id}" contains a layout cycle involving ${[...pending].join(", ")}.`);
          break;
        }
        for (const step of ready) pending.delete(step.id);
      }
      if (modelIssues.length === issueStart) {
        timelines.push({
          id: timelineId,
          name: entry.name as string,
          path: file.path,
          steps
        });
      }
    }
  }
  return { features, stories, timelines, modelIssues };
}
