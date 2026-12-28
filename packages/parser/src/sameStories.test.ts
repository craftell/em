// Intent: the same folder shows the same Story order and the same Story for each Slice in emviz serve, which reads
// file contents, and in emviz diff, which reads the folder. Stories are ordered by the character code of their path.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "./browser.js";
import { loadEventModelProject } from "./index.js";
import type { EventModelProject } from "./types.js";

// Written in character-code order: capitals, then "_", then lowercase, then accented letters.
const names = ["Billing", "Zeta", "_draft", "a-b", "account", "ábc"];
// Every set of two or three of them.
const sets = names.flatMap((a, i) => names.slice(i + 1).flatMap((b, j) =>
  [[a, b], ...names.slice(i + j + 2).map((c) => [a, b, c])]));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-same-stories-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const shown = (project: EventModelProject) => ({
  stories: project.stories.map(({ name }) => name),
  owner: project.slices.map(({ storyName }) => storyName)
});

it.each(sets.map((set) => ({ set })))("serve and diff agree on the Stories $set", ({ set }) => {
  const files: [string, string][] = [
    [".event-modeling/config.yaml", "language: en\n"],
    ["event-model/events.yaml", "events: {}\n"],
    ["src/features/pay.slice.yaml", "slice: Pay\n"],
    ...set.map((name): [string, string] => [`event-model/stories/${name}.yaml`, `name: ${name}\nslices: [src/features/pay.slice.yaml]\n`])
  ];
  const folder = fs.mkdtempSync(path.join(root, "model-"));
  for (const [file, content] of files) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), content);
  }
  // The last Story to name a Slice owns it.
  const expected = { stories: set, owner: [set.at(-1)] };
  expect({
    diff: shown(loadEventModelProject(folder)),
    serve: shown(loadEventModelProjectFromFiles(files.reverse().map(([path, content]) => ({ path, content }))))
  }).toEqual({ diff: expected, serve: expected });
});
