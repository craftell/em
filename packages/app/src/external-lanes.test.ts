import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { toFlow } from "./layout";
import type { EventModelProject, ExternalIO } from "./types";

const root = resolve(new URL("../../..", import.meta.url).pathname);
const files = execFileSync("git", ["ls-files", "event-model", ".event-modeling/config.yaml"], { cwd: root, encoding: "utf8" })
  .trim().split("\n").map((path) => ({ path, content: readFileSync(resolve(root, path), "utf8") }));
const declarations: { slice: string; entry: ExternalIO }[] = [
  { slice: "Send Welcome Email", entry: { direction: "in", system: "mail-provider", signal: "DeliveryStatusReceived" } },
  { slice: "Send Welcome Email", entry: { direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" } },
  { slice: "Collect Payment", entry: { direction: "out", system: "payment-provider", signal: "CollectPaymentRequest" } }
];

function withDeclarations(mask: number): EventModelProject {
  const project = loadEventModelProjectFromFiles(files);
  for (const [index, { slice, entry }] of declarations.entries()) {
    if (!(mask & (1 << index))) continue;
    const target = project.slices.find((item) => item.title === slice)!;
    target.screen.externalIO = [...(target.screen.externalIO ?? []), entry];
  }
  return project;
}

const identity = (flow: ReturnType<typeof toFlow>) => ({
  nodes: flow.nodes.map((node) => [node.id, node.position.x, node.hidden]),
  edges: flow.edges.map((edge) => [edge.id, edge.source, edge.target, edge.hidden]),
  counts: flow.counts
});

describe("explicit external lanes (approved Canvas design)", () => {
  it("preserves existing IDs, horizontal positions, edges and counts for every combination of the three declared signals", () => {
    const original = withDeclarations(0);
    for (let mask = 0; mask < 8; mask++) {
      const project = withDeclarations(mask);
      for (const collapsed of [false, true]) {
        const collapsedStoryIds = new Set(collapsed ? project.stories.map((story) => story.id ?? story.path) : []);
        const base = { collapsedStoryIds, edgeVisibility: "all" as const };
        const compact = toFlow(project, undefined, { ...base, laneView: "compact" });
        const expanded = toFlow(project, undefined, { ...base, laneView: "expanded" });
        // Collapsed Stories in expanded lanes keep Event chips, which compact lanes do not.
        if (!collapsed) expect(identity(compact)).toEqual(identity(expanded));
        expect(identity(expanded)).toEqual(identity(toFlow(original, undefined, { ...base, laneView: "expanded" })));
        expect(identity(compact)).toEqual(identity(toFlow(original, undefined, { ...base, laneView: "compact" })));
        expect(compact.externalMarkers).toHaveLength(collapsed ? 0 : declarations.filter((_, index) => mask & (1 << index)).length);
        expect(expanded.externalMarkers).toHaveLength(compact.externalMarkers.length);
        expect(toFlow(project, undefined, { ...base, laneView: "off" }).externalMarkers).toEqual([]);
      }
    }
  });

  it("hides the external system lane when its Processor is outside the selected Story", () => {
    const project = withDeclarations(4);
    const flow = toFlow(project, undefined, { laneView: "expanded", scope: "story", focusedStory: "Customer Onboarding" });
    expect(flow.externalMarkers).toEqual([]);
    expect(flow.bands.some((band) => band.laneId === "external:out:payment-provider")).toBe(false);
  });

  it("does not infer external input from the documented GPS translator Given", () => {
    const translator = readFileSync(resolve(root, "packages/app/tests/fixtures/translate-gps-location.slice.yaml"), "utf8");
    const project = loadEventModelProjectFromFiles([...files, { path: "event-model/features/external-location/translate-gps-location.slice.yaml", content: translator }]);
    for (const laneView of ["compact", "expanded"] as const) {
      expect(toFlow(project, undefined, { laneView }).externalMarkers).toEqual([]);
    }
  });

  it("groups two signals to one marker for each Processor, direction and system", () => {
    const project = withDeclarations(2);
    const slice = project.slices.find((item) => item.title === "Send Welcome Email")!;
    slice.screen!.externalIO!.push({ direction: "out", system: "mail-provider", signal: "RetryWelcomeEmailRequest" });
    const flow = toFlow(project, undefined, { laneView: "expanded" });
    expect(flow.externalMarkers).toHaveLength(1);
    expect(flow.externalMarkers[0].signals).toEqual(["SendWelcomeEmailRequest", "RetryWelcomeEmailRequest"]);
  });
});
