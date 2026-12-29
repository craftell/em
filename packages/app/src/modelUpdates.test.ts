import { describe, expect, it } from "vitest";
import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { changedAfterReply, diskUpdate, diskUpdateSummary, loadFailure, type DisplayedModel } from "./modelUpdates";
import type { FeedbackSession } from "./feedbackState";
import type { EventModelProject } from "./types";

const slicePath = "event-model/features/register.slice.yaml";

function model(slice: string): EventModelProject {
  return loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events:\n  Registered:\n    fields: 'id: string'\n" },
    { path: slicePath, content: slice }
  ]) as EventModelProject;
}

const original = model("slice: Register\ncommands:\n  - name: Register\n    fields: 'id: string'\n    produces: [Registered]\n");
const edited = model("slice: Register\ncommands:\n  - name: Register\n    fields: 'id: string, email: string'\n    produces: [Registered]\nqueries:\n  - name: Account\n    from_events: [Registered]\n");

function displayed(project: EventModelProject, displayedRevision: string, overrides: Partial<DisplayedModel> = {}): DisplayedModel {
  return { sessionId: "session", view: "current", displayedRevision, project, ...overrides };
}

function session(overrides: Partial<FeedbackSession>): FeedbackSession {
  return {
    sessionId: "session", token: "token", revision: "r2", displayedRevision: "r2", project: original,
    validation: { errors: 0, warnings: 0, findings: [] },
    feedback: { status: "idle", history: [], agent: { connected: true } },
    baseline: { kind: "git", label: "HEAD" }, stale: false,
    ...overrides
  };
}

