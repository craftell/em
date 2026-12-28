import { screenActors } from "./actors";
import type { ActorDefinition, GraphDiffStatus, ProjectEdge, ProjectNode } from "./types";

/**
 * The expanded-lane view of a collapsed Story: it keeps who uses it and which Events it records,
 * and drops everything between them.
 */
export const OVERVIEW_STORY_WIDTH = 300;
export const CHIP_WIDTH = 260;
export const CHIP_HEIGHT = 40;
/** The smallest scale at which a chip name is still read. A wider overview opens at its first Story instead. */
export const OVERVIEW_READABLE_ZOOM = 0.5;
/** Names one Story shows in one lane. A fuller cell ends in a count, so it is never taller than this. */
export const MAX_CHIPS = 4;

const CHANGE_KINDS = ["added", "removed", "changed"] as const satisfies readonly GraphDiffStatus[];
export type CountedChange = { readonly status: (typeof CHANGE_KINDS)[number]; readonly count: number };

/** A kind of change that none of the nodes has is left out, so an empty list means nothing changed. */
export function countChanges(ids: readonly string[], diffNodeStatus: Readonly<Record<string, GraphDiffStatus>> = {}): CountedChange[] {
  return CHANGE_KINDS.map((status) => ({ status, count: ids.filter((id) => diffNodeStatus[id] === status).length })).filter(({ count }) => count > 0);
}

export type Chip =
  | { readonly kind: "event" }
  | { readonly kind: "actors"; readonly actors: readonly ActorDefinition[] }
  | { readonly kind: "more"; readonly count: number; readonly storyId: string; readonly changes: readonly CountedChange[] };

/** One drawn chip. Like a GWT summary card, its first node draws it and the other nodes stay hidden. */
export type ChipCard = { readonly ids: readonly [string, ...string[]]; readonly chip: Chip };

export function chipCards(
  nodes: readonly ProjectNode[],
  storyOf: (node: ProjectNode) => string,
  laneOf: (node: ProjectNode) => string,
  selectedId?: string,
  diffNodeStatus?: Readonly<Record<string, GraphDiffStatus>>
): ChipCard[] {
  const users = new Map<string, [ProjectNode, ...ProjectNode[]]>();
  const events = new Map<string, [ProjectNode, ...ProjectNode[]]>();
  for (const node of nodes) {
    if (node.type !== "event" && node.type !== "screen") continue;
    const groups = node.type === "event" ? events : users;
    const key = JSON.stringify([storyOf(node), node.type === "event" ? laneOf(node) : [...new Set(node.actors)].sort()]);
    const group = groups.get(key);
    if (group) group.push(node);
    else groups.set(key, [node]);
  }
  const cards: ChipCard[] = [...users.values()].map((group) => ({
    ids: group.map((node) => node.id) as [string, ...string[]],
    chip: { kind: "actors", actors: screenActors(group[0]) }
  }));
  for (const group of events.values()) {
    const named = group.length > MAX_CHIPS ? group.slice(0, MAX_CHIPS - 1) : group;
    // A selected Event takes the last name, so selecting it never leaves it inside the count.
    const selected = group.find((node) => node.id === selectedId);
    if (selected && !named.includes(selected)) named[named.length - 1] = selected;
    for (const node of named) cards.push({ ids: [node.id], chip: { kind: "event" } });
    const rest = group.filter((node) => !named.includes(node)).map((node) => node.id);
    if (rest.length) cards.push({ ids: rest as [string, ...string[]], chip: { kind: "more", count: rest.length, storyId: storyOf(group[0]), changes: countChanges(rest, diffNodeStatus) } });
  }
  return cards;
}

/** One outline has one color, so a count with several kinds of change reads as changed. */
export function countStatus(changes: readonly CountedChange[]): GraphDiffStatus {
  return changes.length === 1 ? changes[0].status : changes.length ? "changed" : "unchanged";
}

const FLOW_STEPS = ["event-query", "query-screen", "screen-command", "command-event"] as const;

/** Pairs where the model leads from one Event to the next: a read, the screen or processor reading it, its command. */
export function eventFlows(edges: readonly ProjectEdge[]): [string, string][] {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.kind, edge.source]);
    const targets = next.get(key);
    if (targets) targets.push(edge.target);
    else next.set(key, [edge.target]);
  }
  return [...new Set(edges.filter((edge) => edge.kind === "event-query").map((edge) => edge.source))].flatMap((from) => {
    const reached = FLOW_STEPS.reduce((ids, kind) => new Set([...ids].flatMap((id) => next.get(JSON.stringify([kind, id])) ?? [])), new Set([from]));
    return [...reached].filter((to) => to !== from).map((to): [string, string] => [from, to]);
  });
}
