import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { describe, expect, it } from "vitest";
import { toFlow } from "./layout";

// Intent: the requested zoomed-out view by business domain. Collapsed Stories in expanded lanes keep
// their users and their Events in Event Registry domain rows, with the handoffs between those Events.

const SEED = 20261227;
const CASES = 300;
const DOMAINS = ["ordering", "billing", "fulfillment", undefined];
const ACTORS = ["Customer", "Warehouse"];
const FEATURES = "event-model/features/shop";

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type EventSpec = { name: string; domain?: string };
type Slice = { story?: string; users?: string[]; reads: string[]; produces: EventSpec[]; scenarios?: string[] };

const path = (index: number) => `${FEATURES}/step${index}.slice.yaml`;

function yamlFiles(stories: string[], slices: Slice[], unproduced: EventSpec[] = []) {
  const events = [...slices.flatMap((slice) => slice.produces), ...unproduced];
  return [
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/actors.yaml", content: "actors:\n" + ACTORS.map((id) => `  - id: ${id}\n    name: ${id}\n`).join("") },
    { path: "event-model/events.yaml", content: "events:\n" + events.map((event) => `  ${event.name}:\n${event.domain ? `    domain: ${event.domain}\n` : ""}    fields: 'id: uuid'\n`).join("") },
    ...slices.map((slice, index) => ({
      path: path(index),
      content: `slice: Step ${index}\nscreen:\n  name: Screen ${index}\n  type: ${slice.users ? "user" : "system"}\n` +
        (slice.users ? `  actors: [${slice.users.join(", ")}]\n` : "") +
        (slice.reads.length ? `  reads: [View${index}]\n` : "") +
        `  executes: [Do${index}]\n` +
        (slice.reads.length ? `queries:\n  - name: View${index}\n    fields: 'id: uuid'\n    from_events: [${slice.reads.join(", ")}]\n` : "") +
        `commands:\n  - name: Do${index}\n    fields: 'id: uuid'\n    produces: [${slice.produces.map((event) => event.name).join(", ")}]\n` +
        (slice.scenarios ? "gwt:\n" + slice.scenarios.map((name) => `  - name: ${name}\n    when: [{ type: command, name: Do${index} }]\n`).join("") : "")
    })),
    {
      path: `${FEATURES}/shop.feature.yaml`,
      content: "kind: feature\nschema_version: 1\nid: shop\nname: Shop\nstories:\n" + stories.map((story) =>
        `  - id: ${story}\n    name: ${story}\n    slices: [${slices.flatMap((slice, index) => slice.story === story ? [path(index)] : []).join(", ")}]\n`).join("")
    }
  ];
}

function generate(random: () => number) {
  const below = (count: number) => Math.floor(random() * count);
  const stories = Array.from({ length: 1 + below(5) }, (_, index) => `s${index}`);
  const slices: Slice[] = [];
  const recorded: string[] = [];
  for (const story of [...stories, undefined]) {
    for (let step = below(3); step >= 0; step--) {
      const produces = Array.from({ length: random() < 0.2 ? 5 + below(4) : 1 + below(3) }, (_, index) => ({ name: `E${slices.length}x${index}`, domain: DOMAINS[below(DOMAINS.length)] }));
      const reads = recorded.filter(() => random() < 0.2);
      const users = random() < 0.25 ? undefined : ACTORS.filter(() => random() < 0.6);
      slices.push({ story, users, reads, produces });
      recorded.push(...produces.map((event) => event.name));
    }
  }
  return { stories, slices, collapsed: random() < 0.6 ? stories : stories.filter(() => random() < 0.5), selected: random() < 0.5 ? recorded[below(recorded.length)] : undefined };
}

type Flow = ReturnType<typeof toFlow>;
type Box = { x: number; y: number; width: number; height: number };
const box = (node: Flow["nodes"][number]): Box => ({ ...node.position, width: Number(node.style?.width), height: Number(node.style?.height) });
const within = (a: Box, b: Box) => a.x >= b.x && a.x + a.width <= b.x + b.width && a.y >= b.y && a.y + a.height <= b.y + b.height;
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

