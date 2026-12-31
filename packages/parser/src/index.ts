import fs from "node:fs";
import path from "node:path";
import fg from "fast-glob";
import { buildProject, businessMapPath, readStories } from "./browser.js";
export { ModelSourceError } from "./yamlSource.js";
export { businessMapPath } from "./modelConfig.js";
export { WITHHELD_BUSINESS_MAP } from "./businessMap.js";
export { safeScreenUrl } from "./screen-link.js";
export { actorColor } from "./actors.js";
export * from "./sliceStatus.js";
import { findProjectRoot, readConfig } from "./config.js";
import type { EventModelProject, ModelConfig } from "./types.js";

export * from "./config.js";
export * from "./id.js";
export * from "./types.js";

function rel(projectRoot: string, filePath: string): string {
  return path.relative(projectRoot, filePath).split(path.sep).join(path.posix.sep);
}

function resolveProjectPath(projectRoot: string, relativePath: string): string {
  return path.resolve(projectRoot, relativePath);
}

function readIfPresent(projectRoot: string, filePath: string): string | undefined {
  const absolutePath = resolveProjectPath(projectRoot, filePath);
  return fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath, "utf8") : undefined;
}

function isFile(projectRoot: string, filePath: string): boolean {
  return fs.statSync(resolveProjectPath(projectRoot, filePath), { throwIfNoEntry: false })?.isFile() ?? false;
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

/** A folder name is not a pattern. Build output is skipped only when the search starts at the project folder. */
function filesIn(root: string, directory: string, pattern: string, options: fg.Options = {}): string[] {
  const folder = rel(root, resolveProjectPath(root, directory));
  return fg.sync(path.posix.join(folder && fg.escapePath(folder), pattern), {
    cwd: root, onlyFiles: true, ignore: folder ? [] : ["node_modules/**", "dist/**", "build/**"], ...options
  });
}

export function discoverSlicePaths(
  root: string,
  paths: Pick<ModelConfig["paths"], "eventModelDir" | "featuresDir" | "sliceExtension">,
  names?: ReadonlySet<string>
): string[] {
  // A broad slice_extension also matches the business map, which is not a Slice.
  return filesIn(root, paths.featuresDir, `**/*${fg.escapePath(paths.sliceExtension)}`, names ? { fs: listedDirectories(root, names) } : {})
    .filter((file) => file !== businessMapPath({ paths }));
}

function readStoryFiles(root: string, paths: Pick<ModelConfig["paths"], "eventModelDir" | "featuresDir" | "storiesDir">) {
  const read = (files: string[]) => files.map((filePath) => ({ path: filePath, content: fs.readFileSync(resolveProjectPath(root, filePath), "utf8") }));
  return {
    features: read(filesIn(root, paths.featuresDir, "**/*.feature.yaml")),
    stories: read(filesIn(root, paths.storiesDir, "*.yaml").filter((file) => file !== businessMapPath({ paths })))
  };
}

export function readStorySources(root: string, paths: Pick<ModelConfig["paths"], "eventModelDir" | "featuresDir" | "storiesDir">) {
  return readStories(readStoryFiles(root, paths));
}

/** `onBusinessMap` receives the very text the map is parsed from, which the project does not carry. */
export function loadEventModelProject(startDir: string, onBusinessMap?: (content: string) => void): EventModelProject {
  const root = findProjectRoot(startDir);
  const config = readConfig(root);
  const eventsPath = resolveProjectPath(root, config.paths.eventsFile);
  const businessMap = readIfPresent(root, businessMapPath(config));
  if (businessMap !== undefined) onBusinessMap?.(businessMap);
  return buildProject({
    config,
    events: { path: rel(root, eventsPath), content: fs.readFileSync(eventsPath, "utf8") },
    actors: readIfPresent(root, config.paths.actorsFile),
    businessMap,
    ...readStoryFiles(root, config.paths),
    // A Story can name a folder or a path below a file. Neither is a Slice, and S2 reports it.
    read: (filePath) => isFile(root, filePath) ? readIfPresent(root, filePath) : undefined,
    slicePaths: discoverSlicePaths(root, config.paths)
  }, { root });
}

export { loadEventModelProjectFromFiles } from "./browser.js";
export type { InMemoryEventModelFile, InMemoryLoadOptions } from "./browser.js";

export { parseFieldNames } from "./fieldNames.js";
export * from "./fieldSources.js";
export type { SceneDeclarations, SceneLinks } from "./sceneLinks.js";
