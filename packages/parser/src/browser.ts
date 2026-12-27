import { parseYamlSource } from "./yamlSource.js";
import { parseEventsText } from "./eventRegistry.js";
export { ModelSourceError } from "./yamlSource.js";
import { parseScreenLink } from "./screen-link.js";
import { parseScreenMock } from "./screen-mock.js";
import { parseExternalIO } from "./external-io.js";
export { safeScreenUrl } from "./screen-link.js";
import { documentIssues, parseFeatureFiles } from "./features.js";
import { loadActors, parseActorReferences } from "./actors.js";
export { actorColor } from "./actors.js";
import { documentKind, type DocumentKind } from "./documentKind.js";
export { documentKind } from "./documentKind.js";
import { buildGraph } from "./graph.js";
import { resolveSceneLinks } from "./sceneLinks.js";
import type {
  CommandModel,
  EventModelProject,
  GwtScenario,
  ModelConfig,
  QueryModel,
  ScreenModel,
  SliceModel,
  StoryModel
} from "./types.js";

export type InMemoryEventModelFile = {
  path: string;
  content: string;
};

export type InMemoryLoadOptions = {
  root?: string;
};

type RawStory = {
  name?: unknown;
  description?: unknown;
  slices?: unknown;
};

type RawSlice = {
  slice?: unknown;
  screen?: {
    type?: unknown;
    name?: unknown;
    url?: unknown;
    mock?: unknown;
    external_io?: unknown;
    actors?: unknown;
    reads?: unknown;
    executes?: unknown;
  };
  commands?: unknown;
  queries?: unknown;
  gwt?: unknown;
};

function normalizeRelativePath(filePath: string): string {
  const parts: string[] = [];
  for (const part of filePath.replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function basename(filePath: string, extension = ""): string {
  const name = normalizeRelativePath(filePath).split("/").at(-1) ?? filePath;
  return extension && name.endsWith(extension) ? name.slice(0, -extension.length) : name;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function parseStoryText(storyPath: string, content: string): StoryModel {
  const raw = parseYamlSource(storyPath, content) as RawStory | null;
  return {
    name: typeof raw?.name === "string" ? raw.name : basename(storyPath, ".yaml"),
    description: typeof raw?.description === "string" ? raw.description : "",
    path: storyPath,
    slices: asStringArray(raw?.slices).map(normalizeRelativePath)
  };
}

function parseCommands(value: unknown): CommandModel[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      name: typeof item.name === "string" ? item.name : "",
      fields: typeof item.fields === "string" ? item.fields : undefined,
      notes: typeof item.notes === "string" ? item.notes : undefined,
      produces: asStringArray(item.produces)
    }));
}

function parseQueries(value: unknown): QueryModel[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      name: typeof item.name === "string" ? item.name : "",
      fields: typeof item.fields === "string" ? item.fields : undefined,
      notes: typeof item.notes === "string" ? item.notes : undefined,
      fromEvents: asStringArray(item.from_events)
    }));
}

function parseGwt(value: unknown): GwtScenario[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      name: typeof item.name === "string" ? item.name : undefined,
      description: typeof item.description === "string" ? item.description : undefined,
      given: Array.isArray(item.given) ? item.given : [],
      when: Array.isArray(item.when) ? item.when : [],
      then: Array.isArray(item.then) ? item.then : []
    }));
}

function parseScreen(raw: RawSlice["screen"]): ScreenModel {
  const externalIO = parseExternalIO(raw).entries;
  return {
    type: raw?.type === "system" ? "system" : "user",
    name: typeof raw?.name === "string" ? raw.name : undefined,
    ...parseActorReferences(raw?.actors),
    ...parseScreenLink(raw).link,
    ...parseScreenMock(raw).mock,
    ...(externalIO.length ? { externalIO } : {}),
    reads: asStringArray(raw?.reads),
    executes: asStringArray(raw?.executes)
  };
}