describe("Story overview in expanded lanes", () => {
  // Parsing and laying out every generated model takes several seconds on a shared CI runner, past the 5 s default.
  it("shows every Event of a collapsed Story once in its domain row, without overlap, and links exactly the handoffs", () => {
    const random = seeded(SEED);
    const reached = { named: 0, counted: 0, lines: 0, mixed: 0, unassigned: 0, outside: 0, reads: 0 };
    for (let run = 0; run < CASES; run++) {
      const { stories, slices, collapsed, selected } = generate(random);
      const project = loadEventModelProjectFromFiles(yamlFiles(stories, slices));
      const byName = new Map(project.nodes.filter((node) => node.type === "event").map((node) => [node.label, node]));
      const storyId = new Map(project.stories.map((story) => [story.name, story.id!]));
      const flow = toFlow(project, selected ? byName.get(selected)!.id : undefined, { laneView: "expanded", collapsedStoryIds: new Set(collapsed.map((story) => storyId.get(story)!)) });
      const nodeOf = new Map(flow.nodes.map((node) => [node.id, node]));
      const shown = flow.nodes.filter((node) => !node.hidden && node.data.chip);
      const at = `case ${run}`;
      if (collapsed.length > 0 && collapsed.length < stories.length) reached.mixed++;

      const owner = new Map<string, string>();
      if (collapsed.length === stories.length) {
        for (const { name } of slices.filter((slice) => !slice.story).flatMap((slice) => slice.produces)) owner.set(byName.get(name)!.id, byName.get(name)!.id);
      }
      const cells = new Map<string, { story: string; domain?: string; names: string[] }>();
      for (const slice of slices) {
        if (!slice.story || !collapsed.includes(slice.story)) continue;
        for (const { name, domain } of slice.produces) {
          const key = `${slice.story} ${domain ?? ""}`;
          const cell = cells.get(key) ?? { story: slice.story, domain, names: [] };
          cell.names.push(name);
          cells.set(key, cell);
        }
      }
      for (const { story, domain, names } of cells.values()) {
        const ids = names.map((name) => byName.get(name)!.id);
        const chips = ids.flatMap((id) => shown.filter((node) => node.id === id));
        const named = chips.filter((node) => node.data.chip!.kind === "event");
        const counts = chips.flatMap((node) => node.data.chip!.kind === "more" ? [{ id: node.id, count: node.data.chip!.count }] : []);
        expect(counts.length, at).toBeLessThanOrEqual(1);
        expect(named.length + (counts[0]?.count ?? 0), at).toBe(names.length);
        expect(chips.length, at).toBeLessThanOrEqual(4);
        for (const id of ids) owner.set(id, named.some((node) => node.id === id) ? id : counts[0].id);
        if (selected && names.includes(selected)) expect(named.map((node) => node.data.projectNode.label), at).toContain(selected);

        const column = box(flow.nodes.find((node) => node.data.projectNode.type === "story" && node.data.storyId === storyId.get(story))!);
        const band = flow.bands.find((item) => item.label === (domain ?? "Unassigned domain") && item.x <= column.x + column.width / 2 && column.x + column.width / 2 <= item.x + item.width)!;
        for (const chip of chips.map(box)) {
          expect(chip.y >= band.y && chip.y + chip.height <= band.y + band.height, `${at}: ${domain} row`).toBe(true);
          expect(chip.x >= column.x && chip.x + chip.width <= column.x + column.width, `${at}: ${story} column`).toBe(true);
        }
        reached.named += named.length;
        reached.counted += counts[0]?.count ?? 0;
        if (!domain) reached.unassigned += names.length;
      }

      for (const story of collapsed) {
        const expected = new Set(slices.filter((slice) => slice.story === story && slice.users).map((slice) => [...slice.users!].sort().join("+")));
        const actual = shown.flatMap((node) => node.data.storyId === storyId.get(story) && node.data.chip!.kind === "actors"
          ? [node.data.chip!.actors.map((actor) => actor.id).sort().join("+")] : []);
        expect(actual.sort(), at).toEqual([...expected].sort());
      }

      for (const [index, a] of shown.entries()) {
        for (const b of shown.slice(index + 1)) expect(apart(box(a), box(b)), `${at}: ${a.id} over ${b.id}`).toBe(true);
      }

      const handoffs = new Set(slices.flatMap((slice) => slice.reads.flatMap((from) => slice.produces.flatMap(({ name }) => {
        const [source, target] = [owner.get(byName.get(from)!.id), owner.get(byName.get(name)!.id)];
        return source && target && source !== target ? [`${source} > ${target}`] : [];
      }))));
      const lines = flow.edges.filter((edge) => edge.data?.kind === "event-flow" && !edge.hidden);
      expect(lines.map((edge) => `${edge.source} > ${edge.target}`).sort(), at).toEqual([...handoffs].sort());
      for (const edge of lines) expect([nodeOf.get(edge.source)?.hidden, nodeOf.get(edge.target)?.hidden], at).toEqual([false, false]);
      reached.lines += lines.length;
      if (collapsed.length === stories.length) {
        const { edges } = toFlow(project, selected ? byName.get(selected)!.id : undefined, { laneView: "expanded", edgeVisibility: "all", collapsedStoryIds: new Set(storyId.values()) });
        const expected = slices.flatMap((slice, index) => slice.story ? [] : slice.reads.map((from) => `${owner.get(byName.get(from)!.id)} > View${index}`));
        const queries = new Map(project.nodes.filter((node) => node.type === "query").map((node) => [node.id, node.label]));
        const outsideReads = edges.filter((edge) => edge.data?.kind === "event-query" && slices.some((slice, index) => !slice.story && queries.get(edge.target) === `View${index}`));
        expect(outsideReads.map((edge) => `${edge.source} > ${queries.get(edge.target)}`).sort(), `${at}: reads of open Slices`).toEqual(expected.sort());
        reached.reads += expected.length;
      }
      const outside = new Set(slices.filter((slice) => !slice.story).flatMap((slice) => slice.produces.map(({ name }) => byName.get(name)!.id)));
      reached.outside += lines.filter((edge) => outside.has(edge.source) !== outside.has(edge.target)).length;
    }
    // Guards the generator: a rule that no case reaches is not checked.
    for (const [name, count] of Object.entries(reached)) expect(count, name).toBeGreaterThan(50);
  }, 60_000);
});

