// Intent: the user's ask of 2026-12-28 that Import files keeps the Slice files whose extension comes from
// slice_extension, such as .slice, as Import folder does.
import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readChosenFiles } from "./readers.fixture.js";
import { planOf, plainProject, projects, type ProjectInput } from "./sameProject.fixture.js";

const chosen = (files: Record<string, string>) => Object.entries(files).map(([file, content]) => new File([content], path.posix.basename(file)));
const withoutConfig = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([file]) => file !== ".event-modeling/config.yaml"));

describe("files chosen one by one", () => {
  it("show every Slice file among them, whatever slice_extension says and also without config.yaml", async () => {
    const example = (input: Partial<ProjectInput>, withConfig: boolean): [ProjectInput, boolean] => [{ ...plainProject, ...input }, withConfig];
    const unlisted = [{ ...plainProject.slices[0]!, listed: false }];
    await fc.assert(fc.asyncProperty(projects(["none", "missing", "folder"], ["none"]), fc.boolean(), async (input, withConfig) => {
      const plan = planOf(input);
      const reading = await readChosenFiles(chosen(withConfig ? plan.files : withoutConfig(plan.files)));
      // A chosen file carries only its name, so the folders come from the Story that lists it.
      expect(reading.slices).toEqual(plan.slices.map((slice) => slice.listed ? slice.path : path.posix.basename(slice.path)).sort());
    }), {
      seed: 1, numRuns: 100, examples: [
        example({ extension: ".slice" }, true), example({ extension: ".slice" }, false),
        example({ extension: ".slice", slices: unlisted }, true), example({ extension: ".slice", slices: unlisted }, false)
      ]
    });
  });

  const model = planOf({ ...plainProject, extension: ".slice" }).files;

  it("stop and name a Slice file with a YAML mistake, also when its extension comes from slice_extension", async () => {
    await expect(readChosenFiles(chosen({ ...model, "src/features/broken.slice": "slice: Broken\ncommands:\n  - name: Pay\n    produces: [Paid\n" })))
      .rejects.toThrow("broken.slice");
  });

  it("open although a README, a picture, and a video are chosen with them, without reading the video", async () => {
    const video = Object.assign(new File([new Uint8Array(2_000_000)], "tour.mp4"), {
      text: () => Promise.reject(new Error("The import read the whole video."))
    });
    const picture = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "cart.png");
    const readme = fs.readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
    const reading = await readChosenFiles([...chosen({ ...withoutConfig(model), "README.md": readme }), picture, video]);
    expect(reading.slices).toEqual(["src/features/s0.slice"]);
  });
});
