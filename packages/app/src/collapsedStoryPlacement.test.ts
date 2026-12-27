import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { expect, it } from "vitest";
import { actorOptions } from "./actors";
import { stableStoryId } from "./canvasState";
import type { LaneView } from "./lanes";
import { toFlow } from "./layout";
import inputs from "./layoutBaseline.inputs.json";

const project = loadEventModelProjectFromFiles(inputs[1]);

function subsets<T>(values: readonly T[]): T[][] {
  return values.reduce<T[][]>((sets, value) => [...sets, ...sets.map((set) => [...set, value])], [[]]);
}

it("keeps collapsed Story headers separate under Actor filtering", () => {
  const actorSelections = subsets(actorOptions(project).map((actor) => actor.id));
  const storyIds = project.stories.map(stableStoryId);
  const laneViews: LaneView[] = ["off", "compact", "expanded"];
  for (const timelineId of [undefined, ...(project.timelines ?? []).map((timeline) => timeline.id)]) {
    for (const collapsed of subsets(storyIds)) {
      for (const actorIds of actorSelections) {
        for (const includeUnassigned of [false, true]) {
          if (!actorIds.length && !includeUnassigned) continue;
          for (const laneView of laneViews) {
            const { nodes, edges } = toFlow(project, undefined, {
              timelineId, laneView, edgeVisibility: "all", collapsedStoryIds: new Set(collapsed),
              actorFilter: { actorIds, includeUnassigned }
            });
            const stories = nodes.filter((node) => node.data.projectNode.type === "story" && !node.hidden);
            if (actorIds.length === 1 && actorIds[0] === "Customer" && !includeUnassigned && collapsed.length === storyIds.length) {
              const registration = stories.find((node) => node.data.projectNode.label === "Register customer");
              const home = stories.find((node) => node.data.projectNode.label === "View customer home");
              expect(registration?.data.collapsed).toBe(true);
              expect(home?.data.collapsed).toBe(true);
              // In expanded lanes the line leaves the Event's chip; elsewhere it leaves the Story header.
              const registered = nodes.find((node) => !node.hidden && node.data.projectNode.label === "CustomerRegistered");
              expect(edges).toContainEqual(expect.objectContaining({
                source: laneView === "expanded" ? registered?.id : registration?.id, target: home?.id, data: expect.objectContaining({ kind: "event-query" })
              }));
              expect(stories.map((node) => node.data.projectNode.label)).not.toContain("Layout Stress Test");
            }
            for (const [index, a] of stories.entries()) {
              for (const b of stories.slice(index + 1)) {
                if (!a.data.collapsed && !b.data.collapsed) continue;
                const overlap = a.position.x < b.position.x + b.initialWidth! && b.position.x < a.position.x + a.initialWidth! &&
                  a.position.y < b.position.y + b.initialHeight! && b.position.y < a.position.y + a.initialHeight!;
                expect(overlap, JSON.stringify({ timelineId, collapsed, actorIds, includeUnassigned, laneView, stories: [a.id, b.id] })).toBe(false);
              }
            }
          }
        }
      }
    }
  }
// Laying out every combination nearly fills the 5 s default on a shared CI runner.
}, 30_000);
