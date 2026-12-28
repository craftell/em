import { createHash } from "node:crypto";
import fixture from "./layoutBaseline.fixture.json";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { toFlow } from "./layout";
// Inputs and expected outputs were captured from 4970773 so later example edits do not redefine the layout baseline.
// A Story was 40 narrower then, because the space right of its last Slice was missing. Nothing else may differ.
import inputs from "./layoutBaseline.inputs.json";

describe("layout extraction preserves the existing canvas", () => {
  it("matches every node, edge and count for the repository model and its branch timeline", () => {
    for (const [index, input] of inputs.entries()) {
      const project = loadEventModelProjectFromFiles(input);
      for (const timelineId of [undefined, ...(project.timelines ?? []).map((timeline) => timeline.id)]) {
        for (const selectedId of [undefined, ...project.nodes.map((node) => node.id)]) {
          for (const edgeVisibility of ["auto", "intra-slice", "all"] as const) {
            const options = { timelineId, edgeVisibility };
            const { nodes: drawn, edges, counts } = toFlow(project, selectedId, options);
            const nodes = drawn.map((node) => node.data.projectNode.type === "story"
              ? { ...node, initialWidth: node.initialWidth! - 40, style: { ...node.style, width: Number(node.style!.width) - 40 } } : node);
            const key = JSON.stringify([index, timelineId ?? null, selectedId ?? null, edgeVisibility]);
            const actual = createHash("sha256").update(JSON.stringify({ nodes, edges, counts })).digest("hex");
            expect(actual).toBe((fixture as Record<string, string>)[key]);
          }
        }
      }
    }
  });
});
