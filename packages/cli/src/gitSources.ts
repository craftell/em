import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseConfig } from "@emviz/parser";

export function materializeGitRef(ref: string, cwd = process.cwd()): string {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-diff-"));
  const files = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", ref, "--", ".event-modeling", "event-model"], {
    cwd,
    encoding: "utf8"
  })
    .split("\0")
    .filter(Boolean);

  let mockDirectory = "event-model/mocks";
  const registryFiles = new Set<string>();
  if (files.includes(".event-modeling/config.yaml")) {
    const configText = execFileSync("git", ["show", `${ref}:.event-modeling/config.yaml`], {
      cwd, encoding: "utf8", maxBuffer: 20 * 1024 * 1024
    });
    const config = parseConfig(configText);
    const eventModelDir = path.posix.normalize(config.paths.eventModelDir);
    if (path.posix.isAbsolute(eventModelDir) || eventModelDir === ".." || eventModelDir.startsWith("../")) {
      throw new Error("Model directories must stay inside the project directory.");
    }
    mockDirectory = path.posix.join(eventModelDir, "mocks");
    for (const directory of [config.paths.featuresDir, config.paths.storiesDir]) {
      const normalized = path.posix.normalize(directory);
      if (path.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../")) {
        throw new Error("Model directories must stay inside the project directory.");
      }
      const tracked = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", ref, "--", normalized], {
        cwd, encoding: "utf8"
      }).split("\0").filter(Boolean);
      for (const file of tracked) {
        if ((file.endsWith(".yaml") || file.endsWith(config.paths.sliceExtension)) && !files.includes(file)) files.push(file);
      }
    }
    for (const [label, source] of [
      ["Event registry", config.paths.eventsFile],
      ["Actor registry", config.paths.actorsFile ?? path.posix.join(eventModelDir, "actors.yaml")]
    ]) {
      const registry = path.posix.normalize(source);
      if (path.isAbsolute(registry) || registry === ".." || registry.startsWith("../")) {
        throw new Error(`${label} must stay inside the project directory.`);
      }
      registryFiles.add(registry);
      if (!files.includes(registry)) {
        const tracked = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", ref, "--", registry], {
          cwd, encoding: "utf8"
        }).split("\0");
        if (tracked.includes(registry)) files.push(registry);
      }
    }
  }

  if (files.length === 0) throw new Error(`Git ref "${ref}" does not contain .event-modeling or event-model files.`);

  for (const file of files) {
    if (file.startsWith(`${mockDirectory}/`) && /\.(?:png|jpe?g|svg)$/i.test(file) && !registryFiles.has(file)) continue;
    const content = execFileSync("git", ["show", `${ref}:${file}`], {
      cwd,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024
    });
    const outputPath = path.join(tempRoot, file);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, content);
  }

  return tempRoot;
}