// Intent: a reported bug. From the fifth Event in a domain row, Events of Slices outside every Story were only counted, in a chip that nothing opens.

/** The height of a card whose name fits on one or two lines. */
const CARD_HEIGHT = 92;

function sequences<T>(values: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : sequences(values, length - 1).flatMap((head) => values.map((value) => [...head, value]));
}

it("shows every Event outside a Story on its own card in its domain row, inside the Slice that records it", () => {
  const recorded = [1, 2, 5].flatMap((count) => ["ordering", undefined].map((domain) => ({ count, domain })));
  for (const outside of [0, 1, 2, 3].flatMap((length) => sequences(recorded, length))) {
    for (const unproducedCount of [0, 1, 5]) {
      const slices: Slice[] = [
        { story: "s0", reads: [], produces: [{ name: "Listed", domain: "ordering" }] },
        ...outside.map(({ count, domain }, index) => ({ reads: [], produces: Array.from({ length: count }, (_, position) => ({ name: `E${index}x${position}`, domain })) }))
      ];
      const unproduced = Array.from({ length: unproducedCount }, (_, index) => ({ name: `U${index}`, domain: "ordering" }));
      const project = loadEventModelProjectFromFiles(yamlFiles(["s0"], slices, unproduced));
      const flow = toFlow(project, undefined, { laneView: "expanded", collapsedStoryIds: new Set([project.stories[0].id!]) });
      const at = JSON.stringify({ outside, unproducedCount });
      const visible = flow.nodes.filter((node) => !node.hidden);
      const cards = visible.filter((node) => node.type === "eventModelNode");
      const events = cards.filter((node) => node.data.projectNode.type === "event" && !node.data.chip);
      const cardBox = (node: Flow["nodes"][number]): Box => ({ ...box(node), height: Number(node.style?.height ?? CARD_HEIGHT) });
      const story = box(visible.find((node) => node.data.projectNode.type === "story")!);

      expect(events.map((node) => node.data.projectNode.label).sort(), at)
        .toEqual([...slices.slice(1).flatMap((slice) => slice.produces), ...unproduced].map((event) => event.name).sort());
      for (const node of events) {
        const { label } = node.data.projectNode;
        const card = cardBox(node);
        const index = slices.findIndex((slice) => slice.produces.some((event) => event.name === label));
        const domain = [...slices.flatMap((slice) => slice.produces), ...unproduced].find((event) => event.name === label)!.domain;
        expect(flow.bands.find((band) => within(card, band))?.label, `${at}: row of ${label}`).toBe(domain ?? "Unassigned domain");
        const slice = visible.find((item) => item.data.projectNode.type === "slice" && item.data.projectNode.sourcePath === path(index));
        expect(slice ? within(card, box(slice)) : index === -1 && card.x + card.width <= story.x, `${at}: place of ${label}`).toBe(true);
      }
      for (const [index, a] of cards.entries()) {
        for (const b of cards.slice(index + 1)) expect(apart(cardBox(a), cardBox(b)), `${at}: ${a.id} over ${b.id}`).toBe(true);
      }
    }
  }
}, 60_000);