function parseSliceText(slicePath: string, content: string, storyBySlice: Map<string, StoryModel>): SliceModel {
  const raw = parseYamlSource(slicePath, content) as RawSlice | null;
  return {
    title: typeof raw?.slice === "string" ? raw.slice : basename(slicePath),
    path: slicePath,
    storyName: storyBySlice.get(slicePath)?.name,
    storyId: storyBySlice.get(slicePath)?.id,
    screen: parseScreen(raw?.screen),
    commands: parseCommands(raw?.commands),
    queries: parseQueries(raw?.queries),
    gwt: parseGwt(raw?.gwt),
    raw: content
  };
}

type RawConfig = { language?: string; paths?: Record<string, string> } | null;

type ModelSources = {
  config: ModelConfig & { paths: { actorsFile: string } };
  events: string;
  actors?: string;
  features: InMemoryEventModelFile[];
  stories: InMemoryEventModelFile[];
  /** Every file a Story may name as a Slice, by path. */
  files: ReadonlyMap<string, string>;
  /** Slices to show even when no Story names them. */
  slicePaths: string[];
};

function readConfig(file: InMemoryEventModelFile | undefined): ModelSources["config"] {
  const raw = file?.content ? parseYamlSource(file.path, file.content) as RawConfig : null;
  const eventModelDir = raw?.paths?.event_model_dir ?? "event-model";
  return {
    language: raw?.language,
    paths: {
      eventModelDir,
      featuresDir: raw?.paths?.features_dir ?? "event-model/features",
      sliceExtension: raw?.paths?.slice_extension ?? ".slice.yaml",
      eventsFile: raw?.paths?.events_file ?? `${eventModelDir}/events.yaml`,
      actorsFile: normalizeRelativePath(raw?.paths?.actors_file ?? `${eventModelDir}/actors.yaml`),
      storiesDir: raw?.paths?.stories_dir ?? `${eventModelDir}/stories`
    }
  };
}

function readStories(sources: Pick<ModelSources, "features" | "stories">) {
  const featureData = parseFeatureFiles([...sources.features].sort(({ path: a }, { path: b }) => a < b ? -1 : a > b ? 1 : 0));
  return { ...featureData, stories: [...sources.stories.map((file) => parseStoryText(file.path, file.content)), ...featureData.stories] };
}

function buildProject(sources: ModelSources, options: InMemoryLoadOptions): EventModelProject {
  const { eventsFile, actorsFile } = sources.config.paths;
  const eventData = parseEventsText(eventsFile, sources.events);
  const storyFiles = [...sources.stories].sort((a, b) => a.path.localeCompare(b.path));
  const { stories, timelines, modelIssues: featureIssues } = readStories({ features: sources.features, stories: storyFiles });
  const storyBySlice = new Map<string, StoryModel>();
  for (const story of stories) for (const slicePath of story.slices) storyBySlice.set(normalizeRelativePath(slicePath), story);
  const storySlicePaths = stories.flatMap((story) => story.slices.map(normalizeRelativePath));
  const slicePaths = [...new Set([...storySlicePaths, ...sources.slicePaths])].sort();
  const slices = slicePaths.filter((filePath) => sources.files.has(filePath)).map((filePath) => parseSliceText(filePath, sources.files.get(filePath) ?? "", storyBySlice));
  const actorData = loadActors(sources.actors, actorsFile, slices);
  const sourceDocuments = [
    { path: eventsFile, content: sources.events, kind: "events" },
    ...storyFiles.map((story) => ({ ...story, kind: "story" })),
    ...slices.map((slice) => ({ path: slice.path, content: slice.raw, kind: "slice" })),
    ...(sources.actors === undefined ? [] : [{ path: actorsFile, content: sources.actors, kind: "actors" }])
  ];
  const modelIssues = [
    ...featureIssues,
    ...eventData.issues,
    ...sourceDocuments.flatMap((source) => documentIssues(source.content, source.path, source.kind))
  ];
  const projectWithoutGraph = {
    root: options.root ?? "browser-import",
    config: sources.config,
    events: eventData.events,
    stories,
    timelines,
    modelIssues,
    slices,
    ...actorData
  };
  const graph = buildGraph(projectWithoutGraph);
  const { sceneLinks, issues } = resolveSceneLinks({ ...projectWithoutGraph, ...graph });
  return { ...projectWithoutGraph, ...graph, modelIssues: [...modelIssues, ...issues], ...(Object.keys(sceneLinks).length ? { sceneLinks } : {}) };
}

