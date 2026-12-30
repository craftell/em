import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { projectTimeline } from "./timeline";
import { selectionForOccurrence } from "./feedbackState";
import { visiblePlaceSelection } from "./canvasHistory";

const payment = "event-model/features/checkout/collect-payment.slice.yaml";
const status = "event-model/features/checkout/status.slice.yaml";
const paymentYaml = readFileSync(new URL("../../../event-model/features/subscription-checkout/collect-payment/collect-payment.slice.yaml", import.meta.url), "utf8");
const statusYaml = readFileSync(new URL("../../cli/test-fixtures/subscription-status/existing.slice.yaml", import.meta.url), "utf8");

function model(first: string, second: string, subscription = statusYaml) {
  const step = (id: string, path: string, examples: string) => `      - id: ${id}\n        story: checkout\n        slice: ${path}\n${examples ? `        examples: ${examples}\n` : ""}`;
  return loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: readFileSync(new URL("../../../event-model/events.yaml", import.meta.url), "utf8") },
    { path: payment, content: paymentYaml },
    { path: status, content: subscription },
    { path: "event-model/features/checkout/checkout.feature.yaml", content: `kind: feature\nid: checkout\nschema_version: 1\nname: Checkout\nstories:\n  - id: checkout\n    name: Checkout\n    slices: [${payment}, ${status}]\ntimelines:\n  - id: lifecycle\n    name: Lifecycle\n    steps:\n${step("first", status, first)}${step("second", status, second)}${step("payment", payment, "[Card declined]")}` }
  ]);
}
const occurrence = (step: string) => JSON.stringify(["checkout", "lifecycle", step]);
const names = (project: ReturnType<typeof model>, step: string) => projectTimeline(project, project.timelines![0]).nodes.filter((node) => node.type === "gwt" && node.occurrenceId === occurrence(step)).map((node) => node.label);

const sceneCases = [
  ["", ["Card declined", "Later success"]],
  ["[]", []],
  ["[Card declined]", ["Card declined"]],
  ["[Later success]", ["Later success"]],
  ["[Missing]", []],
  ["invalid", []]
] as const;

describe("scene examples from the approved confirmation lane request", () => {
  it("uses the scene's slice when payment and subscription share a scenario name", () => {
    const project = model("[Card declined]", "[Later success]");
    expect(names(project, "first")).toEqual(["Card declined"]);
    expect(names(project, "second")).toEqual(["Later success"]);
    expect(names(project, "payment")).toEqual(["Card declined"]);
    const nodes = projectTimeline(project, project.timelines![0]).nodes;
    expect(nodes.find((node) => node.type === "gwt" && node.occurrenceId === occurrence("first"))?.then?.[0].fields).toContain("paymentStatus: 'pending'");
    expect(nodes.find((node) => node.type === "gwt" && node.occurrenceId === occurrence("payment"))?.then?.[0].name).toBe("PaymentFailed");
  });

  it.each(sceneCases)("keeps each scene independent for %s", (first, expected) => {
    for (const [second, expectedSecond] of sceneCases) {
      const project = model(first, second);
      expect(names(project, "first")).toEqual(expected);
      expect(names(project, "second")).toEqual(expectedSecond);
      expect(names(project, "payment")).toEqual(["Card declined"]);
    }
  });

  it("does not restore a removed scene example from another occurrence", () => {
    const original = model("[Card declined]", "[Card declined]");
    const originalView = projectTimeline(original, original.timelines![0]);
    const node = originalView.nodes.find((item) => item.type === "gwt" && item.occurrenceId === occurrence("first"))!;
    const selection = selectionForOccurrence(original, node)!;
    const updated = model("[]", "[Card declined]");
    const updatedView = projectTimeline(updated, updated.timelines![0]);
    const visible = new Set([occurrence("first"), occurrence("second")]);
    expect(visiblePlaceSelection(updated, new Set(), selection, updatedView.nodes, visible)).toBeUndefined();
    expect(names(updated, "second")).toEqual(["Card declined"]);
  });

  it("shows no cards for a slice without scenarios", () => {
    const project = model("[Card declined]", "", statusYaml.slice(0, statusYaml.indexOf("gwt:")));
    expect(names(project, "first")).toEqual([]);
    expect(names(project, "second")).toEqual([]);
    expect(project.sceneLinks![occurrence("first")].examples).toMatchObject([{ status: "broken", reason: "unknown-scenario" }]);
  });

  it("reports the original index after a malformed scenario name", () => {
    const project = model("[42, Missing]", "[]");
    const messages = project.modelIssues!.filter((issue) => issue.check === "F2").map((issue) => issue.message);
    expect(messages.some((message) => message.includes("examples[0]") && message.includes("scenario name"))).toBe(true);
    expect(messages.some((message) => message.includes("examples[1]") && message.includes("unknown-scenario"))).toBe(true);
  });

  it("reports missing, ambiguous, and malformed references without discarding the timeline", () => {
    const duplicate = statusYaml.replace("- name: Later success", "- name: Card declined");
    const project = model("[Card declined, Missing]", "invalid", duplicate);
    expect(project.timelines).toHaveLength(1);
    expect(project.sceneLinks![occurrence("first")].examples).toMatchObject([
      { status: "broken", reason: "ambiguous-scenario", written: "Card declined" },
      { status: "broken", reason: "unknown-scenario", written: "Missing" }
    ]);
    expect(project.sceneLinks![occurrence("second")].malformed).toMatchObject([{ at: "examples" }]);
    expect(project.modelIssues?.filter((issue) => issue.check === "F2")).toHaveLength(3);
    expect(names(project, "first")).toEqual([]);
    expect(names(project, "second")).toEqual([]);
  });
});
