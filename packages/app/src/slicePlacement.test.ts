import { diffEventModelProjects } from "@emviz/graph/browser";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { expect, it } from "vitest";
import { stableStoryId } from "./canvasState";
import type { LaneView } from "./lanes";
import { toFlow } from "./layout";

// Intent: a reported bug. Slices that no Story lists were drawn on top of each other, so only one could be read.

const VIEWS: LaneView[] = ["off", "compact", "expanded"];
/** Rows a Slice keeps free above its first card, where its title is drawn. */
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

function load(slices: readonly (SliceSpec | undefined)[], stories: readonly string[] = ["Buy", "Return"]) {
  const present = slices.flatMap((slice, index) => slice ? [{ ...slice, index }] : []);
  const events = present.flatMap(({ index, kind }) => commandNames(index, kind).map((name) => `${name}Done`));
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

function problems({ stories, slices, cards }: ReturnType<typeof drawn>): string[] {
  const pairs = (boxes: readonly Box[]) => boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => overlap(a, b)).map((b) => `${a.id} over ${b.id}`));
  return [
    ...pairs(slices), ...pairs(cards),
    ...slices.flatMap((slice) => stories.filter((story) => story.storyId !== slice.storyId && overlap(story, slice)).map((story) => `${slice.id} over ${story.id}`)),
    ...slices.flatMap((slice) => cards.filter((card) => overlap(card, { ...slice, height: TITLE_HEIGHT })).map((card) => `${card.id} over the title of ${slice.id}`)),
    ...slices.flatMap((slice) => cards.filter((card) => card.path === slice.path && !card.chip && !inside(card, slice)).map((card) => `${card.id} outside ${slice.id}`))
  ];
}

it("keeps every Slice, card and title apart for up to three Slices, listed by a Story or not", () => {
  const specs: SliceSpec[] = [undefined, "Buy" as const, "Return" as const].flatMap((story) => (["plain", "examples", "wide"] as const).map((kind) => ({ story, kind })));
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