describe("disk updates", () => {
  it("reports changed and added nodes when the displayed revision changes", () => {
    const update = diskUpdate(displayed(original, "r1"), displayed(edited, "r2"))!;
    expect(update).toMatchObject({ changed: 1, added: 1, removed: 0 });
    const labels = [...update.nodeIds].map((id) => edited.nodes.find((node) => node.id === id)?.label);
    expect(labels).toEqual(expect.arrayContaining(["Register", "Account"]));
    expect(diskUpdateSummary(update)).toBe("1 changed, 1 added");
  });

  // Intent: a status edit on disk is a change the user should be told about.
  it("counts a status edit and marks its Slice, without a node change", () => {
    const slice = (status: string) => model(`status: ${status}\nslice: Register\ncommands:\n  - name: Register\n    produces: [Registered]\n`);
    const next = slice("done");
    const update = diskUpdate(displayed(slice("doing"), "r1"), displayed(next, "r2"))!;
    expect(diskUpdateSummary(update)).toBe("1 status change");
    expect([...update.nodeIds].map((id) => next.nodes.find((node) => node.id === id)?.type)).toEqual(["slice"]);
  });

  // Intent: in a diff view, a deleted Slice is announced as removed only, though the view keeps showing it.
  it("counts no status change for a Slice that a diff view keeps after its deletion", () => {
    const start = model("status: todo\nslice: Register\ncommands:\n  - name: Register\n    produces: [Registered]\n");
    const done = model("status: done\nslice: Register\ncommands:\n  - name: Register\n    produces: [Registered]\n");
    const deleted = loadEventModelProjectFromFiles([
      { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
      { path: "event-model/events.yaml", content: "events:\n  Registered:\n    fields: 'id: string'\n" }
    ]) as EventModelProject;
    const view = (target: EventModelProject, revision: string) => {
      type Input = Parameters<typeof diffEventModelProjects>[0];
      const { project, diff } = diffEventModelProjects(start as unknown as Input, target as unknown as Input);
      return displayed(project as unknown as EventModelProject, revision, { view: "session", diff });
    };
    const update = diskUpdate(view(done, "r1"), view(deleted, "r2"))!;
    expect(update.statusChanges).toBe(0);
    expect(update.removed).toBeGreaterThan(0);
    expect(update.nodeIds.size).toBe(0);
  });

  // Intent: a status change on disk is announced, also for a Slice renamed earlier in the session diff.
  it("announces a status change of a renamed Slice and highlights only its current node", () => {
    const written = (name: string, status: string) =>
      model(`status: ${status}\nslice: ${name}\ncommands:\n  - name: Register\n    produces: [Registered]\n`);
    const view = (target: EventModelProject, revision: string) => {
      type Input = Parameters<typeof diffEventModelProjects>[0];
      const { project, diff } = diffEventModelProjects(written("Register", "todo") as unknown as Input, target as unknown as Input);
      return displayed(project as unknown as EventModelProject, revision, { view: "session", diff });
    };
    const next = view(written("Enroll", "done"), "r2");
    const update = diskUpdate(view(written("Enroll", "todo"), "r1"), next)!;
    expect(update.statusChanges).toBe(1);
    expect([...update.nodeIds].map((id) => next.project.nodes.find((node) => node.id === id)?.label)).toEqual(["Enroll"]);
  });

  it("stays quiet for the first snapshot, view switches, session restarts, and same-revision polls", () => {
    expect(diskUpdate(undefined, displayed(edited, "r2"))).toBeUndefined();
    expect(diskUpdate(displayed(original, "r1"), displayed(edited, "r2", { view: "session" }))).toBeUndefined();
    expect(diskUpdate(displayed(original, "r1"), displayed(edited, "r2", { sessionId: "restarted" }))).toBeUndefined();
    expect(diskUpdate(displayed(original, "r1"), displayed(original, "r1"))).toBeUndefined();
    expect(diskUpdate(displayed(original, "r1", { displayedRevision: undefined }), displayed(edited, "r2"))).toBeUndefined();
  });

  // Intent (approved plan): the notice counts right in a diff view, where removed items stay in the project.
  it("counts connections and nodes removed while a diff view is shown", () => {
    const view = (target: EventModelProject, revision: string) => {
      type Input = Parameters<typeof diffEventModelProjects>[0];
      const { project, diff } = diffEventModelProjects(edited as unknown as Input, target as unknown as Input);
      return displayed(project as unknown as EventModelProject, revision, { view: "session", diff });
    };
    const unlinked = model("slice: Register\ncommands:\n  - name: Register\n    fields: 'id: string, email: string'\nqueries:\n  - name: Account\n    from_events: [Registered]\n");
    const withoutQuery = model("slice: Register\ncommands:\n  - name: Register\n    fields: 'id: string, email: string'\n    produces: [Registered]\n");

    expect(diskUpdateSummary(diskUpdate(view(edited, "r1"), view(unlinked, "r2"))!)).toBe("1 changed");
    expect(diskUpdateSummary(diskUpdate(view(edited, "r1"), view(withoutQuery, "r2"))!)).toBe("1 removed");
  });

  it("still announces a reload that changed no nodes", () => {
    const update = diskUpdate(displayed(original, "r1"), displayed(original, "r2"))!;
    expect(update.nodeIds.size).toBe(0);
    expect(diskUpdateSummary(update)).toBe("no node changes");
  });
});

describe("disk updates that no node carries", () => {
  type Input = Parameters<typeof diffEventModelProjects>[0];
  type Written = { timelineName?: string; secondScene?: boolean; filled?: string; slices?: string[]; stories?: string[]; events?: string[] };

  function written({ timelineName = "Customer view", secondScene = false, filled = "a@example.com", slices = ["register", "confirm"], stories = ["signup", "billing", "support"], events = ["Registered", "Paid", "Closed"] }: Written = {}): EventModelProject {
    const path = (name: string) => `event-model/features/${name}.slice.yaml`;
    const feature = [
      "kind: feature", "schema_version: 1", "id: onboarding", "name: Onboarding", "stories:",
      ...stories.flatMap((id) => [`  - id: ${id}`, `    name: ${id}`, ...(id === "signup" ? ["    slices:", ...slices.map((name) => `      - ${path(name)}`)] : ["    slices: []"])]),
      "timelines:", "  - id: view", `    name: ${timelineName}`, "    steps:",
      "      - id: register", "        story: signup", `        slice: ${path("register")}`,
      "        screen_state:", "          id: form", "          name: Form", "          values:", `            email: ${filled}`,
      ...(secondScene ? ["      - id: again", "        story: signup", "        after: [register]"] : [])
    ].join("\n");
    return loadEventModelProjectFromFiles([
      { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
      { path: "event-model/events.yaml", content: "events:\n" + events.map((name) => `  ${name}: {}\n`).join("") },
      { path: "event-model/features/onboarding.feature.yaml", content: feature },
      { path: path("register"), content: "slice: Register\ncommands:\n  - name: Register\n    produces: [Registered]\n" },
      ...(slices.includes("confirm") ? [{ path: path("confirm"), content: "slice: Confirm\ncommands:\n  - name: Confirm\n    produces: [Registered]\n" }] : [])
    ]) as EventModelProject;
  }

  // Intent: an edit that the diff panel lists under Timeline changes or Other changes is counted in the notice.
  it.each<[string, Written, string]>([
    ["an added scene", { secondScene: true }, "1 Timeline change"],
    ["a renamed Timeline", { timelineName: "Customer journey" }, "1 Timeline change"],
    ["a scene value", { filled: "b@example.com" }, "1 Timeline change"],
    ["a Slice order", { slices: ["confirm", "register"] }, "1 other change"],
    ["a Timeline name and a Slice order", { timelineName: "Customer journey", slices: ["confirm", "register"] }, "1 Timeline change, 1 other change"]
  ])("counts %s", (_, edit, summary) => {
    const update = diskUpdate(displayed(written(), "r1"), displayed(written(edit), "r2"))!;
    expect(diskUpdateSummary(update)).toBe(summary);
  });

  // Intent: the counts match the diff panel's lists, also while a diff view keeps deleted items on screen.
  it("counts in a diff view what changed in the files, for every pair of saved states", () => {
    const states = [["signup"], ["signup", "billing"], ["signup", "support"], ["signup", "billing", "support"]].flatMap((stories) =>
      [["Registered"], ["Registered", "Paid"], ["Registered", "Closed"], ["Registered", "Paid", "Closed"]].flatMap((events) =>
        [["register"], ["register", "confirm"], ["confirm", "register"]].flatMap((slices) =>
          ["Customer view", "Customer journey"].map((timelineName) => {
            const edit = { stories, events, slices, timelineName };
            return { edit, project: written(edit) };
          }))));
    const wrong: string[] = [];
    for (const baseline of [written(), written({ slices: ["confirm", "register"] })]) {
      const views = states.map(({ project }) => diffEventModelProjects(baseline as unknown as Input, project as unknown as Input));
      const shown = (index: number, revision: string) =>
        displayed(views[index].project as unknown as EventModelProject, revision, { view: "session", diff: views[index].diff });
      states.forEach(({ edit: from }, previous) => states.forEach(({ edit: to }, next) => {
        const { timelineChanges, otherChanges } = diskUpdate(shown(previous, "r1"), shown(next, "r2"))!;
        // A deletion or an addition moves nothing, so only a swap of the two Slices is an other change.
        const swapped = from.slices.length === 2 && to.slices.length === 2 && from.slices[0] !== to.slices[0];
        const expected = [from.timelineName === to.timelineName ? 0 : 1, swapped ? 1 : 0];
        if (timelineChanges !== expected[0] || otherChanges !== expected[1]) {
          wrong.push(`${JSON.stringify(from)} -> ${JSON.stringify(to)}: ${timelineChanges}, ${otherChanges}`);
        }
      }));
    }
    expect(states).toHaveLength(96);
    expect(wrong.slice(0, 3)).toEqual([]);
  }, 60_000);
});

describe("turn diff after reply", () => {
  it("flags a completed turn whose files changed after the reply", () => {
    const completed = { status: "completed" as const, history: [], agent: { connected: true } };
    expect(changedAfterReply(session({ feedback: completed, displayedRevision: "r1" }), "turn")).toBe(true);
    expect(changedAfterReply(session({ feedback: completed }), "turn")).toBe(false);
    expect(changedAfterReply(session({ feedback: completed, displayedRevision: "r1" }), "current")).toBe(false);
    expect(changedAfterReply(session({ displayedRevision: "r1" }), "turn")).toBe(false);
  });
});

describe("load failures", () => {
  it("splits the source location from the parser message", () => {
    expect(loadFailure(session({
      stale: true,
      error: slicePath + ": Unexpected flow-seq-end at line 4, column 3",
      errorSource: { path: slicePath, line: 4, column: 3 }
    }))).toEqual({ location: slicePath + ":4:3", detail: "Unexpected flow-seq-end at line 4, column 3" });
  });

  it("keeps the whole message when no source is known and ignores healthy loads", () => {
    expect(loadFailure(session({ stale: true, error: "Model changed while reading. Try again." }))).toEqual({ detail: "Model changed while reading. Try again." });
    expect(loadFailure(session({ error: undefined }))).toBeUndefined();
  });
});
