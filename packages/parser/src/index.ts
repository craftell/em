import fs from "node:fs";
import path from "node:path";
import fg from "fast-glob";
import { buildProject, readStories } from "./browser.js";
export { ModelSourceError } from "./yamlSource.js";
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

function readStoryFiles(root: string, paths: Pick<ModelConfig["paths"], "featuresDir" | "storiesDir">) {
  const read = (pattern: string, ignore: string[]) => fg
    .sync(pattern, { cwd: root, onlyFiles: true, ignore })
    .map((filePath) => ({ path: filePath, content: fs.readFileSync(resolveProjectPath(root, filePath), "utf8") }));
  return {
    features: read(path.posix.join(paths.featuresDir, "**/*.feature.yaml"), ["node_modules/**", ".git/**", "dist/**", "build/**"]),
    stories: read(path.posix.join(paths.storiesDir, "*.yaml"), ["node_modules/**", ".git/**", "dist/**"])
  };
}

export function readStorySources(root: string, paths: Pick<ModelConfig["paths"], "featuresDir" | "storiesDir">) {
  return readStories(readStoryFiles(root, paths));
}

export function loadEventModelProject(startDir: string): EventModelProject {
  const root = findProjectRoot(startDir);
  const config = readConfig(root);
  const eventsPath = resolveProjectPath(root, config.paths.eventsFile);
  return buildProject({
    config,
    events: { path: rel(root, eventsPath), content: fs.readFileSync(eventsPath, "utf8") },
    actors: readIfPresent(root, config.paths.actorsFile),
    ...readStoryFiles(root, config.paths),
    read: (filePath) => readIfPresent(root, filePath),
    slicePaths: discoverSlicePaths(root, config.paths)
  }, { root });
}

export { loadEventModelProjectFromFiles } from "./browser.js";
export type { InMemoryEventModelFile, InMemoryLoadOptions } from "./browser.js";

export { parseFieldNames } from "./fieldNames.js";