export function loadEventModelProjectFromFiles(files: InMemoryEventModelFile[], options: InMemoryLoadOptions = {}): EventModelProject {
  const normalizedFiles = new Map(files.map((file) => [normalizeRelativePath(file.path), file.content]));
  const select = (matches: (filePath: string) => boolean) => [...normalizedFiles.entries()]
    .filter(([filePath]) => matches(filePath))
    .map(([path, content]) => ({ path, content }));
  const configPath = ".event-modeling/config.yaml";
  const config = readConfig({ path: configPath, content: normalizedFiles.get(configPath) ?? "" });
  const { featuresDir, sliceExtension, eventsFile, actorsFile, storiesDir } = config.paths;
  const events = normalizedFiles.get(eventsFile);
  if (events === undefined) throw new Error(`Missing events file: ${eventsFile}`);
  const inFeatures = (filePath: string) => featuresDir === "" || filePath.startsWith(`${featuresDir}/`);

  return buildProject({
    config,
    events,
    actors: normalizedFiles.get(actorsFile),
    features: select((filePath) => inFeatures(filePath) && filePath.endsWith(".feature.yaml")),
    stories: select((filePath) => filePath.split("/").slice(0, -1).join("/") === storiesDir && filePath.endsWith(".yaml")),
    files: normalizedFiles,
    slicePaths: [...normalizedFiles.keys()].filter((filePath) => inFeatures(filePath) && filePath.endsWith(sliceExtension))
  }, options);
}

/**
 * Loads files chosen one by one, whose paths are only file names. The contents tell what each file is, and the
 * Stories give each Slice its path. Throws when that leaves more than one answer.
 */
export function loadEventModelProjectFromChosenFiles(files: InMemoryEventModelFile[], options: InMemoryLoadOptions = {}): EventModelProject {
  const chosen: Record<DocumentKind, InMemoryEventModelFile[]> = { slice: [], story: [], feature: [], events: [], actors: [], graph: [], config: [] };
  const unknown: string[] = [];
  for (const file of files) {
    const kind = documentKind(file);
    if (kind === undefined) unknown.push(file.path);
    else if (chosen[kind].some(({ path }) => path === file.path)) {
      throw new Error(`Two of the chosen files are named ${file.path}. To keep them apart, use Import folder.`);
    } else chosen[kind].push(file);
  }
  if (unknown.length) throw new Error(`Not recognized as Event Model files: ${unknown.join(", ")}. Choose the files again without them.`);
  const only = (kind: DocumentKind, label: string) => {
    if (chosen[kind].length > 1) throw new Error(`More than one ${label} was chosen: ${chosen[kind].map(({ path }) => path).join(", ")}. Choose one of them.`);
    return chosen[kind][0];
  };
  const events = only("events", "Event Registry");
  if (!events || !chosen.slice.length) {
    throw new Error(`The chosen files do not include ${events ? "a Slice" : "an Event Registry, such as events.yaml"}. Choose all files of the model together, or use Import folder.`);
  }
  const actors = only("actors", "Actor Registry");
  only("graph", "graph.json");
  const config = readConfig(only("config", "configuration file"));

  const declaredPaths = [...new Set(readStories({ features: chosen.feature, stories: chosen.story }).stories.flatMap((story) => story.slices))];
  const slices = new Map(chosen.slice.map((file) => {
    const paths = declaredPaths.filter((declared) => basename(declared) === file.path);
    if (paths.length > 1) throw new Error(`${file.path} could be any of these Slices: ${paths.join(", ")}. To keep them apart, use Import folder.`);
    return [paths[0] ?? file.path, file.content];
  }));

  return buildProject({
    config: { ...config, paths: { ...config.paths, eventsFile: events.path, ...(actors ? { actorsFile: actors.path } : {}) } },
    events: events.content,
    actors: actors?.content,
    features: chosen.feature,
    stories: chosen.story,
    files: slices,
    slicePaths: [...slices.keys()]
  }, options);
}
export type { SceneLinks } from "./sceneLinks.js";

export { parseFieldNames } from "./fieldNames.js";
