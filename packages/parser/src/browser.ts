import { businessMapPath, normalizePath, parseConfig } from "./modelConfig.js";
import { fingerprint, parseBusinessMap } from "./businessMap.js";
export { businessLabels, WITHHELD_BUSINESS_MAP } from "./businessMap.js";
export { businessMapPath, parseConfig };
import { parseYamlSource } from "./yamlSource.js";
import { parseEventsText } from "./eventRegistry.js";
export { ModelSourceError } from "./yamlSource.js";
import { parseScreenLink } from "./screen-link.js";
import { parseScreenMock } from "./screen-mock.js";
import { parseExternalIO } from "./external-io.js";
import { parseFieldSources } from "./fieldSources.js";
export * from "./fieldSources.js";
export type { Business, BusinessLink, BusinessMapModel, FieldSource } from "./types.js";
export { safeScreenUrl } from "./screen-link.js";
import { documentIssues, parseFeatureFiles } from "./features.js";
import { loadActors, parseActorReferences } from "./actors.js";
export { actorColor } from "./actors.js";
import { documentKind, type DocumentKind } from "./documentKind.js";
export { documentKind } from "./documentKind.js";
import { buildGraph } from "./graph.js";
import { resolveSliceStatuses, writtenSliceStatus } from "./sliceStatus.js";
export * from "./sliceStatus.js";
import { resolveSceneLinks } from "./sceneLinks.js";
import type {
  CommandModel,
  EventModelProject,
  GwtScenario,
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
  status?: unknown;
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
  return normalizePath(filePath.replaceAll("\\", "/")).replace(/^\//, "");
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
    .map((item) => {
      const fieldSources = parseFieldSources(item.field_sources, "query");
      return {
        name: typeof item.name === "string" ? item.name : "",
        fields: typeof item.fields === "string" ? item.fields : undefined,
        notes: typeof item.notes === "string" ? item.notes : undefined,
        ...(fieldSources === undefined ? {} : { fieldSources }),
        fromEvents: asStringArray(item.from_events)
      };
    });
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
  const status = writtenSliceStatus(raw?.status);
  return {
    title: typeof raw?.slice === "string" ? raw.slice : basename(slicePath),
    path: slicePath,
    storyName: storyBySlice.get(slicePath)?.name,
    storyId: storyBySlice.get(slicePath)?.id,
    ...(status === undefined ? {} : { status }),
    screen: parseScreen(raw?.screen),
    commands: parseCommands(raw?.commands),
    queries: parseQueries(raw?.queries),
    gwt: parseGwt(raw?.gwt),
    raw: content
  };
}

type ModelSources = {
  /** As the caller spells it. Issues about the registries quote these paths. */
  config: ReturnType<typeof parseConfig>;
  /** Its path is relative to the project root, however config.paths.eventsFile spells it. */
  events: InMemoryEventModelFile;
  actors?: string;
  businessMap?: string;
  features: InMemoryEventModelFile[];
  stories: InMemoryEventModelFile[];
  /** Reads a path that a Story or slicePaths names. Undefined when there is no such file. */
  read: (path: string) => string | undefined;
  /** Slices to show even when no Story names them. */
  slicePaths: string[];
};

/** Files are found by comparing paths as text, so a configured path must have the one spelling that the files have. */
function readConfig(content: string): ModelSources["config"] {
  const config = parseConfig(content);
  const { featuresDir, eventsFile, actorsFile, storiesDir } = config.paths;
  const spell = (configured: string) => normalizePath(configured.replaceAll("\\", "/"));
  return {
    ...config,
    paths: {
      ...config.paths,
      featuresDir: spell(featuresDir),
      eventsFile: spell(eventsFile),
      actorsFile: spell(actorsFile),
      storiesDir: spell(storiesDir)
    }
  };
}

/** By character code, so that the order does not depend on the locale. The last Story to name a Slice owns it. */
const byPath = ({ path: a }: InMemoryEventModelFile, { path: b }: InMemoryEventModelFile) => a < b ? -1 : a > b ? 1 : 0;

export function readStories(sources: Pick<ModelSources, "features" | "stories">) {
  const featureData = parseFeatureFiles([...sources.features].sort(byPath));
  const stories = [...sources.stories].sort(byPath).map((file) => parseStoryText(file.path, file.content));
  return { ...featureData, stories: [...stories, ...featureData.stories] };
}

export function buildProject(sources: ModelSources, options: InMemoryLoadOptions): EventModelProject {
  const { eventsFile, actorsFile } = sources.config.paths;
  const eventData = parseEventsText(sources.events.path, sources.events.content);
  const { features, stories, timelines, modelIssues: featureIssues } = readStories(sources);
  const mapData = sources.businessMap === undefined ? undefined
    : parseBusinessMap({ path: businessMapPath(sources.config), content: sources.businessMap }, features, stories);
  const storyBySlice = new Map<string, StoryModel>();
  for (const story of stories) for (const slicePath of story.slices) storyBySlice.set(normalizeRelativePath(slicePath), story);
  // A Story may name the business map's path, which is never read as a Slice.
  const storySlicePaths = stories.flatMap((story) => story.slices.map(normalizeRelativePath))
    .filter((filePath) => filePath !== businessMapPath(sources.config));
  const slicePaths = [...new Set([...storySlicePaths, ...sources.slicePaths])].sort();
  const slices = slicePaths.flatMap((filePath) => {
    const content = sources.read(filePath);
    return content === undefined ? [] : [parseSliceText(filePath, content, storyBySlice)];
  });
  const actorData = loadActors(sources.actors, actorsFile, slices);
  const sourceDocuments = [
    { ...sources.events, kind: "events" },
    ...[...sources.stories].sort(byPath).map((story) => ({ ...story, kind: "story" })),
    ...slices.map((slice) => ({ path: slice.path, content: slice.raw, kind: "slice" })),
    ...(sources.actors === undefined ? [] : [{ path: actorsFile, content: sources.actors, kind: "actors" }])
  ];
  const { sliceStatuses, issues: statusIssues } = resolveSliceStatuses(sources.config.sliceStatuses, slices);
  const modelIssues = [
    ...featureIssues,
    ...(mapData?.issues ?? []),
    ...statusIssues,
    ...eventData.issues,
    ...sourceDocuments.flatMap((source) => documentIssues(source.content, source.path, source.kind))
  ];
  const projectWithoutGraph = {
    root: options.root ?? "browser-import",
    config: sources.config,
    events: eventData.events,
    stories,
    timelines,
    ...(mapData?.businessMap ? { businessMap: mapData.businessMap } : {}),
    ...(mapData && !mapData.businessMap ? { invalidBusinessMap: fingerprint(sources.businessMap!) } : {}),
    modelIssues,
    slices,
    ...(sliceStatuses ? { sliceStatuses } : {}),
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
  const config = readConfig(normalizedFiles.get(".event-modeling/config.yaml") ?? "");
  const { featuresDir, sliceExtension, eventsFile, actorsFile, storiesDir } = config.paths;
  const events = normalizedFiles.get(eventsFile);
  if (events === undefined) throw new Error(`Missing events file: ${eventsFile}`);
  // The CLI skips names that start with a dot, such as an editor's lock file or the ._ copies that macOS makes.
  const hidden = /(^|\/)\./;
  // A build or an install leaves copies in these folders of the project. A features_dir inside one is the author's choice.
  const inFeatures = (filePath: string) => (featuresDir === "" ? !/^(node_modules|dist|build)\//.test(filePath) : filePath.startsWith(`${featuresDir}/`))
    && !hidden.test(filePath.slice(featuresDir.length));

  const mapPath = businessMapPath(config);

  return buildProject({
    config,
    events: { path: eventsFile, content: events },
    actors: normalizedFiles.get(actorsFile),
    businessMap: normalizedFiles.get(mapPath),
    features: select((filePath) => inFeatures(filePath) && filePath.endsWith(".feature.yaml")),
    stories: select((filePath) => filePath.split("/").slice(0, -1).join("/") === storiesDir && filePath.endsWith(".yaml") && filePath !== mapPath && !hidden.test(basename(filePath))),
    read: (filePath) => normalizedFiles.get(filePath),
    slicePaths: [...normalizedFiles.keys()].filter((filePath) => inFeatures(filePath) && filePath.endsWith(sliceExtension) && filePath !== mapPath)
  }, options);
}

/**
 * Loads files chosen one by one, whose paths are only file names. The contents tell what each file is, and the
 * Stories give each Slice its path. Throws when that leaves more than one answer.
 */
export function loadEventModelProjectFromChosenFiles(files: InMemoryEventModelFile[], options: InMemoryLoadOptions = {}): EventModelProject {
  const chosen: Record<DocumentKind, InMemoryEventModelFile[]> = { "business-map": [], slice: [], story: [], feature: [], events: [], actors: [], graph: [], config: [] };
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
  const businessMap = only("business-map", "business map");
  only("graph", "graph.json");
  const config = readConfig(only("config", "configuration file")?.content ?? "");

  const declaredPaths = [...new Set(readStories({ features: chosen.feature, stories: chosen.story }).stories.flatMap((story) => story.slices))];
  const slices = new Map(chosen.slice.map((file) => {
    const paths = declaredPaths.filter((declared) => basename(declared) === file.path);
    if (paths.length > 1) throw new Error(`${file.path} could be any of these Slices: ${paths.join(", ")}. To keep them apart, use Import folder.`);
    return [paths[0] ?? file.path, file.content];
  }));

  return buildProject({
    config: { ...config, paths: { ...config.paths, eventsFile: events.path, ...(actors ? { actorsFile: actors.path } : {}) } },
    events,
    actors: actors?.content,
    businessMap: businessMap?.content,
    features: chosen.feature,
    stories: chosen.story,
    read: (filePath) => slices.get(filePath),
    slicePaths: [...slices.keys()]
  }, options);
}
export type { SceneLinks } from "./sceneLinks.js";

export { parseFieldNames } from "./fieldNames.js";
