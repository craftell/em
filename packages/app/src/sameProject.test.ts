// Intent: the user's ask that `emviz serve`, `emviz diff` with `emviz sync`, and Import folder read one project the
// same way. The four rules below were approved on 2026-12-28; the examples are the six bugs found against them.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readInThreeWays, ROUTES, type Finding, type ProjectFiles, type Reading, type Route } from "./readers.fixture.js";
import { planOf, plainProject, projects, type ProjectInput, type ProjectPlan } from "./sameProject.fixture.js";

const slice = (name: string) => JSON.stringify({
  slice: name,
  screen: { type: "user", reads: [`${name}View`], executes: [`Do${name}`] },
  commands: [{ name: `Do${name}`, fields: "id: uuid", produces: [`${name}Done`] }],
  queries: [{ name: `${name}View`, fields: "id: uuid", from_events: [`${name}Done`] }],
  gwt: [{ name: "ok", when: [{ type: "command", name: `Do${name}` }], then: [{ type: "event", name: `${name}Done` }] }]
});
const events = (...names: string[]) => JSON.stringify({ events: Object.fromEntries(names.map((name) => [`${name}Done`, { fields: "id: uuid" }])) });
const story = (slices: string[]) => JSON.stringify({ name: "Order", slices });
const project = (files: ProjectFiles, paths: Record<string, string> = {}): ProjectFiles => ({
  ".event-modeling/config.yaml": JSON.stringify({ language: "en", paths }),
  "event-model/events.yaml": events("Place"),
  ...files
});
const everyWay = (readings: Record<Route, Reading>, pick: (reading: Reading) => unknown) =>
  Object.fromEntries(ROUTES.map((route) => [route, pick(readings[route])]));
const inAll = (value: unknown) => Object.fromEntries(ROUTES.map((route) => [route, value]));
const of = (check: string) => (reading: Reading) => reading.findings.filter((finding) => finding.check === check);

describe("one project reads the same in every way", () => {
  it("reports no stale graph.json entry right after emviz sync, also for Feature Stories and Examples", async () => {
    const feature = JSON.stringify({
      kind: "feature", schema_version: 1, id: "shop", name: "Shop", timelines: [],
      stories: [
        { id: "order", name: "Place an order", slices: ["src/features/place.slice.yaml"] },
        { id: "pay", name: "Pay for an order", slices: ["src/features/pay.slice.yaml"] }
      ]
    });
    const readings = await readInThreeWays(project({
      "event-model/events.yaml": events("Place", "Pay"),
      "src/features/shop.feature.yaml": feature,
      "src/features/place.slice.yaml": slice("Place"),
      "src/features/pay.slice.yaml": slice("Pay")
    }), { sync: true });
    expect(everyWay(readings, of("V1"))).toEqual(inAll([]));
  });

  it.each([
    ["features_dir with parentheses", { features_dir: "app/(shop)" }, "app/(shop)/place.slice.yaml"],
    ["features_dir inside build", { features_dir: "build/features" }, "build/features/place.slice.yaml"],
    ["a slice_extension that is not YAML or JSON", { slice_extension: ".slice" }, "src/features/place.slice"]
  ])("shows the Slice for %s", async (_name, paths, file) => {
    const readings = await readInThreeWays(project({ "event-model/stories/order.yaml": story([]), [file]: slice("Place") }, paths));
    expect(everyWay(readings, (reading) => reading.slices)).toEqual(inAll([file]));
  });

  it.each(["docs/(stories)", "build/stories", "dist/stories"])("finds the Stories in stories_dir %s", async (storiesDir) => {
    const readings = await readInThreeWays(project(
      { [`${storiesDir}/order.yaml`]: story(["lib/place.slice.yaml"]), "lib/place.slice.yaml": slice("Place") }, { stories_dir: storiesDir }));
    expect(everyWay(readings, (reading) => reading.slices)).toEqual(inAll(["lib/place.slice.yaml"]));
  });

  it("leaves out the copies in node_modules, dist and build when features_dir is the project folder", async () => {
    const readings = await readInThreeWays(project({
      "event-model/stories/order.yaml": story(["src/place.slice.yaml"]),
      "src/place.slice.yaml": slice("Place"),
      "node_modules/pkg/place.slice.yaml": slice("Place"),
      "dist/place.slice.yaml": slice("Place"),
      "build/place.slice.yaml": slice("Place")
    }, { features_dir: "." }));
    expect(everyWay(readings, (reading) => reading.slices)).toEqual(inAll(["src/place.slice.yaml"]));
  });

  it.each([
    ["a folder", "src/features/place"],
    ["a path below a file", "event-model/events.yaml/place.slice.yaml"]
  ])("opens a project whose Story lists %s and names it in S2", async (_name, entry) => {
    const readings = await readInThreeWays(project({
      "event-model/stories/order.yaml": story([entry]),
      "src/features/place/place.slice.yaml": slice("Place")
    }), { sync: true });
    expect(everyWay(readings, (reading) => of("S2")(reading).map(({ severity, message }) => ({ severity, message }))))
      .toEqual(inAll([{ severity: "error", message: `Story "Order" lists missing slice "${entry}".` }]));
  });

  it("names events_file without ./ in the findings about it", async () => {
    const readings = await readInThreeWays(project({
      "event-model/events.yaml": JSON.stringify({ kind: "story", events: { PlaceDone: { fields: "id: uuid" } } }),
      "event-model/stories/order.yaml": story(["src/features/place.slice.yaml"]),
      "src/features/place.slice.yaml": slice("Place")
    }, { events_file: "./event-model/events.yaml" }));
    expect(everyWay(readings, (reading) => of("F1")(reading).map((finding) => finding.path)))
      .toEqual(inAll(["event-model/events.yaml", "event-model/events.yaml"]));
  });
});

