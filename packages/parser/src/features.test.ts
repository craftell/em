import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEventModelProject } from "./index.js";
import { loadEventModelProjectFromFiles, type InMemoryEventModelFile } from "./browser.js";

const roots: string[] = [];
const featurePath = "event-model/features/membership.feature.yaml";
const feature = `kind: feature
id: membership
schema_version: 1
name: Membership
stories:
  - id: register
    name: Registration
    slices: [event-model/features/register.slice.yaml]
  - id: profile
    name: Profile
    slices: [event-model/features/profile.slice.yaml]
  - id: leave
    name: Leave
    slices: [event-model/features/leave.slice.yaml]
timelines:
  - id: membership
    name: Membership lifecycle
    steps:
      - id: registration
        story: register
      - id: profile
        story: profile
        after: [registration]
      - id: leave
        story: leave
        after: [registration]
  - id: short
    name: Short lifecycle
    steps:
      - id: registration
        story: register
      - id: leave
        story: leave
        after: [registration]
`;

function files(content = feature): InMemoryEventModelFile[] {
  return [
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events:\n  MemberRegistered:\n    fields: 'id: string'\n" },
    { path: featurePath, content },
    { path: "event-model/features/register.slice.yaml", content: "slice: Register\nscreen:\n  executes: [Register]\ncommands:\n  - name: Register\n    produces: [MemberRegistered]\n" },
    { path: "event-model/features/profile.slice.yaml", content: "slice: Profile\nscreen:\n  reads: [MemberForProfile]\nqueries:\n  - name: MemberForProfile\n    from_events: [MemberRegistered]\n" },
    { path: "event-model/features/leave.slice.yaml", content: "slice: Leave\nscreen:\n  reads: [MemberForLeave]\nqueries:\n  - name: MemberForLeave\n    from_events: [MemberRegistered]\n" }
  ];
}

