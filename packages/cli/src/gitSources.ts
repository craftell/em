import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { businessMapPath, discoverSlicePaths, parseConfig, readStorySources } from "@emviz/parser";

export function materializeGitRef(ref: string, cwd = process.cwd()): string {
  const list = (...paths: string[]) => execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", ref, "--", ...paths], {
    cwd, encoding: "utf8"
  }).split("\0").filter(Boolean);
  const read = (file: string) => execFileSync("git", ["show", `${ref}:${file}`], {
    cwd, encoding: "utf8", maxBuffer: 20 * 1024 * 1024
  });
  const localPath = (source: string, label: string) => {
    const normalized = path.posix.normalize(source);
    if (path.isAbsolute(source) || path.posix.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../")) {
      throw new Error(`${label} must stay inside the project directory.`);
    }
    return normalized;
  };

  const configFile = ".event-modeling/config.yaml";
  const files = new Set(list(".event-modeling", "event-model"));
  if (!files.size) throw new Error(`Git ref "${ref}" does not contain .event-modeling or event-model files.`);
  const config = files.has(configFile) ? parseConfig(read(configFile)) : undefined;
  const eventModelDir = localPath(config?.paths.eventModelDir ?? "event-model", "Model directories");
  const mockDirectory = path.posix.join(eventModelDir, "mocks");
  const isMockCandidate = (file: string) => /\.(?:png|jpe?g|svg)$/i.test(file);
  const knownModelFiles = new Set<string>();
  if (config) {
    const { featuresDir, storiesDir, sliceExtension, eventsFile, actorsFile } = config.paths;
    for (const directory of [featuresDir, storiesDir]) {
      for (const file of list(localPath(directory, "Model directories"))) {
        if (file.endsWith(".yaml") || file.endsWith(sliceExtension)) files.add(file);
      }
    }
    for (const [label, source] of [
      ["Event registry", eventsFile],
      ["Actor registry", actorsFile ?? path.posix.join(eventModelDir, "actors.yaml")],
      ["Business map", businessMapPath(config)]
    ]) {
      const registry = localPath(source, label);
      knownModelFiles.add(registry);
      if (!files.has(registry) && list(registry).includes(registry)) files.add(registry);
    }
    for (const file of list(mockDirectory)) if (isMockCandidate(file)) files.add(file);
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-diff-"));
  const copy = (file: string) => {
    const outputPath = path.join(tempRoot, file);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, read(file));
  };
  const candidates = new Set<string>();
  for (const file of files) {
    if (isMockCandidate(file) && !knownModelFiles.has(file)) candidates.add(file);
    else copy(file);
  }
  if (config && candidates.size) {
    const { stories } = readStorySources(tempRoot, config.paths);
    // Discover on the Git names alone so omitted images are never opened as part of the scan.
    const discovered = discoverSlicePaths(tempRoot, config.paths, candidates);
    for (const file of new Set([...discovered, ...stories.flatMap((story) => story.slices)])) {
      if (candidates.has(file)) copy(file);
    }
  }
  return tempRoot;
}
