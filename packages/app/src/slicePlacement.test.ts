import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { expect, it } from "vitest";
import { stableStoryId } from "./canvasState";
import type { LaneView } from "./lanes";
import { headerKey, toFlow } from "./layout";

// Intent: a reported bug. Slices that no Story lists were drawn on top of each other, so only one could be read.

const VIEWS: LaneView[] = ["off", "compact", "expanded"];
/** Pixels above a Slice's first card, where its title is drawn, unless a test gives the Slice a taller header. */
const TITLE_HEIGHT = 42;

type Kind = "plain" | "examples" | "wide";
type SliceSpec = { story?: "Buy" | "Return"; kind: Kind };

const path = (index: number) => `src/features/shop/step${index}.slice.yaml`;

const commandNames = (index: number, kind: Kind) => Array.from({ length: kind === "wide" ? 4 : 1 }, (_, position) => `Do${index}x${position}`);

function sliceYaml(index: number, kind: Kind) {
  const commands = commandNames(index, kind);
  return `slice: Step ${index}\nscreen:\n  name: Screen ${index}\n  type: user\n  executes: [${commands.join(", ")}]\ncommands:\n` +
    commands.map((name) => `  - name: ${name}\n    fields: 'id: uuid'\n    produces: [${name}Done]\n`).join("") +
    (kind === "examples" ? `gwt:\n  - name: Case\n    given: []\n    when:\n      - type: command\n        name: ${commands[0]}\n    then: []\n` : "");
}

function load(slices: readonly (SliceSpec | undefined)[], stories: readonly string[] = ["Buy", "Return"], unproduced: readonly string[] = []) {
  const present = slices.flatMap((slice, index) => slice ? [{ ...slice, index }] : []);
  const events = [...present.flatMap(({ index, kind }) => commandNames(index, kind).map((name) => `${name}Done`)), ...unproduced];
  return loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "language: en\n" },
    { path: "event-model/events.yaml", content: JSON.stringify({ events: Object.fromEntries(events.map((name) => [name, { fields: "id: uuid" }])) }) },
    ...present.map(({ index, kind }) => ({ path: path(index), content: sliceYaml(index, kind) })),
    ...stories.map((story) => ({
      path: `event-model/stories/${story}.yaml`,
      content: `name: ${story}\nslices: [${present.filter((slice) => slice.story === story).map(({ index }) => path(index)).join(", ")}]\n`
    }))
  ]);
}

function sequences<T>(values: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : sequences(values, length - 1).flatMap((head) => values.map((value) => [...head, value]));
}

type Flow = ReturnType<typeof toFlow>;
type Box = { id: string; x: number; y: number; width: number; height: number };

function drawn(flow: Flow, screenHeights: ReadonlyMap<string, number>) {
  const nodes = flow.nodes.filter((node) => !node.hidden);
  const box = (node: Flow["nodes"][number]): Box => ({
    id: node.id, ...node.position, width: Number(node.style?.width), height: Number(node.style?.height ?? screenHeights.get(node.id) ?? 92)
  });
  const ofType = (type: string) => nodes.filter((node) => node.data.projectNode.type === type);
  return {
    stories: ofType("story").map((node) => ({ ...box(node), storyId: node.data.storyId })),
    slices: ofType("slice").map((node) => ({ ...box(node), storyId: node.data.storyId, path: node.data.projectNode.sourcePath })),
    cards: nodes.filter((node) => node.type === "eventModelNode").map((node) => ({ ...box(node), path: node.data.projectNode.sourcePath, chip: node.data.chip }))
  };
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (a: Box, b: Box) => a.x >= b.x && a.x + a.width <= b.x + b.width && a.y >= b.y && a.y + a.height <= b.y + b.height;

function problems({ stories, slices, cards }: ReturnType<typeof drawn>, headers: ReadonlyMap<string, number> = new Map()): string[] {
  const pairs = (boxes: readonly Box[]) => boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => overlap(a, b)).map((b) => `${a.id} over ${b.id}`));
  return [
    ...pairs(slices), ...pairs(cards),
    ...slices.flatMap((slice) => stories.filter((story) => story.storyId !== slice.storyId && overlap(story, slice)).map((story) => `${slice.id} over ${story.id}`)),
    ...slices.flatMap((slice) => cards.filter((card) => overlap(card, { ...slice, height: headers.get(slice.id) ?? TITLE_HEIGHT })).map((card) => `${card.id} over the title of ${slice.id}`)),
    ...slices.flatMap((slice) => cards.filter((card) => card.path === slice.path && !card.chip && !inside(card, slice)).map((card) => `${card.id} outside ${slice.id}`))
  ];
}

