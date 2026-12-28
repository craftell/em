// Intent: the user's ask to see what is done. Each Slice has a status (external, todo, doing, done by default,
// configurable); completion counts each Slice file once and leaves external out; a model without statuses is
// unchanged; an unknown status or a wrong configuration is a validation error.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles, type InMemoryEventModelFile } from "./browser.js";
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
    const { sliceStatuses } = resolveSliceStatuses([
      ["done", { counts_as: "in_progress" }],
      ["released", { counts_as: "done" }],
      ["shipped", { counts_as: "done" }],
      ["later", { counts_as: "excluded" }]
    ], [{ path: "a", status: "done" }]);
    const tally = tallySlices(sliceStatuses!, ["done", "released", "shipped", "later"].map((status) => ({ path: status, status })));
    expect({ done: tally.done, total: tally.total }).toEqual({ done: 2, total: 3 });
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

  it("lists number-like status keys in the written order", () => {
    const config = 'slice_statuses:\n  "10": { counts_as: in_progress }\n  2: { counts_as: done }\n';
    const files = sample({ [register]: '"2"', [welcome]: '"10"' }, config);
    const project = JSON.parse(JSON.stringify(loadEventModelProjectFromFiles(files))) as ReturnType<typeof loadEventModelProjectFromFiles>;
    expect(tallySlices(project.sliceStatuses!, project.slices).states.map(({ state }) => state.name)).toEqual(["10", "2"]);
  });

  it("never counts a value that is not text, even when a status is named like it", () => {
    const config = 'slice_statuses:\n  "false": { counts_as: done }\n';
    const files = sample({ [register]: "false" }, config);
    const project = loadEventModelProjectFromFiles(files);
    expect(tallySlices(project.sliceStatuses!, project.slices).done).toBe(0);
    expect(issues(files).map((issue) => issue.check)).toEqual(["ST1"]);
  });

  it("opens a model whose anchors make a status or the status list circular", () => {
    const config = "slice_statuses:\n  done: { counts_as: done, name: &name [*name] }\n";
    const files = sample({ [register]: "&loop [*loop]" }, config);
    const project = loadEventModelProjectFromFiles(files);
    expect(() => JSON.stringify(project)).not.toThrow();
    expect(issues(files).map((issue) => issue.check)).toEqual(["ST2", "ST1"]);
  });

  it("keeps an old registry whose only Event is named slice_statuses when its files are chosen one by one", () => {
    const files = [
      { path: "events.yaml", content: "slice_statuses:\n  fields: 'id: uuid'\n" },
      { path: "a.slice.yaml", content: "slice: A\n" }
    ];
    expect(loadEventModelProjectFromChosenFiles(files).events.map((event) => event.name)).toEqual(["slice_statuses"]);
  });

  it("reads a config that holds only slice_statuses as the config when its files are chosen", () => {
    const files = [
      { path: "config.yaml", content: "slice_statuses:\n  review: { counts_as: done }\n" },
      { path: "events.yaml", content: "events: {}\n" },
      { path: "a.slice.yaml", content: "status: review\nslice: A\n" }
    ];
    expect(loadEventModelProjectFromChosenFiles(files).sliceStatuses?.map((status) => status.id)).toEqual(["review"]);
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
  // The 4,096 #RRGGBB values that repeat each digit, the contrast computed here as WCAG 2 defines it.
  it("reaches 4.5:1 on each color that #RGB can write", () => {
    const luminance = (color: string) => [1, 3, 5].reduce((sum, start, index) => {
      const value = parseInt(color.slice(start, start + 2), 16) / 255;
      return sum + [0.2126, 0.7152, 0.0722][index]! * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
    for (let index = 0; index < 4096; index += 1) {
      const color = "#" + [...index.toString(16).padStart(3, "0")].map((digit) => digit + digit).join("");
      const [dark, light] = [luminance(color), luminance(textColorOn(color))].sort((a, b) => a - b) as [number, number];
      expect((light + 0.05) / (dark + 0.05), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([["#9ca3af", "#1f2933"], ["#2563eb", "#ffffff"], ["#facc15", "#1f2933"], ["#15752f", "#ffffff"], ["#808080", "#000000"]])("on %s is %s", (color, ink) => {
    expect(textColorOn(color)).toBe(ink);
  });
});
