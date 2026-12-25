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
export type ChangeSection = { title: string; lines: ChangeLine[] };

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

// Compares only the node's own text: description, fields and scenario steps. A line that
// appears in both versions is not reported, so reordering shows up as one "-" and one "+".
export function nodeChangeSections(before: ProjectNode, after: ProjectNode): ChangeSection[] {
  const sections: ChangeSection[] = [
    { title: "Description", lines: lineChanges(textLines(before.description), textLines(after.description)) },
    { title: "Fields", lines: lineChanges(textLines(before.fields), textLines(after.fields)) },
    { title: "Given", lines: lineChanges(stepLines(before.given), stepLines(after.given)) },
    { title: "When", lines: lineChanges(stepLines(before.when), stepLines(after.when)) },
    { title: "Then", lines: lineChanges(stepLines(before.then), stepLines(after.then)) }
  ];
  return sections.filter((section) => section.lines.length > 0);
}

function textLines(text: string | undefined): string[] {
  return (text ?? "").split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
}

function stepLines(items: ProjectNode["given"]): string[] {
  return (items ?? []).map((item) => [item.type, item.name, item.fields].filter(Boolean).join(" · "));
}

function lineChanges(before: string[], after: string[]): ChangeLine[] {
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
