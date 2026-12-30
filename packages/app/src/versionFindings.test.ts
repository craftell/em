import { diffEventModelProjects } from "@emviz/graph/browser";
import { fieldTracer, loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { validateEventModelProject } from "@emviz/validator/browser";
import { describe, expect, it } from "vitest";
import { connectionsAfter, connectionsBefore } from "./feedbackState";
import { oldVersionFindings } from "./versionFindings";

// Intent: Details of an old version reports that version's field sources, as its Fields list does.
describe("oldVersionFindings", () => {
  const model = (declaration: string) => loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: "events:\n  SubscriptionStarted:\n    fields: \"planId: string\"\n    field_sources: { planId: generated }\n" },
    { path: "src/features/view.slice.yaml", content: `slice: View Subscription\nqueries:\n  - name: CustomerAccount\n    fields: "currentPlanName: string"\n    from_events: [SubscriptionStarted]\n${declaration}` }
  ]);
  const declared = "    field_sources: { currentPlanName: [SubscriptionStarted.planId] }\n";

  /** The messages under Details while it shows the old version of the Query. */
  function shown(before: string, after: string) {
    const target = model(after);
    const { project, diff } = diffEventModelProjects(model(before), target);
    const query = project.nodes.find((node) => node.label === "CustomerAccount")!;
    const report = validateEventModelProject(target).findings.filter((finding) => finding.nodeId === query.id);
    const other = { id: "M4", severity: "warning" as const, check: "M4", message: "Another check's finding.", nodeId: query.id };
    const old = connectionsBefore(project, diff);
    const node = old.nodes.find((item) => item.id === query.id)!;
    const trace = fieldTracer(old.nodes as Parameters<typeof fieldTracer>[0], old.edges as Parameters<typeof fieldTracer>[1])(node as Parameters<ReturnType<typeof fieldTracer>>[0]);
    return oldVersionFindings([other, ...report], node, trace).map((finding) => `${finding.check} ${finding.message}`);
  }

  const missing = "P1 Query \"CustomerAccount\" field \"currentPlanName\" has no source. No Event in from_events has it. Declare it in field_sources.";

  it("names a field that only the old version left without a source", () => {
    expect(shown("", declared)).toEqual(["M4 Another check's finding.", missing]);
  });

  it("drops a finding that only the new version has", () => {
    expect(shown(declared, "")).toEqual(["M4 Another check's finding."]);
  });

  // Intent: a source naming an unregistered Event is reported as that, in either version of a diff.
  it.each([["old", connectionsBefore], ["new", connectionsAfter]] as const)("says an Event of from_events is not registered, in the %s version", (_, version) => {
    const unregistered = (type: string) => loadEventModelProjectFromFiles([
      { path: "event-model/events.yaml", content: "events: {}\n" },
      { path: "src/features/view.slice.yaml", content: `slice: View Subscription\nqueries:\n  - name: CustomerAccount\n    fields: "currentPlanName: ${type}"\n    from_events: [PlanRenamed]\n    field_sources: { currentPlanName: [PlanRenamed] }\n` }
    ]);
    const { project, diff } = diffEventModelProjects(unregistered("string"), unregistered("text"));
    const shownVersion = version(project, diff);
    const graph = shownVersion as unknown as ReturnType<typeof unregistered>;
    const query = graph.nodes.find((node) => node.label === "CustomerAccount")!;

    expect(fieldTracer(graph.nodes, graph.edges)(query).problems)
      .toEqual(['field "currentPlanName" lists source "PlanRenamed", but PlanRenamed is not a registered Event.']);
  });
});
