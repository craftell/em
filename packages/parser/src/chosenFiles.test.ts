// Intent: files chosen one by one in the viewer open as the model they came from, although a browser passes only
// their names. When the names and contents leave a doubt, the import stops and names the file.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles, type InMemoryEventModelFile } from "./browser.js";
import type { EventModelProject } from "./types.js";

const repo = new URL("../../..", import.meta.url).pathname;
const name = (file: string) => file.split("/").at(-1)!;
const byName = (files: InMemoryEventModelFile[]) => files.map(({ path, content }) => ({ path: name(path), content }));

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateProject(random: () => number) {
  const chance = (share: number) => random() < share;
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
  const some = <T,>(values: readonly T[]) => values.filter(() => chance(0.6));
  const dirs = pick([
    { features: "event-model/features", stories: "event-model/stories", events: "event-model/events.yaml", actors: "event-model/actors.yaml" },
    { features: "src/features", stories: "catalog/journeys", events: "catalog/registry.yaml", actors: "catalog/people.yaml" }
  ]);
  const extension = pick([".slice.yaml", ".slice.yml"]);
  const header = (kind: string) => chance(0.3) ? `kind: ${kind}\nschema_version: 1\n` : "";
  const files: InMemoryEventModelFile[] = [{
    path: ".event-modeling/config.yaml",
    content: `language: ja\npaths:\n  features_dir: ${dirs.features}\n  stories_dir: ${dirs.stories}\n  events_file: ${dirs.events}\n  actors_file: ${dirs.actors}\n  slice_extension: ${extension}\n`
  }];
  const events = ["OrderPlaced", "PaymentTaken", "注文が届いた"];
  const entry = (event: string) => `${event}:\n    fields: "id: uuid"\n`;
  files.push({
    path: dirs.events,
    content: chance(0.3) ? events.map((event) => entry(event)).join("") : `${header("events")}events:\n${(chance(0.2) ? [] : events).map((event) => `  ${entry(event)}`).join("")}`
  });
  if (chance(0.5)) files.push({ path: dirs.actors, content: `${header("actors")}actors:\n  Buyer:\n    name: Shopper\n` });

  // Few names, so that two Stories often own a Slice of the same name.
  const slices = [...new Set(Array.from({ length: 1 + Math.floor(random() * 5) }, () =>
    `${dirs.features}/${pick(["order", "payment", "delivery"])}/${pick(["view", "confirm", "cancel", "list", "send", "refund"])}${extension}`))];
  slices.forEach((slice, index) => files.push({
    path: slice,
    content: `${header("slice")}slice: Slice ${index}\nscreen:\n  type: user\n  actors: [Buyer]\n  reads: [Query${index}]\n  executes: [Command${index}]\n` +
      `commands:\n  - name: Command${index}\n    produces: [${pick(events)}]\nqueries:\n  - name: Query${index}\n    from_events: [${pick(events)}]\n` +
      (chance(0.2) ? "events: []\n" : "")
  }));
  const missing = `${dirs.features}/order/missing${extension}`;
  const references = () => some(chance(0.2) ? [...slices, missing] : slices);
  const list = (paths: string[], indent: string) => paths.length ? `\n${paths.map((item) => `${indent}- ${item}\n`).join("")}` : " []\n";
  for (const story of some(["order", "payment"])) {
    files.push({ path: `${dirs.stories}/${story}.yaml`, content: `${header("story")}name: Story ${story}\ndescription: ${story}\nslices:${list(references(), "  ")}` });
  }
  for (const feature of some(["shop", "warehouse"])) {
    files.push({
      path: `${dirs.features}/${feature}/${feature}.feature.yaml`,
      content: `kind: feature\nschema_version: 1\nid: ${feature}\nname: ${feature}\nstories:\n  - id: main\n    name: Main ${feature}\n    slices:${list(references(), "      ")}` +
        "timelines:\n  - id: overview\n    name: Overview\n    steps:\n      - id: first\n        story: main\n"
    });
  }
  const chosen = chance(0.5) ? files : files.filter(() => chance(0.8));
  const order = new Map(chosen.map((file) => [file, random()]));
  return { files: [...chosen].sort((a, b) => order.get(a)! - order.get(b)!), slices, events: dirs.events };
}

