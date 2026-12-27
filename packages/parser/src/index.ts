import fs from "node:fs";
import path from "node:path";
import fg from "fast-glob";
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
import { buildGraph } from "./graph.js";
import { resolveSliceStatuses, writtenSliceStatus } from "./sliceStatus.js";
export * from "./sliceStatus.js";
import { resolveSceneLinks } from "./sceneLinks.js";
import { findProjectRoot, readConfig } from "./config.js";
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

export * from "./config.js";
export * from "./id.js";
export * from "./types.js";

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

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function normalizeRelativePath(filePath: string): string {
  const parts: string[] = [];
  for (const part of filePath.replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function rel(projectRoot: string, filePath: string): string {
  return path.relative(projectRoot, filePath).split(path.sep).join(path.posix.sep);
}

function resolveProjectPath(projectRoot: string, relativePath: string): string {
  return path.resolve(projectRoot, relativePath);
}

function parseEvents(projectRoot: string, eventsPath: string) {
  const absolutePath = resolveProjectPath(projectRoot, eventsPath);
  return parseEventsText(rel(projectRoot, absolutePath), fs.readFileSync(absolutePath, "utf8"));
}

function parseStoryText(storyPath: string, content: string): StoryModel {
  const raw = parseYamlSource(storyPath, content) as RawStory | null;
  return {
    name: typeof raw?.name === "string" ? raw.name : path.basename(storyPath, ".yaml"),
    description: typeof raw?.description === "string" ? raw.description : "",
    path: storyPath,
    slices: asStringArray(raw?.slices).map(normalizeRelativePath)
  };
}

function parseStories(projectRoot: string, storiesDir: string): StoryModel[] {
  const pattern = path.posix.join(storiesDir, "*.yaml");
  return fg
    .sync(pattern, { cwd: projectRoot, onlyFiles: true, ignore: ["node_modules/**", ".git/**", "dist/**"] })
    .sort()
    .map((storyPath) => parseStoryText(storyPath, fs.readFileSync(resolveProjectPath(projectRoot, storyPath), "utf8")));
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
  const status = writtenSliceStatus(raw?.status);
  return {
    title: typeof raw?.slice === "string" ? raw.slice : path.basename(slicePath),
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

function listedDirectories(root: string, names: ReadonlySet<string>): Partial<fg.FileSystemAdapter> {
  type Entry = fg.Entry["dirent"];
  const directories = new Map<string, Map<string, Entry>>();
  const no = () => false;
  for (const file of names) {
    for (let current = file; current !== "."; current = path.posix.dirname(current)) {
      const parent = path.posix.dirname(current);
      const name = path.posix.basename(current);
      let children = directories.get(parent);
      if (!children) directories.set(parent, children = new Map());
      if (children.has(name)) break;
      const directory = current !== file;
      children.set(name, {
        name, isDirectory: () => directory, isFile: () => !directory,
        isBlockDevice: no, isCharacterDevice: no, isFIFO: no, isSocket: no, isSymbolicLink: no
      });
    }
  }
  function readdirSync(directory: string, options: { withFileTypes: true }): Entry[];
  function readdirSync(directory: string): string[];
  function readdirSync(directory: string, options?: { withFileTypes: true }) {
    const relative = path.relative(root, directory).split(path.sep).join("/") || ".";
    const children = directories.get(relative);
    return options ? [...(children?.values() ?? [])] : [...(children?.keys() ?? [])];
  }
  const unlisted = () => { throw Object.assign(new Error("Tracked names do not expose file metadata."), { code: "ENOENT" }); };
  return { readdirSync, lstatSync: unlisted, statSync: unlisted };
}

export function discoverSlicePaths(
  root: string,
  paths: Pick<ModelConfig["paths"], "featuresDir" | "sliceExtension">,
  names?: ReadonlySet<string>
): string[] {
  return fg.sync(path.posix.join(paths.featuresDir, `**/*${paths.sliceExtension}`), {
    cwd: root,
    onlyFiles: true,
    ignore: ["node_modules/**", ".git/**", "dist/**", "build/**"],
    ...(names ? { fs: listedDirectories(root, names) } : {})
  });
}

function parseSlices(projectRoot: string, stories: StoryModel[], discoveredSlices: string[]): SliceModel[] {
  const storyBySlice = new Map<string, StoryModel>();
  for (const story of stories) {
    for (const slicePath of story.slices) {
      storyBySlice.set(slicePath, story);
    }
  }

  const storySlices = stories.flatMap((story) => story.slices);
  const paths = [...new Set([...storySlices, ...discoveredSlices])].sort();
  return paths
    .filter((slicePath) => fs.existsSync(resolveProjectPath(projectRoot, slicePath)))
    .map((slicePath) => parseSliceText(slicePath, fs.readFileSync(resolveProjectPath(projectRoot, slicePath), "utf8"), storyBySlice));
}

export function readStorySources(root: string, paths: Pick<ModelConfig["paths"], "featuresDir" | "storiesDir">) {
  const featureFiles = fg.sync(path.posix.join(paths.featuresDir, "**/*.feature.yaml"), {
    cwd: root, onlyFiles: true, ignore: ["node_modules/**", ".git/**", "dist/**", "build/**"]
  }).sort().map((filePath) => ({ path: filePath, content: fs.readFileSync(resolveProjectPath(root, filePath), "utf8") }));
  const featureData = parseFeatureFiles(featureFiles);
  return { ...featureData, stories: [...parseStories(root, paths.storiesDir), ...featureData.stories] };
}

export function loadEventModelProject(startDir: string): EventModelProject {
  const root = findProjectRoot(startDir);
  const config = readConfig(root);
  const eventData = parseEvents(root, config.paths.eventsFile);
  const events = eventData.events;
  const { stories, timelines, modelIssues: featureIssues } = readStorySources(root, config.paths);
  const slices = parseSlices(root, stories, discoverSlicePaths(root, config.paths));
  const actorsPath = config.paths.actorsFile ?? path.posix.join(config.paths.eventModelDir, "actors.yaml");
  const absoluteActorsPath = resolveProjectPath(root, actorsPath);
  const actorsContent = fs.existsSync(absoluteActorsPath) ? fs.readFileSync(absoluteActorsPath, "utf8") : undefined;
  const actorData = loadActors(actorsContent, actorsPath, slices);
  const sourceDocuments = [
    { path: config.paths.eventsFile, kind: "events" },
    ...stories.filter((story) => !story.id).map((story) => ({ path: story.path, kind: "story" })),
    ...slices.map((slice) => ({ path: slice.path, kind: "slice" })),
    ...(actorsContent === undefined ? [] : [{ path: actorsPath, kind: "actors" }])
  ];
  const { sliceStatuses, issues: statusIssues } = resolveSliceStatuses(config.sliceStatuses, slices);
  const modelIssues = [
    ...featureIssues,
    ...statusIssues,
    ...eventData.issues,
    ...sourceDocuments.flatMap((source) => documentIssues(fs.readFileSync(resolveProjectPath(root, source.path), "utf8"), source.path, source.kind))
  ];
  const projectWithoutGraph = { root, config, events, stories, slices, timelines, modelIssues, ...(sliceStatuses ? { sliceStatuses } : {}), ...actorData };
  const graph = buildGraph(projectWithoutGraph);

  const { sceneLinks, issues } = resolveSceneLinks({ ...projectWithoutGraph, ...graph });
  return { ...projectWithoutGraph, ...graph, modelIssues: [...modelIssues, ...issues], ...(Object.keys(sceneLinks).length ? { sceneLinks } : {}) };
}

export { loadEventModelProjectFromFiles } from "./browser.js";
export type { InMemoryEventModelFile, InMemoryLoadOptions } from "./browser.js";

export { parseFieldNames } from "./fieldNames.js";