const specs: SliceSpec[] = [undefined, "Buy" as const, "Return" as const].flatMap((story) => (["plain", "examples", "wide"] as const).map((kind) => ({ story, kind })));

it("keeps every Slice, card and title apart for up to three Slices, listed by a Story or not", () => {
  let outside = 0;
  for (const slices of [1, 2, 3].flatMap((length) => sequences(specs, length))) {
    const project = load(slices);
    const screens = new Map(project.nodes.filter((node) => node.type === "screen").map((node, index) => [node.id, index % 2 ? 92 : 152]));
    const [buy, back] = project.stories.map(stableStoryId);
    for (const laneView of VIEWS) {
      for (const collapsed of [[], [buy], [buy, back]]) {
        const shown = drawn(toFlow(project, undefined, { laneView, screenHeights: screens, collapsedStoryIds: new Set(collapsed) }), screens);
        const at = JSON.stringify({ slices, laneView, collapsed });
        const open = slices.flatMap(({ story }, index) => story && collapsed.includes(project.stories.find((item) => item.name === story)!.path) ? [] : [path(index)]);
        expect(shown.slices.map((slice) => slice.path).sort(), at).toEqual(open);
        expect(problems(shown), at).toEqual([]);
        if (shown.slices.filter((slice) => !slice.storyId).length > 1) outside++;
      }
    }
  }
  // Guards the cases: the bug needs two Slices outside a Story on one canvas.
  expect(outside).toBeGreaterThan(1000);
}, 60_000);

// Intent: a reported bug. A card covered the scene state under a Slice title, because rows assumed a title on one line.
it("starts every card below its Slice's header, however tall the headers of up to three Slices are", () => {
  // Chromium drew these for a title on one line, with a short scene state, and with a state that wraps to three lines.
  const headerSpecs = [undefined, "Buy" as const, "Return" as const].flatMap((story) => [41, 78, 112].map((header) => ({ story, header })));
  for (const slices of [1, 2, 3].flatMap((length) => sequences(headerSpecs, length))) {
    const project = load(slices.map(({ story }) => ({ story, kind: "examples" })));
    const headers = new Map(project.nodes.filter((node) => node.type === "slice").map((node) => [node.id, slices[project.slices.findIndex((slice) => slice.path === node.sourcePath)].header]));
    const [buy, back] = project.stories.map(stableStoryId);
    for (const laneView of VIEWS) {
      for (const collapsed of [[], [buy], [buy, back]]) {
        const shown = drawn(toFlow(project, undefined, { laneView, headerHeights: headers, collapsedStoryIds: new Set(collapsed) }), new Map());
        expect(problems(shown, headers), JSON.stringify({ slices, laneView, collapsed })).toEqual([]);
      }
    }
  }
}, 60_000);

// Intent: a reported bug. A Slice header covered the Story description, because rows assumed a Story header without wrapped lines.
it("draws nothing over a Story's header, however tall the headers of two Stories are", () => {
  // Chromium drew these for one line per part, with the completion count below the name, and with a description that wraps to three lines.
  const storyHeaders = sequences([85, 109, 143], 2);
  for (const slices of [1, 2, 3].flatMap((length) => sequences(["Buy", "Return", undefined] as const, length))) {
    const project = load(slices.map((story) => ({ story, kind: "plain" })));
    const [buy, back] = project.stories.map(stableStoryId);
    const nodes = project.nodes.filter((node) => node.type === "story");
    for (const open of storyHeaders) for (const closed of storyHeaders) for (const laneView of VIEWS) for (const collapsed of [[], [buy], [back], [buy, back]]) {
      const isCollapsed = (index: number) => collapsed.includes([buy, back][index]);
      const headerHeights = new Map(nodes.flatMap((node, index) => [[headerKey(node.id), open[index]], [headerKey(node.id, true), closed[index]]] as const));
      const flow = toFlow(project, undefined, { laneView, headerHeights, collapsedStoryIds: new Set(collapsed) });
      const shown = drawn(flow, new Map());
      const at = JSON.stringify({ slices, open, closed, laneView, collapsed });
      expect(shown.stories.map((story) => story.id), at).toEqual(nodes.map((node) => node.id));
      const headers = shown.stories.map((story, index) => ({ ...story, height: isCollapsed(index) ? closed[index] : open[index] }));
      const bands = flow.bands.map((band) => ({ ...band, id: `lane ${band.laneId}` }));
      expect(headers.flatMap((header, index) => [
        ...[...shown.slices, ...shown.cards, ...bands, ...shown.stories.filter((story) => story.id !== header.id)].filter((box) => overlap(box, header)).map((box) => `${box.id} over the header of ${header.id}`),
        ...(inside(header, shown.stories[index]) ? [] : [`the header of ${header.id} leaves its Story`])
      ]), at).toEqual([]);
    }
  }
}, 60_000);

