// Intent: the user's ask to see what is done. Each Slice has a status (external, todo, doing, done by default,
// configurable); completion counts each Slice file once and leaves external out; a model without statuses is
// unchanged; an unknown status or a wrong configuration is a validation error.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles, type InMemoryEventModelFile } from "./browser.js";
import { resolveSliceStatuses, tallySlices, textColorOn } from "./sliceStatus.js";

const repo = new URL("../../..", import.meta.url).pathname;
const read = (file: string) => fs.readFileSync(repo + file, "utf8");
const register = "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml";
const welcome = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";

function sample(statuses: Record<string, string>, config = ""): InMemoryEventModelFile[] {
  return [
    { path: ".event-modeling/config.yaml", content: read(".event-modeling/config.yaml") + config },
    ...["event-model/events.yaml", "event-model/stories/customer-onboarding.yaml", register, welcome]
      .map((path) => ({ path, content: (statuses[path] === undefined ? "" : `status: ${statuses[path]}\n`) + read(path) }))
  ];
}
const issues = (files: InMemoryEventModelFile[]) =>
  (loadEventModelProjectFromFiles(files).modelIssues ?? []).filter((issue) => issue.check.startsWith("ST"));

describe("completion counting", () => {
  // Every combination of up to five Slice files over each kind of state.
  it("counts every Slice file once, leaving external out and counting only done as done", () => {
    const written = [undefined, "external", "todo", "doing", "done", "dnoe"];
    const { sliceStatuses } = resolveSliceStatuses(undefined, [{ path: "a", status: "todo" }]);
    let cases = 0;
    let combinations: (string | undefined)[][] = [[]];
    for (let length = 0; length <= 5; length += 1) {
      for (const combination of combinations) {
        const slices = combination.map((status, index) => ({ path: `${index}.slice.yaml`, status }));
        // Each file appears again in reverse order, as in a Timeline that repeats it.
        const tally = tallySlices(sliceStatuses!, [...slices, ...[...slices].reverse()]);
        expect({ done: tally.done, total: tally.total }, combination.join()).toEqual({
          done: combination.filter((status) => status === "done").length,
          total: combination.filter((status) => status !== "external").length
        });
        expect(tally.states.reduce((sum, entry) => sum + entry.count, 0)).toBe(combination.length);
        cases += 1;
      }
      combinations = combinations.flatMap((combination) => written.map((status) => [...combination, status]));
    }
    expect(cases).toBe(9331);
  });

  it("counts by the configured category, not by the status name", () => {
    const { sliceStatuses } = resolveSliceStatuses({
      done: { counts_as: "in_progress" },
      released: { counts_as: "done" },
      later: { counts_as: "excluded" }
    }, [{ path: "a", status: "done" }]);
    const tally = tallySlices(sliceStatuses!, [{ path: "a", status: "done" }, { path: "b", status: "released" }, { path: "c", status: "later" }]);
    expect({ done: tally.done, total: tally.total }).toEqual({ done: 1, total: 2 });
  });
});

describe("statuses in a loaded model", () => {
  it("adds nothing to a model that writes no status", () => {
    const project = loadEventModelProjectFromFiles(sample({}));
    expect(project).not.toHaveProperty("sliceStatuses");
    expect(project.nodes.filter((node) => "status" in node)).toEqual([]);
    expect(issues(sample({}))).toEqual([]);
  });

  it("gives the default statuses and colors once one Slice writes a status", () => {
    const project = loadEventModelProjectFromFiles(sample({ [register]: "done" }));
    expect(project.sliceStatuses?.map((status) => [status.id, status.color, status.countsAs])).toEqual([
      ["external", "#9ca3af", "excluded"],
      ["todo", "#2563eb", "not_started"],
      ["doing", "#facc15", "in_progress"],
      ["done", "#15752f", "done"]
    ]);
    expect(issues(sample({ [register]: "done" }))).toEqual([]);
  });

  it("reports an unknown status with the names to use and keeps the written value", () => {
    const files = sample({ [register]: "dnoe" });
    expect(issues(files)).toEqual([{ check: "ST1", path: register, message: 'Unknown status "dnoe". Use one of: external, todo, doing, done.' }]);
    expect(loadEventModelProjectFromFiles(files).slices.find((slice) => slice.path === register)?.status).toBe("dnoe");
  });

  it("accepts an added status and rejects a default one the written list leaves out", () => {
    const config = 'slice_statuses:\n  review: { name: レビュー中, color: "#7c3aed", counts_as: in_progress }\n  done: { counts_as: done }\n';
    const files = sample({ [register]: "review", [welcome]: "todo" }, config);
    expect(issues(files).map((issue) => issue.message)).toEqual(['Unknown status "todo". Use one of: review, done.']);
    expect(loadEventModelProjectFromFiles(files).sliceStatuses?.[0]).toEqual({ id: "review", name: "レビュー中", color: "#7c3aed", countsAs: "in_progress" });
  });

  it.each([
    ["slice_statuses:\n", "slice_statuses must be a mapping with at least one status."],
    ["slice_statuses:\n  review: {}\n", 'Status "review" counts_as must be one of: excluded, not_started, in_progress, done.'],
    ['slice_statuses:\n  done: { counts_as: done, color: green }\n', 'Status "done" color must be a quoted #RRGGBB value.']
  ])("reports a wrong configuration even without a written status: %j", (config, message) => {
    expect(issues(sample({}, config))).toEqual([{ check: "ST2", path: ".event-modeling/config.yaml", message }]);
  });
});

describe("text on a status color", () => {
  it.each([["#9ca3af", "#1f2933"], ["#2563eb", "#ffffff"], ["#facc15", "#1f2933"], ["#15752f", "#ffffff"]])("on %s is %s", (color, ink) => {
    expect(textColorOn(color)).toBe(ink);
  });
});
