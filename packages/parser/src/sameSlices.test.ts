// Intent: a project whose configuration leaves out paths.features_dir shows the same Slices in Import folder and in
// the CLI. The folders come from the defaults in skills/_shared-source/references/config-format.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "./browser.js";
import { loadEventModelProject } from "./index.js";

type Setting = [written: string | undefined, means: string];

const inDir = (dir: string, file: string) => dir ? `${dir}/${file}` : file;
const modelDirs: Setting[] = [
  [undefined, "event-model"], ["docs/model", "docs/model"], ["./docs//model/", "docs/model"],
  ["docs/old/../model", "docs/model"], [".", ""], ["", ""]
];
const storiesDirs = (modelDir: string): Setting[] => [
  [undefined, inDir(modelDir, "stories")], ["catalog/stories", "catalog/stories"], ["./catalog//stories/", "catalog/stories"]
];
const eventsFiles = (modelDir: string): Setting[] => [
  [undefined, inDir(modelDir, "events.yaml")], ["./catalog/events.yaml", "catalog/events.yaml"]
];
const extensions: Setting[] = [[undefined, ".slice.yaml"], [".slice.yml", ".slice.yml"]];

const layouts = modelDirs.flatMap(([event_model_dir, modelDir]) =>
  storiesDirs(modelDir).flatMap(([stories_dir, stories]) =>
    eventsFiles(modelDir).flatMap(([events_file, events]) =>
      extensions.map(([slice_extension, extension]) => ({
        config: JSON.stringify({ language: "en", paths: { event_model_dir, stories_dir, events_file, slice_extension } }),
        stories, events, extension
      })))));

it.each(layouts)("Import folder and the CLI show the same Slices: $config", ({ config, stories, events, extension }) => {
  const slice = (name: string): [string, string] => [name + extension, `slice: ${name}\n`];
  const files = Object.fromEntries([
    [".event-modeling/config.yaml", config],
    [events, "events:\n  OrderPlaced:\n    fields: 'id: uuid'\n"],
    [`${stories}/order.yaml`, `name: Order\nslices:\n  - lib/ship/ship${extension}\n`],
    [`${stories}/.draft.yaml`, `name: Draft\nslices:\n  - lib/draft/draft${extension}\n`],
    ["src/features/order/order.feature.yaml", `kind: feature
schema_version: 1
id: order
name: Order
stories:
  - id: pay
    name: Pay
    slices: [lib/pay/pay${extension}]
timelines: []
`],
    ...["src/features/order/place", "src/features/order/.place", "src/features/.trash/old", "event-model/features/old",
      "lib/ship/ship", "lib/pay/pay", "lib/draft/draft"].map(slice)
  ]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-same-slices-"));
  try {
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), content);
    }
    const shown = {
      cli: loadEventModelProject(root).slices.map(({ path }) => path),
      folder: loadEventModelProjectFromFiles(Object.entries(files).map(([path, content]) => ({ path, content }))).slices.map(({ path }) => path)
    };
    const expected = ["lib/pay/pay", "lib/ship/ship", "src/features/order/place"].map((name) => name + extension);
    expect(shown).toEqual({ cli: expected, folder: expected });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