// Intent: a reported bug. The last Slice of an open Story ran past the right edge of its Story.
it("leaves the same space on both sides of the Slices in an open Story", () => {
  for (const slices of [1, 2, 3].flatMap((length) => sequences(specs.filter(({ story }) => story), length))) {
    const project = load(slices);
    for (const laneView of VIEWS) {
      const shown = drawn(toFlow(project, undefined, { laneView }), new Map());
      for (const story of shown.stories) {
        const own = shown.slices.filter((slice) => slice.storyId === story.storyId);
        if (!own.length) continue;
        const left = Math.min(...own.map((slice) => slice.x)) - story.x;
        const right = story.x + story.width - Math.max(...own.map((slice) => slice.x + slice.width));
        expect([left, right], JSON.stringify({ slices, laneView, story: story.id })).toEqual([20, 20]);
      }
    }
  }
});

it("keeps every Slice apart when the project has no Story", () => {
  for (const kinds of sequences(["plain", "examples", "wide"] as const, 3)) {
    const project = load(kinds.map((kind) => ({ kind })), []);
    for (const laneView of VIEWS) {
      const shown = drawn(toFlow(project, undefined, { laneView }), new Map());
      expect(shown.slices, laneView).toHaveLength(3);
      expect(problems(shown), JSON.stringify({ kinds, laneView })).toEqual([]);
    }
  }
});

it("keeps every Slice apart in a diff that deletes Slices or takes them out of a Story", () => {
  const before = Array.from({ length: 3 }, (): SliceSpec => ({ story: "Buy", kind: "plain" }));
  for (const changes of sequences(["kept", "unlisted", "deleted"] as const, 3)) {
    const after = changes.map((change): SliceSpec | undefined => change === "deleted" ? undefined : { kind: "plain", ...(change === "kept" ? { story: "Buy" } : {}) });
    const { project } = diffEventModelProjects(load(before), load(after));
    const shown = drawn(toFlow(project), new Map());
    expect(shown.slices, changes.join()).toHaveLength(3);
    expect(problems(shown), changes.join()).toEqual([]);
  }
});

// Intent: a reported bug. Without lanes, Events that no Command produces were all drawn on one card of the first Slice.

/** Event names with the card heights that Chromium drew for them. */
const UNPRODUCED = new Map([
  ["ExternalWarehouseInventoryReservationConfirmationForMultiParcelShipmentTimedOutBeforeCarrierPickupWasScheduled", 136],
  ["SubscriptionRenewalPaymentAuthorizationExpired", 89],
  ["PaymentFailed", 78]
]);
const eventId = (project: ReturnType<typeof load>, name: string) => project.nodes.find((node) => node.type === "event" && node.label === name)!.id;
const heightsOf = (project: ReturnType<typeof load>, names: readonly string[]) => new Map(names.map((name) => [eventId(project, name), UNPRODUCED.get(name)!]));

it("keeps up to three Events that no Command produces apart from every card and title", () => {
  for (const slices of [0, 1, 2].flatMap((length) => sequences(specs, length))) {
    for (const count of [1, 2, 3]) {
      const names = [...UNPRODUCED.keys()].slice(0, count);
      const project = load(slices, undefined, names);
      const heights = heightsOf(project, names);
      const [buy, back] = project.stories.map(stableStoryId);
      for (const collapsed of [[], [buy], [buy, back]]) {
        const shown = drawn(toFlow(project, undefined, { screenHeights: heights, collapsedStoryIds: new Set(collapsed) }), heights);
        const at = JSON.stringify({ slices, names, collapsed });
        expect(shown.cards.map((card) => card.id), at).toEqual(expect.arrayContaining([...heights.keys()]));
        expect(problems(shown), at).toEqual([]);
      }
    }
  }
}, 60_000);

it("keeps Events that no Command produces apart in a diff that adds or deletes them", () => {
  const names = [...UNPRODUCED.keys()];
  for (const changes of sequences(["kept", "added", "deleted"] as const, names.length)) {
    const version = (missing: string) => load([{ story: "Buy", kind: "plain" }], undefined, names.filter((_, index) => changes[index] !== missing));
    const { project } = diffEventModelProjects(version("added"), version("deleted"));
    const heights = heightsOf(project, names);
    const shown = drawn(toFlow(project, undefined, { screenHeights: heights }), heights);
    expect(shown.cards.map((card) => card.id), changes.join()).toEqual(expect.arrayContaining([...heights.keys()]));
    expect(problems(shown), changes.join()).toEqual([]);
  }
});