function loadBoth(input: InMemoryEventModelFile[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-feature-"));
  roots.push(root);
  for (const file of input) {
    const target = path.join(root, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content);
  }
  return [loadEventModelProject(root), loadEventModelProjectFromFiles(input, { root })];
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("feature timelines", () => {
  it("loads bundled stories and reusable timelines identically from disk and browser", () => {
    const projects = loadBoth(files());
    expect(projects[0]).toEqual(projects[1]);
    const project = projects[0];
    expect(project.modelIssues).toEqual([]);
    expect(project.stories).toHaveLength(3);
    expect(project.timelines).toHaveLength(2);
    expect(project.timelines![0].steps[1].after).toEqual(["registration"]);
    expect(project.timelines![1].steps[0].storyId).toBe(project.timelines![0].steps[0].storyId);
    expect(project.nodes.filter((node) => node.type === "story")).toHaveLength(3);
    expect(new Set(project.nodes.map((node) => node.id)).size).toBe(project.nodes.length);
    expect(project.nodes.filter((node) => node.type === "story").every((node) => node.sourcePath === featurePath)).toBe(true);
  });

  it("does not turn layout predecessors into semantic edges", () => {
    const base = loadEventModelProjectFromFiles(files(feature));
    const reordered = loadEventModelProjectFromFiles(files(feature.replace("after: [registration]", "after: [leave]")));
    expect(reordered.edges).toEqual(base.edges);
    expect(base.edges.filter((edge) => edge.kind === "event-query")).toHaveLength(2);
    const profile = base.nodes.find((node) => node.type === "slice" && node.label === "Profile")!;
    const leave = base.nodes.find((node) => node.type === "slice" && node.label === "Leave")!;
    expect(base.edges.some((edge) => edge.source === profile.id && edge.target === leave.id)).toBe(false);
  });

  it.each([
    ["unknown version", feature.replace("schema_version: 1", "schema_version: 2"), "schema_version"],
    ["unknown kind", feature.replace("kind: feature", "kind: future"), "kind"],
    ["unknown story", feature.replace("story: profile", "story: missing"), "unknown story"],
    ["unknown predecessor", feature.replace("after: [registration]", "after: [missing]"), "unknown predecessor"],
    ["self cycle", feature.replace("after: [registration]", "after: [profile]"), "layout cycle"],
    ["duplicate step", feature.replace("id: profile\n        story:", "id: registration\n        story:"), "repeats step"],
    ["repeated story", feature.replace("story: profile", "story: register"), "repeats story"],
    ["malformed after", feature.replace("after: [registration]", "after: registration"), "after must be"],
    ["root path", feature.replace("event-model/features/profile.slice.yaml", "./"), "project root"],
    ["traversal", feature.replace("event-model/features/profile.slice.yaml", "../profile.slice.yaml"), "parent traversal"]
  ])("reports %s in both loaders", (_name, content, message) => {
    const projects = loadBoth(files(content));
    expect(projects[0]).toEqual(projects[1]);
    expect(projects[0].modelIssues!.some((issue) => issue.message.includes(message))).toBe(true);
  });

  it.each(["/event-model/features/profile.slice.yaml", "../profile.slice.yaml"])("reports only the relative-path error for an invalid story slice %s", (path) => {
    const content = feature.replace("event-model/features/profile.slice.yaml", path);
    const projects = loadBoth(files(content));
    for (const project of projects) {
      const messages = project.modelIssues!.map((issue) => issue.message);
      expect(messages.filter((message) => message.includes("slice reference"))).toEqual([
        'Story "profile" slice references must be project-relative paths without parent traversal.'
      ]);
    }
  });

  it("diagnoses repeated slice paths inside one timeline", () => {
    const input = feature.replace("event-model/features/profile.slice.yaml", "event-model/features/register.slice.yaml");
    const project = loadEventModelProjectFromFiles(files(input));
    expect(project.modelIssues!.some((issue) => issue.message.includes("repeats slice"))).toBe(true);
    expect(project.timelines!.map((timeline) => timeline.name)).toEqual(["Short lifecycle"]);
  });

  it("keeps same-named stories in different feature files distinct", () => {
    const input = files();
    input.push({ path: "event-model/features/other.feature.yaml", content: `kind: feature
id: other
schema_version: 1
name: Other
stories:
  - id: register
    name: Registration
    slices: []
timelines:
  - id: main
    name: Other
    steps:
      - id: start
        story: register
` });
    const project = loadEventModelProjectFromFiles(input);
    const stories = project.nodes.filter((node) => node.type === "story" && node.label === "Registration");
    expect(stories).toHaveLength(2);
    expect(stories[0].id).not.toBe(stories[1].id);
    expect(stories[0].storyId).not.toBe(stories[1].storyId);
  });

  it("retains legacy stories and accepts explicit legacy headers", () => {
    const input = files();
    input.push({ path: "event-model/stories/legacy.yaml", content: "kind: story\nschema_version: 1\nname: Legacy\nslices: []\n" });
    const projects = loadBoth(input);
    expect(projects[0]).toEqual(projects[1]);
    expect(projects[0].stories.find((story) => story.name === "Legacy")?.id).toBeUndefined();
    expect(projects[0].modelIssues).toEqual([]);
  });

  it("reports unsupported metadata on legacy documents", () => {
    const input = files();
    input[3].content = "kind: slice\nschema_version: 9\n" + input[3].content;
    const projects = loadBoth(input);
    expect(projects[0]).toEqual(projects[1]);
    expect(projects[0].modelIssues!.some((issue) => issue.path === input[3].path && issue.message.includes("Unsupported"))).toBe(true);
  });

  it("keeps authored identities stable when the feature file moves", () => {
    const input = files();
    const before = loadEventModelProjectFromFiles(input);
    input.find((file) => file.path === featurePath)!.path = "event-model/features/moved.feature.yaml";
    const after = loadEventModelProjectFromFiles(input);
    expect(after.stories.map((story) => story.id)).toEqual(before.stories.map((story) => story.id));
    expect(after.timelines!.map((timeline) => timeline.id)).toEqual(before.timelines!.map((timeline) => timeline.id));
    expect(after.stories[0].path).toBe("event-model/features/moved.feature.yaml");
  });

  it("rejects duplicate feature identities instead of merging their stories", () => {
    const input = files();
    input.push({ path: "event-model/features/duplicate.feature.yaml", content: feature });
    const project = loadEventModelProjectFromFiles(input);
    expect(project.modelIssues!.some((issue) => issue.message.includes("Duplicate feature id"))).toBe(true);
    expect(project.stories).toHaveLength(3);
  });

  it("keeps stable story identifiers when a display name changes", () => {
    const before = loadEventModelProjectFromFiles(files());
    const after = loadEventModelProjectFromFiles(files(feature.replace("name: Registration", "name: Sign up")));
    expect(before.nodes.filter((node) => node.type === "story").map((node) => node.id))
      .toEqual(after.nodes.filter((node) => node.type === "story").map((node) => node.id));
  });

  it("loads repeated slice occurrences with stable scene identities and inline screen state", () => {
    const input = files(`kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [event-model/features/register.slice.yaml]
timelines:
  - id: cart
    name: Cart lifecycle
    steps:
      - id: add
        story: cart
        slice: event-model/features/register.slice.yaml
        screen_state: { id: empty, name: 追加前, values: { items: [] } }
      - id: remove
        story: cart
        slice: event-model/features/register.slice.yaml
        screen_state: { id: filled, name: 削除後, values: { items: [商品A] } }
        after: [add]
      - id: add-again
        story: cart
        slice: event-model/features/register.slice.yaml
        screen_state: { id: refilled, name: 再追加後, values: { items: [商品A, 商品B] } }
        after: [remove]
`);
    const projects = loadBoth(input);
    expect(projects[0]).toEqual(projects[1]);
    const timeline = projects[0].timelines![0];
    expect(projects[0].modelIssues).toEqual([]);
    expect(timeline.steps.map((step) => step.occurrenceId)).toEqual([
      JSON.stringify(["cart", "cart", "add"]),
      JSON.stringify(["cart", "cart", "remove"]),
      JSON.stringify(["cart", "cart", "add-again"])
    ]);
    expect(timeline.steps.map((step) => step.slice)).toEqual(Array(3).fill("event-model/features/register.slice.yaml"));
    expect(timeline.steps.map((step) => step.screenState?.name)).toEqual(["追加前", "削除後", "再追加後"]);
    expect(timeline.steps[2].screenState?.values).toEqual({ items: ["商品A", "商品B"] });
    expect(projects[0].slices).toHaveLength(3);
    expect(projects[0].nodes.filter((node) => node.type === "slice")).toHaveLength(3);
  });

  it.each([
    ["state without slice", "screen_state: { id: empty, name: Empty }", "screen_state requires slice"],
    ["state id", "slice: event-model/features/register.slice.yaml\n        screen_state: { name: Empty }", "screen_state requires a nonempty string id"],
    ["state name", "slice: event-model/features/register.slice.yaml\n        screen_state: { id: empty }", "screen_state requires a nonempty string name"],
    ["state values", "slice: event-model/features/register.slice.yaml\n        screen_state: { id: empty, name: Empty, values: [] }", "JSON-compatible mapping"],
    ["non-finite state value", "slice: event-model/features/register.slice.yaml\n        screen_state: { id: empty, name: Empty, values: { count: .nan } }", "JSON-compatible mapping"],
    ["slice outside story", "slice: event-model/features/profile.slice.yaml", "outside story"],
    ["absolute slice", "slice: /event-model/features/register.slice.yaml", "project-relative path"],
    ["traversal slice", "slice: ../register.slice.yaml", "project-relative path"]
  ])("reports %s in both loaders", (_name, replacement, message) => {
    const content = `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [event-model/features/register.slice.yaml]
timelines:
  - id: cart
    name: Cart lifecycle
    steps:
      - id: add
        story: cart
        ${replacement}
`;
    const projects = loadBoth(files(content));
    expect(projects[0]).toEqual(projects[1]);
    expect(projects[0].modelIssues!.some((issue) => issue.message.includes(message))).toBe(true);
    expect(projects[0].timelines).toEqual([]);
  });

  it("keeps occurrence identity stable across order and display-name changes", () => {
    const occurrenceFeature = (steps: string, name = "Cart") => `kind: feature
id: cart
schema_version: 1
name: ${name}
stories:
  - id: cart
    name: Cart
    slices: [event-model/features/register.slice.yaml]
timelines:
  - id: cart
    name: Cart lifecycle
    steps:
${steps}
`;
    const add = "      - id: add\n        story: cart\n        slice: event-model/features/register.slice.yaml\n        screen_state: { id: empty, name: 追加前, values: { items: [] } }";
    const remove = "      - id: remove\n        story: cart\n        slice: event-model/features/register.slice.yaml\n        screen_state: { id: filled, name: 削除後, values: { items: [商品A] } }\n        after: [add]";
    const before = loadEventModelProjectFromFiles(files(occurrenceFeature(`${add}\n${remove}`)));
    const after = loadEventModelProjectFromFiles(files(occurrenceFeature(`${remove}\n${add}`, "Shopping cart")));
    expect(after.timelines![0].steps.map((step) => step.occurrenceId)).toEqual([
      JSON.stringify(["cart", "cart", "remove"]),
      JSON.stringify(["cart", "cart", "add"])
    ]);
    expect(new Set(after.timelines![0].steps.map((step) => step.occurrenceId)))
      .toEqual(new Set(before.timelines![0].steps.map((step) => step.occurrenceId)));
    expect(after.timelines![0].steps.every((step) => step.slice === "event-model/features/register.slice.yaml")).toBe(true);
  });

  it("checks every step-id and occurrence-mode combination up to four steps", () => {
    const choices = ["story", "slice"] as const;
    const ids = ["a", "b"];
    for (let length = 1; length <= 4; length++) {
      const patterns = Array.from({ length: 4 ** length }, (_, value) => {
        let encoded = value;
        return Array.from({ length }, () => {
          const choice = encoded % 4;
          encoded = Math.floor(encoded / 4);
          return { id: ids[choice & 1], mode: choices[(choice >> 1) & 1] };
        });
      });
      for (const pattern of patterns) {
        const uniqueIds = new Set(pattern.map((step) => step.id)).size === pattern.length;
        const storyOnlyCount = pattern.filter((step) => step.mode === "story").length;
        const expectedValid = uniqueIds && storyOnlyCount <= 1 && !(storyOnlyCount > 0 && storyOnlyCount < length);
        const steps = pattern.map((step) => `      - id: ${step.id}\n        story: register${step.mode === "slice" ? "\n        slice: event-model/features/register.slice.yaml" : ""}`).join("\n");
        const content = `kind: feature
id: bounded
schema_version: 1
name: Bounded
stories:
  - id: register
    name: Register
    slices: [event-model/features/register.slice.yaml]
timelines:
  - id: main
    name: Main
    steps:\n${steps}\n`;
        const project = loadEventModelProjectFromFiles(files(content));
        expect(project.modelIssues!.length === 0, JSON.stringify(pattern)).toBe(expectedValid);
        if (expectedValid) {
          expect(project.timelines).toHaveLength(1);
          expect(new Set(project.timelines![0].steps.map((step) => step.occurrenceId)).size).toBe(length);
          expect(project.timelines![0].steps.every((step) => step.occurrenceId === JSON.stringify(["bounded", "main", step.id]))).toBe(true);
        } else {
          expect(project.timelines).toEqual([]);
        }
      }
    }
  });
});
