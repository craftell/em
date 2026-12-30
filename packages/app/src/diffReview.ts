import { changedNodeKeys, type ComparedNodeKey } from "@emviz/graph/browser";
import { describeFieldSource } from "@emviz/parser/browser";
import type { GraphDiff, GraphDiffStatus, ProjectNode } from "./types";

export type DiffListEntry = {
  nodeId: string;
  status: GraphDiffStatus;
  label: string;
  type: string;
  // Second line of the row: the Slice or Story the node belongs to. A sourcePath is added
  // only when two rows would otherwise read the same.
  place: string;
};

export type ChangeLine = { sign: "+" | "-"; text: string };
// A note stands in for lines when a value differs but no line was added or removed.
export type ChangeSection = { title: string; lines: ChangeLine[]; note?: string };

type GraphNodeInput = Parameters<typeof changedNodeKeys>[0];

const LIST_LIMIT = 80;

export function diffListEntries(diff: GraphDiff, nodes: readonly ProjectNode[]): DiffListEntry[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const changed = Object.entries(diff.nodeStatus)
    .filter(([, status]) => status !== "unchanged")
    .slice(0, LIST_LIMIT)
    .map(([nodeId, status]) => {
      const node = nodeById.get(nodeId) ?? diff.previousNodes?.[nodeId];
      return { nodeId, status, node };
    });

  const keyOf = (node: ProjectNode | undefined) => JSON.stringify([node?.type ?? "", node?.label ?? "", node?.sliceTitle ?? node?.storyName ?? ""]);
  const counts = new Map<string, number>();
  for (const row of changed) counts.set(keyOf(row.node), (counts.get(keyOf(row.node)) ?? 0) + 1);

  return changed.map(({ nodeId, status, node }) => {
    const base = node?.sliceTitle ?? node?.storyName ?? "";
    const duplicate = (counts.get(keyOf(node)) ?? 0) > 1;
    const place = duplicate && node?.sourcePath ? [base, node.sourcePath].filter(Boolean).join(" · ") : base;
    return { nodeId, status, label: node?.label ?? "Unnamed node", type: node?.type ?? "node", place };
  });
}

// Every value the diff compares has a title here, so a changed node always says why.
const CHANGE_TITLES = {
  label: "Name",
  type: "Kind",
  screenType: "Screen type",
  actors: "Actors",
  actorDefinitions: "Actors",
  url: "URL",
  storyName: "Story",
  storyId: "Story ID",
  featureName: "Feature",
  unmatched: "Names with no match",
  notes: "Notes",
  sourceName: "Source name",
  domain: "Domain",
  externalIO: "External input and output",
  description: "Description",
  fields: "Fields",
  fieldSources: "Field sources",
  given: "Given",
  when: "When",
  then: "Then"
} satisfies Record<ComparedNodeKey, string>;

function valueLines(node: ProjectNode, key: ComparedNodeKey): string[] {
  switch (key) {
    case "actors":
    case "actorDefinitions":
      return (node.actors ?? []).map((id) => node.actorDefinitions?.find((actor) => actor.id === id)?.name ?? id);
    case "externalIO":
      return externalIOLines(node);
    case "fieldSources":
      return (node.fieldSources ?? []).map(describeFieldSource);
    case "unmatched":
      return node.unmatched ?? [];
    case "given":
    case "when":
    case "then":
      return stepLines(node[key]);
    default:
      return textLines(node[key]);
  }
}

// A line that appears in both versions is not reported, so a reorder has no lines.
export function nodeChangeSections(before: ProjectNode, after: ProjectNode, connections: { before: Iterable<string>; after: Iterable<string> } = { before: [], after: [] }): ChangeSection[] {
  const changed = new Set(changedNodeKeys(before as GraphNodeInput, after as GraphNodeInput));
  const keys = Object.keys(CHANGE_TITLES) as ComparedNodeKey[];
  const sections: ChangeSection[] = [];
  for (const title of new Set(Object.values(CHANGE_TITLES))) {
    const key = keys.find((candidate) => CHANGE_TITLES[candidate] === title && changed.has(candidate));
    if (!key) continue;
    const previous = valueLines(before, key);
    const next = valueLines(after, key);
    const lines = lineChanges(previous, next);
    const note = lines.length ? undefined : previous.join("\n") === next.join("\n") ? "Changed in spacing or details only." : "Only the order changed.";
    sections.push({ title, lines, ...(note ? { note } : {}) });
  }
  const links = lineChanges([...connections.before], [...connections.after]);
  if (links.length) sections.push({ title: "Connections", lines: links });
  return sections;
}

export function externalIOLines(node: ProjectNode): string[] {
  return (node.externalIO ?? []).map(({ direction, system, signal }) => `${direction === "in" ? "Input from" : "Output to"} ${system}: ${signal}`);
}

export function textLines(text: string | undefined): string[] {
  return (text ?? "").split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
}

function stepLines(items: ProjectNode["given"]): string[] {
  return (items ?? []).map((item) => [item.type, item.name, item.fields].filter(Boolean).join(" · "));
}

/** Line changes in file order, for files compared before Apply: a moved line shows as removed and added. */
export function orderedLineChanges(before: string[], after: string[]): ChangeLine[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd -= 1; newEnd -= 1; }
  const old = before.slice(start, oldEnd);
  const next = after.slice(start, newEnd);
  const removed = (text: string): ChangeLine => ({ sign: "-", text });
  const added = (text: string): ChangeLine => ({ sign: "+", text });
  // The table grows with the product of both lengths, so a larger rewrite is listed as two whole blocks.
  if (old.length * next.length > 4_000_000) return [...old.map(removed), ...next.map(added)];
  const common = Array.from({ length: old.length + 1 }, () => new Uint32Array(next.length + 1));
  for (let i = old.length - 1; i >= 0; i -= 1) {
    for (let j = next.length - 1; j >= 0; j -= 1) {
      common[i]![j] = old[i] === next[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const changes: ChangeLine[] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) { i += 1; j += 1; }
    else if (i < old.length && (j === next.length || common[i + 1]![j]! >= common[i]![j + 1]!)) changes.push(removed(old[i++]!));
    else changes.push(added(next[j++]!));
  }
  return changes;
}

export function lineChanges(before: string[], after: string[]): ChangeLine[] {
  const remaining = new Map<string, number>();
  for (const line of before) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  const added: ChangeLine[] = [];
  for (const line of after) {
    const left = remaining.get(line) ?? 0;
    if (left > 0) remaining.set(line, left - 1);
    else added.push({ sign: "+", text: line });
  }
  const removed: ChangeLine[] = [];
  const seen = new Map<string, number>();
  for (const line of before) {
    const used = seen.get(line) ?? 0;
    seen.set(line, used + 1);
    if (used < (remaining.get(line) ?? 0)) removed.push({ sign: "-", text: line });
  }
  return [...removed, ...added];
}
