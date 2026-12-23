import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { eventProducers, storySummaries } from "./chapterNavigation";
import { traverseHistory, visiblePlaceSelection, type HistoryEntry } from "./canvasHistory";
import { selectionForNode } from "./feedbackState";
import type { EventModelProject } from "./types";

const root = resolve("../..");
function filesAt(path: string): { path: string; content: string }[] {
  return readdirSync(join(root, path)).flatMap((name) => {
    const child = `${path}/${name}`;
    return statSync(join(root, child)).isDirectory() ? filesAt(child) : [{ path: child, content: readFileSync(join(root, child), "utf8") }];
  });
}
const files = [...filesAt("event-model"), ...filesAt(".event-modeling")];
const load = (input = files) => loadEventModelProjectFromFiles(input) as EventModelProject;

describe("Chapter Canvas approved Story projection", () => {
  it("shows real Story names and counts without implying an order in All stories", () => {
    const summaries = storySummaries(load());
    expect(summaries.find((story) => story.name === "Customer Onboarding")).toMatchObject({ sliceCount: 3, order: { kind: "unspecified" } });
    expect(summaries.find((story) => story.name === "Subscription Checkout")).toMatchObject({ sliceCount: 3, order: { kind: "unspecified" } });
  });

  it("uses the existing branch Timeline order without adding graph connections", () => {
    const branch = files.filter((file) => file.path !== "event-model/stories/customer-onboarding.yaml");
    branch.push({ path: "event-model/features/customer-onboarding/customer-onboarding.feature.yaml", content: readFileSync(join(root, "docs/examples/customer-onboarding.feature.yaml"), "utf8") });
    const project = load(branch);
    const edges = JSON.stringify(project.edges);
    const timeline = project.timelines!.find((item) => item.name === "Onboarding overview")!;
    const summaries = storySummaries(project, timeline.id);
    expect(summaries.find((story) => story.name === "Register customer")?.order).toMatchObject({ kind: "timeline", rank: 0, after: [] });
    expect(summaries.find((story) => story.name === "Send welcome email")?.order).toMatchObject({ kind: "timeline", rank: 1, after: ["register"] });
    expect(summaries.find((story) => story.name === "View customer home")?.order).toMatchObject({ kind: "timeline", rank: 1, after: ["register"] });
    expect(JSON.stringify(project.edges)).toBe(edges);
  });

  it("finds the real producer of a cross-Story Event without guessing from its consumer", () => {
    const project = load();
    const event = project.nodes.find((node) => node.type === "event" && node.label === "CustomerRegistered")!;
    expect(eventProducers(project, event.id)).toEqual([expect.objectContaining({ commandName: "RegisterCustomer", storyName: "Customer Onboarding" })]);
  });

  it("restores only the original selection when a model reload reuses its node ID", () => {
    const project = load();
    const event = project.nodes.find((node) => node.type === "event" && node.label === "CustomerRegistered")!;
    const query = project.nodes.find((node) => node.type === "query" && node.label === "CustomerAccountForSubscriptionCheckout")!;
    const selection = selectionForNode(project, event.id)!;
    const movedEvent = { ...event, id: `${event.id}-reloaded` };
    const reloaded = { ...project, nodes: project.nodes.map((node) => node === event ? movedEvent : node === query ? { ...query, id: event.id } : node) };
    const visible = new Set(reloaded.nodes.map((node) => node.id));
    expect(visiblePlaceSelection(reloaded, visible, selection)).toEqual(movedEvent);
    expect(visiblePlaceSelection(reloaded, new Set([event.id]), selection)).toBeUndefined();
    const removed = { ...reloaded, nodes: reloaded.nodes.filter((node) => node !== movedEvent) };
    expect(visiblePlaceSelection(removed, visible, selection)).toBeUndefined();
  });

  it("returns captured places across every bounded combination of selection and place history", () => {
    const project = load();
    const event = project.nodes.find((node) => node.type === "event" && node.label === "CustomerRegistered")!;
    const query = project.nodes.find((node) => node.type === "query" && node.label === "CustomerAccountForSubscriptionCheckout")!;
    const eventSelection = selectionForNode(project, event.id)!;
    const querySelection = selectionForNode(project, query.id)!;
    const selection: HistoryEntry = { kind: "selection", selection: querySelection };
    const original: HistoryEntry = { kind: "place", place: { selection: eventSelection, collapsed: new Set([project.stories[0].path]), viewport: { x: 108.31, y: 219.237, zoom: 0.210413 } } };
    const reached: HistoryEntry = { kind: "place", place: { selection: eventSelection, collapsed: new Set(), viewport: { x: 142.607, y: 224.707, zoom: 0.7 } } };
    for (let mask = 0; mask < 32; mask++) {
      const entries = Array.from({ length: 5 }, (_, index) => mask & (1 << index) ? selection : original);
      const back = [...entries.slice(0, 3), original];
      const forward = entries.slice(3);
      const backward = traverseHistory(back, forward, "back", reached);
      expect(backward.target).toEqual(original);
      const again = traverseHistory(backward.back, backward.forward, "forward", backward.target);
      expect(again.target).toEqual(reached);
      expect(again.back).toEqual(back);
      expect(again.forward).toEqual(forward);
    }
  });

  it("uses only explicit producer edges for every subset of six real producer relationships", () => {
    const project = load();
    const producerEdges = project.edges.filter((edge) => edge.kind === "command-event").slice(0, 6);
    expect(producerEdges).toHaveLength(6);
    for (let mask = 0; mask < 64; mask++) {
      const kept = producerEdges.filter((_, index) => (mask & (1 << index)) !== 0);
      const subset = { ...project, edges: [...project.edges.filter((edge) => edge.kind !== "command-event"), ...kept] };
      for (const event of project.nodes.filter((node) => node.type === "event")) {
        const expected = kept.filter((edge) => edge.target === event.id).map((edge) => edge.source).sort();
        expect(eventProducers(subset, event.id).map((producer) => producer.commandId).sort()).toEqual(expected);
      }
    }
    const event = project.nodes.find((node) => node.type === "event" && node.label === "CustomerRegistered")!;
    for (let mask = 0; mask < 4; mask++) {
      const sources = producerEdges.slice(0, 2).filter((_, index) => mask & (1 << index));
      const edges = sources.map((edge) => ({ ...edge, target: event.id }));
      const model = { ...project, edges };
      expect(eventProducers(model, event.id).map((producer) => producer.commandId).sort()).toEqual(sources.map((edge) => edge.source).sort());
    }
  });
});