/** What a person sees, without the folders that a file name cannot carry. */
function shown(project: EventModelProject) {
  const declared = new Set(project.stories.flatMap((story) => story.slices));
  const label = new Map(project.nodes.map((node) => [node.id, `${node.type} ${node.label} ${node.sliceTitle ?? ""}`]));
  const place = (file: string) => declared.has(file) ? file : name(file);
  return {
    language: project.config.language,
    events: project.events.map((event) => ({ ...event, sourcePath: name(event.sourcePath) })),
    actors: project.actors,
    stories: project.stories.map((story) => ({ ...story, path: name(story.path) })),
    timelines: project.timelines?.map((timeline) => ({ ...timeline, path: name(timeline.path) })),
    slices: project.slices.map((slice) => ({ ...slice, path: place(slice.path) })).sort((a, b) => a.title < b.title ? -1 : 1),
    nodes: [...label.values()].sort(),
    edges: project.edges.map((edge) => `${edge.kind}: ${label.get(edge.source)} -> ${label.get(edge.target)}`).sort(),
    issues: [...project.modelIssues ?? [], ...project.actorIssues ?? []].map((issue) => `${name(issue.path)}: ${issue.message}`).sort()
  };
}

describe("files chosen one by one", () => {
  // The 500 projects take about a second of CPU time. On a core shared with other work, that exceeds Vitest's 5 second limit.
  it("open the same model as a folder holding those files, or stop", { timeout: 30_000 }, () => {
    const random = seeded(20261227);
    const runs = 500;
    const seen = { same: 0, stopped: 0 };
    for (let run = 0; run < runs; run += 1) {
      const { files, slices, events } = generateProject(random);
      const chosenSlices = files.filter(({ path }) => slices.includes(path)).map(({ path }) => path);
      const declared = [...new Set(files.filter(({ path }) => !slices.includes(path)).flatMap(({ content }) =>
        [...content.matchAll(/^ +- (\S+\.ya?ml)$/gm)].map((match) => match[1]!)))];
      const namesakes = (slice: string) => new Set([...chosenSlices, ...declared].filter((other) => name(other) === name(slice)));
      // A lone file whose name fits a Slice of another folder cannot be told from that Slice.
      if (chosenSlices.some((slice) => !declared.includes(slice) && declared.some((other) => name(other) === name(slice)))) continue;

      const load = () => loadEventModelProjectFromChosenFiles(byName(files));
      if (!files.some(({ path }) => path === events) || !chosenSlices.length || chosenSlices.some((slice) => namesakes(slice).size > 1)) {
        expect(load, `run ${run}`).toThrow("use Import folder");
        seen.stopped += 1;
      } else if (files.some(({ path }) => path === ".event-modeling/config.yaml")) {
        expect(shown(load()), `run ${run}`).toEqual(shown(loadEventModelProjectFromFiles(files)));
        seen.same += 1;
      }
    }
    expect(Math.min(seen.same, seen.stopped)).toBeGreaterThan(runs / 10);
  });

  it("open the repository's own model with every Slice at the path its Story declares", () => {
    const files = [".event-modeling", "event-model"].flatMap((dir) =>
      fs.readdirSync(path.join(repo, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(repo, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")))
      .map((file) => ({ path: file, content: fs.readFileSync(path.join(repo, file), "utf8") }));

    const project = loadEventModelProjectFromChosenFiles(byName(files));

    expect(project.slices.map((slice) => slice.path)).toEqual(files.map((file) => file.path).filter((file) => file.endsWith(".slice.yaml")).sort());
    expect(project.stories.map((story) => story.name)).toEqual(["Customer Onboarding", "Layout Stress Test", "Subscription Checkout"]);
  });

  const events = { path: "events.yaml", content: "events:\n  OrderPlaced:\n    fields: 'id: uuid'\n" };
  const slice = { path: "view.slice.yaml", content: "slice: View\nscreen:\n  type: user\n" };
  const story = (content: string) => ({ path: "shop.yaml", content: `name: Shop\nslices:\n${content}` });

  it.each([
    ["Compose file", "compose.yaml", "services:\n  web:\n    image: nginx\n"],
    ["OpenAPI file", "openapi.yaml", "openapi: 3.1.0\ninfo:\n  title: Shop\npaths:\n  /orders: {}\n"],
    ["workflow", "ci.yml", "name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n"],
    ["package file", "package.json", '{ "name": "shop", "version": "1.0.0" }'],
    ["list", "list.yaml", "- one\n- two\n"],
    ["empty file", "empty.yaml", ""],
    ["YAML mistake", "broken.slice.yaml", "slice: Broken\ncommands:\n  - name: Order\n    produces: [OrderPlaced\n"],
    ["second Event Registry", "old-events.yaml", events.content],
    ["second file with the same name", "view.slice.yaml", slice.content],
    ["Story whose Slices share a name", "view.slice.yaml", undefined]
  ])("stop and name the file: %s", (_case, file, content) => {
    const added = content === undefined ? story("  - a/view.slice.yaml\n  - b/view.slice.yaml\n") : { path: file, content };
    expect(() => loadEventModelProjectFromChosenFiles([events, slice, added])).toThrow(file);
  });
});
