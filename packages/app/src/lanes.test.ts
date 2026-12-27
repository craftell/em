import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { toFlow } from "./layout";
import { laneResolver } from "./lanes";
import { CHIP_HEIGHT } from "./overview";

const root = resolve(new URL("../../..", import.meta.url).pathname);
const paths = execFileSync("git", ["ls-files", "event-model", ".event-modeling/config.yaml"], { cwd: root, encoding: "utf8" }).trim().split("\n");
const files = paths.map((path) => ({ path, content: readFileSync(resolve(root, path), "utf8") }));
const timelineFiles = files.filter((file) => file.path !== "event-model/stories/customer-onboarding.yaml");
timelineFiles.push({ path: "event-model/features/customer-onboarding/customer-onboarding.feature.yaml", content: readFileSync(resolve(root, "docs/examples/customer-onboarding.feature.yaml"), "utf8") });

const geometry = (flow: ReturnType<typeof toFlow>) => flow.nodes.map((node) => [node.id, node.position.x, node.style?.width, node.hidden]);
const identity = (flow: ReturnType<typeof toFlow>) => flow.nodes.map((node) => [node.id, node.type, node.hidden]);

describe("approved lane projection invariants", () => {
  it("preserves IDs and visibility, and keeps X and width across compact and expanded on real models", () => {
    for (const source of [files, timelineFiles]) {
      const project = loadEventModelProjectFromFiles(source);
      const original = JSON.stringify(project);
      for (const timelineId of [undefined, ...(project.timelines ?? []).map((timeline) => timeline.id)]) {
        for (const actorFilter of [{ actorIds: [], includeUnassigned: false }, { actorIds: ["Customer"], includeUnassigned: false }, { actorIds: [], includeUnassigned: true }]) {
          for (const collapsedStoryIds of [new Set<string>(), new Set(project.stories.map((story) => story.id ?? story.path))]) {
           for (const screenHeights of [undefined, new Map(project.nodes.filter((node) => ["screen", "processor", "command", "query", "event"].includes(node.type)).map((node) => [node.id, 152]))]) {
            const options = { timelineId, actorFilter, collapsedStoryIds, screenHeights, edgeVisibility: "all" as const };
            const off = toFlow(project, undefined, { ...options, laneView: "off" });
            const compact = toFlow(project, undefined, { ...options, laneView: "compact" });
            const expanded = toFlow(project, undefined, { ...options, laneView: "expanded" });
            expect(identity(compact)).toEqual(identity(off));
            // Collapsed Stories differ on purpose in expanded lanes: see overview.test.ts.
            if (collapsedStoryIds.size === 0) {
              expect(identity(expanded)).toEqual(identity(off));
              expect(geometry(compact)).toEqual(geometry(expanded));
            }
            if (timelineId) expect(geometry(compact)).toEqual(geometry(off));
            expect(compact.edges.map((edge) => [edge.id, edge.source, edge.target, edge.hidden])).toEqual(off.edges.map((edge) => [edge.id, edge.source, edge.target, edge.hidden]));
            expect(compact.counts).toEqual(off.counts);
            if (!timelineId && actorFilter.actorIds.length === 0 && !actorFilter.includeUnassigned && collapsedStoryIds.size === 0) {
              const stories = project.stories.map((story) => compact.nodes.find((node) => node.data.projectNode.type === "story" && node.data.storyId === (story.id ?? story.path))!);
              expect(stories.every(Boolean)).toBe(true);
              for (let i = 1; i < stories.length; i++) expect(stories[i].position.x).toBeGreaterThan(stories[i - 1].position.x);
            }
            const shifts = new Map<string, number>();
            for (const node of compact.nodes) {
              const before = off.nodes.find((candidate) => candidate.id === node.id)!;
              if (node.data.projectNode.type === "event" && before.position.x === -128) {
                expect(node.position.x).toBe(-128);
              } else if (!timelineId && !node.hidden && node.data.storyId) {
                const shift = node.position.x - before.position.x;
                const previous = shifts.get(node.data.storyId);
                if (previous !== undefined) expect(shift).toBe(previous);
                else shifts.set(node.data.storyId, shift);
              }
            }
            for (const flow of [compact, expanded]) {
              const cards = flow.nodes.filter((node) => !node.hidden && !["story", "slice"].includes(node.data.projectNode.type));
              for (const card of cards) {
                const width = Number(card.style?.width);
                const height = card.data.chip ? CHIP_HEIGHT : card.data.projectNode.type === "gwt" ? 170 : screenHeights?.get(card.id) ?? 92;
                const bands = flow.bands.filter((band) => card.position.x >= band.x && card.position.x + width <= band.x + band.width && card.position.y >= band.y && card.position.y + height <= band.y + band.height);
                expect(bands).toHaveLength(1);
              }
              for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
                const a = cards[i], b = cards[j];
                const aw = Number(a.style?.width), bw = Number(b.style?.width);
                const ah = a.data.chip ? CHIP_HEIGHT : a.data.projectNode.type === "gwt" ? 170 : screenHeights?.get(a.id) ?? 92;
                const bh = b.data.chip ? CHIP_HEIGHT : b.data.projectNode.type === "gwt" ? 170 : screenHeights?.get(b.id) ?? 92;
                expect(a.position.x < b.position.x + bw && b.position.x < a.position.x + aw && a.position.y < b.position.y + bh && b.position.y < a.position.y + ah).toBe(false);
              }
            }
           }
          }
        }
      }
      expect(JSON.stringify(project)).toBe(original);
    }
  });

  it("uses explicit Registry domains and separates shared screens and processors", () => {
    const project = loadEventModelProjectFromFiles(files);
    project.events = project.events.map((event) => event.name === "PaymentCollected" ? { ...event, domain: "payments" } : event);
    const lane = laneResolver(project, "expanded");
    const event = project.nodes.find((node) => node.type === "event" && node.sourceName === "PaymentCollected")!;
    const shared = project.nodes.find((node) => node.type === "screen" && (node.actors?.length ?? 0) > 1)!;
    const processor = project.nodes.find((node) => node.type === "processor")!;
    expect(lane(event).id).toBe("domain:payments");
    expect(lane(shared).id).toBe("actors:shared");
    expect(lane(processor).id).toBe("processors");
  });
});
