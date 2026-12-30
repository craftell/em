import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { validateEventModelProject } from "@emviz/validator/browser";
import { describe, expect, it } from "vitest";
import { connectionsBefore } from "./feedbackState";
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
    return oldVersionFindings([other, ...report], connectionsBefore(project, diff), query.id).map((finding) => `${finding.check} ${finding.message}`);
  }

  const missing = "P1 Query \"CustomerAccount\" field \"currentPlanName\" has no source. No Event in from_events has it. Declare it in field_sources.";

  it("names a field that only the old version left without a source", () => {
    expect(shown("", declared)).toEqual(["M4 Another check's finding.", missing]);
  });

  it("drops a finding that only the new version has", () => {
    expect(shown(declared, "")).toEqual(["M4 Another check's finding."]);
  });
});
