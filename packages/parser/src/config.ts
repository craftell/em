import fs from "node:fs";
import path from "node:path";
import { parseConfig } from "./modelConfig.js";

export { parseConfig };

export function findProjectRoot(startDir: string): string {
  let current = path.resolve(startDir);

  while (true) {
    if (
      fs.existsSync(path.join(current, ".event-modeling")) ||
      fs.existsSync(path.join(current, ".git"))
    ) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

export function readConfig(projectRoot: string): ReturnType<typeof parseConfig> {
  const configPath = path.join(projectRoot, ".event-modeling", "config.yaml");
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing .event-modeling/config.yaml at ${projectRoot}`);
  }

  return parseConfig(fs.readFileSync(configPath, "utf8"));
}