// Intent: a reported gap. A diff counted an added, removed or changed Event in "+N more events" without a mark, so its collapsed Story read as unchanged.
it("accounts for every changed Event of a collapsed Story by a marked name or by the counts on +N more events", () => {
  const STATUSES = ["unchanged", "added", "removed", "changed"] as const;
  for (const size of [0, 1, 2, 3, 4, 5, 6]) {
    const names = Array.from({ length: size }, (_, index) => `E${index}`);
    const project = loadEventModelProjectFromFiles(yamlFiles(["s0"], [{ story: "s0", reads: [], produces: names.map((name) => ({ name })) }]));
    const idOf = new Map(project.nodes.filter((node) => node.type === "event").map((node) => [node.label, node.id]));
    const collapsedStoryIds = new Set([project.stories[0].id!]);
    for (const statuses of sequences(STATUSES, size)) {
      const diffNodeStatus = Object.fromEntries(names.map((name, index) => [idOf.get(name)!, statuses[index]]));
      for (const diffFilter of ["all", "added", "removed", "changed"] as const) {
        for (const selected of [undefined, ...names]) {
          const { nodes } = toFlow(project, selected && idOf.get(selected), { laneView: "expanded", collapsedStoryIds, diffNodeStatus, diffFilter });
          const marked = { added: 0, removed: 0, changed: 0 };
          let wrongMarks = 0;
          for (const { hidden, data: { chip, diffStatus } } of nodes) {
            if (hidden || !chip) continue;
            if (chip.kind === "event" && diffStatus && diffStatus !== "unchanged") marked[diffStatus]++;
            if (chip.kind !== "more") continue;
            for (const { status, count } of chip.changes) marked[status] += count;
            if ((diffStatus === "unchanged") !== (chip.changes.length === 0)) wrongMarks++;
          }
          const inView = (status: "added" | "removed" | "changed") => diffFilter === "all" || diffFilter === status ? statuses.filter((item) => item === status).length : 0;
          expect({ ...marked, wrongMarks }, JSON.stringify({ statuses, diffFilter, selected })).toEqual({ added: inView("added"), removed: inView("removed"), changed: inView("changed"), wrongMarks: 0 });
        }
      }
    }
  }
}, 60_000);

