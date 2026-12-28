import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadEventModelProjectFromFiles } from "@emviz/parser";

const root = resolve(import.meta.dirname, "../../..");

/** This repository's model, read after `edit` changed the text of each file. */
export function repositoryModel(edit = (content) => content) {
  return loadEventModelProjectFromFiles(["event-model", ".event-modeling"].flatMap((directory) =>
    readdirSync(resolve(root, directory), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => resolve(entry.parentPath, entry.name)))
    .map((path) => ({ path: path.slice(root.length + 1).replaceAll("\\", "/"), content: edit(readFileSync(path, "utf8")) })));
}

/** Declares the inputs and outputs, given as `[direction, system, signal]`, of the Processor with that name. */
export function withExternalIO(content, processor, entries) {
  const list = entries.map(([direction, system, signal]) => ({ direction, system, signal }));
  return content.replace(`  name: ${processor}\n`, `  name: ${processor}\n  external_io: ${JSON.stringify(list)}\n`);
}