// The four rules over generated projects. A fixed seed makes each run the same.
const read = (plan: ProjectPlan) => readInThreeWays(plan.files, { sync: plan.input.graph !== "none", editedAfterSync: plan.changed });
const slicesOnly = plainProject.slices[0]!;
const check = (
  inputs: fc.Arbitrary<ProjectInput>, numRuns: number, examples: Partial<ProjectInput>[],
  rule: (plan: ProjectPlan, readings: Record<Route, Reading>) => void
) => fc.assert(fc.asyncProperty(inputs, async (input) => {
  const plan = planOf(input);
  rule(plan, await read(plan));
}), { seed: 1, numRuns, examples: examples.map((example): [ProjectInput] => [{ ...plainProject, ...example }]) });

// The author's Slices: those a Story lists, and those in features_dir that are not hidden and not a copy that a
// build or an install left in node_modules, dist or build of the project folder.
const authoredSlices = (plan: ProjectPlan) => plan.slices
  .filter((item) => item.listed || ((plan.featuresDir === "" || item.path.startsWith(`${plan.featuresDir}/`)) && !item.hidden && !item.generatedCopy))
  .map((item) => item.path).sort();
// The order of findings is not promised, and each way gives a graph.json finding its own internal id.
const comparable = ({ errors, warnings, findings }: Reading) => ({ errors, warnings, findings: findings.map((finding: Finding) => JSON.stringify(finding)).sort() });

// Each case writes a project to disk, so a loaded runner can pass the default 5 s.
describe("rules for every generated project", { timeout: 30_000 }, () => {
  it("every way shows the Slices in features_dir and those a Story lists", async () => {
    await check(projects(["none", "missing"]), 100, [
      { featuresDir: ".", copies: "node_modules/pkg" }, { featuresDir: ".", copies: "dist" }, { featuresDir: ".", copies: "build" },
      { featuresDir: "app/(shop)", slices: [{ ...slicesOnly, listed: false }] },
      { featuresDir: "build/features", slices: [{ ...slicesOnly, listed: false }] },
      { extension: ".slice" }, { storiesDir: "build/stories", slices: [{ ...slicesOnly, place: "outside" }] }
    ], (plan, readings) => expect(everyWay(readings, (reading) => reading.slices)).toEqual(inAll(authoredSlices(plan))));
  });

  // A comparison, not a prediction: it cannot see a mistake that all three ways share.
  it("Import folder and emviz diff report the findings and counts of npx emviz .", async () => {
    await check(projects(["none", "missing"]), 100, [
      { graph: "synced" }, { graph: "changed after sync" }, { eventsFile: "./event-model/events.yaml", eventsKind: "wrong" }
    ], (_plan, readings) => expect(everyWay(readings, comparable)).toEqual(inAll(comparable(readings["npx emviz ."]))));
  });

  it("no way reports a graph.json entry that does not resolve right after emviz sync", async () => {
    await check(projects(["none", "missing"], ["synced"]), 60, [
      { graph: "synced", slices: [{ ...slicesOnly, gwt: "valid" }] }, { graph: "synced", stories: "Feature file" }
    ], (_plan, readings) => expect(everyWay(readings, of("V1"))).toEqual(inAll([])));
  });

  it("every way names each Story entry that is a folder or a missing file in one S2 error", async () => {
    await check(projects(["missing", "folder"]), 60, [{ badEntry: "folder" }, { badEntry: "missing" }], (plan, readings) =>
      expect(everyWay(readings, (reading) => of("S2")(reading).map(({ severity, message }) => ({ severity, message }))))
        .toEqual(inAll(plan.badEntries.map((entry) => ({ severity: "error", message: `Story "${plan.story}" lists missing slice "${entry}".` })))));
  });
});
