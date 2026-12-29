#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const keys = ["expected_output", "files", "prompt"];

export function loadEvals(directory) {
  const files = fs.readdirSync(directory).filter((file) => !file.startsWith(".")).sort();
  return files.map((file, index) => {
    const source = path.join(directory, file);
    if (!file.endsWith(".json")) throw new Error(`${source}: eval cases are .json files`);
    const entry = JSON.parse(fs.readFileSync(source, "utf8"));
    // A number stored in a case would be picked by hand again, and two branches would pick the same one.
    if (String(Object.keys(entry).sort()) !== String(keys)) {
      throw new Error(`${source}: a case has exactly ${keys.join(", ")}`);
    }
    // Evaluation tools want a numeric id. It moves when cases are added, so refer to a case by name.
    return { id: index + 1, name: path.basename(file, ".json"), ...entry };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const skill = process.argv[2];
  if (!skill) {
    console.error("Usage: pnpm --silent skills:evals emviz > <output>.json");
    process.exit(1);
  }
  const directory = path.resolve(import.meta.dirname, "..", "skills", skill, "evals", "cases");
  console.log(JSON.stringify({ skill_name: skill, evals: loadEvals(directory) }, null, 2));
}
