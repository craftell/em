import { createHash } from "node:crypto";
import fixture from "./layoutBaseline.fixture.json";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { toFlow } from "./layout";

const root = resolve(new URL("../../..", import.meta.url).pathname);
const paths = execFileSync("git", ["ls-files", "event-model", ".event-modeling/config.yaml"], { cwd: root, encoding: "utf8" }).trim().split("\n");
const files = paths.map((path) => ({ path, content: readFileSync(resolve(root, path), "utf8") }));
const timelineFiles = files.filter((file) => file.path !== "event-model/stories/customer-onboarding.yaml");
timelineFiles.push({
  path: "event-model/features/customer-onboarding/customer-onboarding.feature.yaml",
  content: readFileSync(resolve(root, "docs/examples/customer-onboarding.feature.yaml"), "utf8")
});

describe("layout extraction preserves the existing canvas", () => {
  it("matches every node, edge and count for the repository model and its branch timeline", () => {
    for (const [index, input] of [files, timelineFiles].entries()) {
      const project = loadEventModelProjectFromFiles(input);
      for (const timelineId of [undefined, ...(project.timelines ?? []).map((timeline) => timeline.id)]) {
        for (const selectedId of [undefined, ...project.nodes.map((node) => node.id)]) {
          for (const edgeVisibility of ["auto", "intra-slice", "all"] as const) {
            const options = { timelineId, edgeVisibility };
            const { nodes, edges, counts } = toFlow(project, selectedId, options);
            const key = JSON.stringify([index, timelineId ?? null, selectedId ?? null, edgeVisibility]);
            const actual = createHash("sha256").update(JSON.stringify({ nodes, edges, counts })).digest("hex");
            expect(actual).toBe((fixture as Record<string, string>)[key]);
          }
        }
      }
    }
  });
});