// Intent: a reported gap. A change to a screen, Command, Query or scenario had no mark on a collapsed Story, and no change had one in Compact, so the Story read as unchanged.
it("numbers on the header of a collapsed Story what a diff changed inside it, in both layouts", () => {
  const STATUSES = ["unchanged", "added", "removed", "changed"] as const;
  const project = loadEventModelProjectFromFiles(yamlFiles(["s0", "s1"], [
    { story: "s0", users: ["Customer"], reads: ["Paid"], produces: [{ name: "Ordered" }], scenarios: ["Accepted", "Refused"] },
    { story: "s1", users: ["Customer"], reads: ["Ordered"], produces: [{ name: "Paid" }], scenarios: ["Declined"] }
  ]));
  const idOf = (label: string) => project.nodes.find((node) => node.label === label)!.id;
  const inside = ["Step 0", "Screen 0", "View0", "Do0", "Ordered", "Accepted", "Refused"].map(idOf);
  const openStory = Object.fromEntries(["Step 1", "Screen 1", "View1", "Do1", "Paid", "Declined"].map((label) => [idOf(label), "added" as const]));
  const collapsedStoryIds = new Set([project.stories.find((story) => story.name === "s0")!.id!]);
  for (const statuses of sequences(STATUSES, inside.length)) {
    const diffNodeStatus = { ...openStory, ...Object.fromEntries(inside.map((id, index) => [id, statuses[index]])) };
    for (const laneView of ["compact", "expanded"] as const) {
      for (const diffFilter of ["all", "added", "removed", "changed"] as const) {
        const { nodes } = toFlow(project, undefined, { laneView, collapsedStoryIds, diffNodeStatus, diffFilter });
        const numbers = nodes.filter((node) => !node.hidden && node.data.insideChanges?.length)
          .map((node) => [node.data.projectNode.label, ...node.data.insideChanges!.map(({ status, count }) => `${count} ${status}`)].join(" "));
        const expected = (["added", "removed", "changed"] as const).filter((status) => diffFilter === "all" || diffFilter === status)
          .flatMap((status) => statuses.includes(status) ? [`${statuses.filter((item) => item === status).length} ${status}`] : []);
        expect(numbers, JSON.stringify({ statuses, laneView, diffFilter })).toEqual(expected.length ? [["s0", ...expected].join(" ")] : []);
      }
    }
  }
}, 60_000);

// Intent: a reported gap. A Slice with only another status left its collapsed Story without a mark, so the Story read as unchanged.
it("numbers on the header of a collapsed Story the Slices a diff gave another status, in both layouts", () => {
  const EDITS = ["none", "status", "name", "both", "added", "removed"] as const;
  const STORY_OF = ["s0", "s0", "s1"];
  const load = (edits: readonly (typeof EDITS)[number][], version: "old" | "new") => {
    const missing = version === "old" ? "added" : "removed";
    const files = yamlFiles(["s0", "s1"], [...STORY_OF, "s0", "s1"].map((story, index) => ({ story, reads: [], produces: [{ name: `Done${index}` }] })));
    const gone = edits.flatMap((edit, index) => edit === missing ? [path(index)] : []);
    return loadEventModelProjectFromFiles(files.filter((file) => !gone.includes(file.path)).map((file) => {
      if (file.path.endsWith("shop.feature.yaml")) return { ...file, content: gone.reduce((text, name) => text.replace(`${name}, `, ""), file.content) };
      const edit = version === "new" ? edits.find((_, index) => path(index) === file.path) : undefined;
      // The first Slice has no status in the old version, and each other one has.
      const status = edit === "status" || edit === "both" ? "status: done\n" : file.path.endsWith(".slice.yaml") && file.path !== path(0) ? "status: todo\n" : "";
      return { ...file, content: status + (edit === "name" || edit === "both" ? file.content.replace("slice: Step", "slice: Renamed") : file.content) };
    }));
  };
  for (const edits of sequences(EDITS, STORY_OF.length)) {
    const { project, diff } = diffEventModelProjects(load(edits, "old"), load(edits, "new"));
    for (const collapsed of [["s0", "s1"], ["s0"], []]) {
      const collapsedStoryIds = new Set(project.stories.filter((story) => collapsed.includes(story.name)).map((story) => story.id!));
      for (const laneView of ["compact", "expanded"] as const) {
        for (const diffFilter of ["all", "added", "removed", "changed"] as const) {
          const { nodes } = toFlow(project, undefined, { laneView, collapsedStoryIds, diffNodeStatus: diff.nodeStatus, previousNodes: diff.previousNodes, statusChanges: diff.statusChanges, diffFilter });
          const numbers = nodes.filter((node) => !node.hidden && node.data.insideStatusChanges).map((node) => `${node.data.projectNode.label} ${node.data.insideStatusChanges}`);
          const shown = diffFilter === "all" ? ["status", "both"] : diffFilter === "changed" ? ["both"] : [];
          const expected = collapsed.flatMap((story) => {
            const count = edits.filter((edit, index) => STORY_OF[index] === story && shown.includes(edit)).length;
            return count ? [`${story} ${count}`] : [];
          });
          expect(numbers, JSON.stringify({ edits, collapsed, laneView, diffFilter })).toEqual(expected);
        }
      }
    }
  }
}, 60_000);
