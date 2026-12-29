import type { ProjectNode } from "./types";

export function searchNodes(nodes: readonly ProjectNode[], query: string): ProjectNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const exact: ProjectNode[] = [];
  const other: ProjectNode[] = [];
  for (const node of nodes) {
    if (node.type === "slice" && node.label.toLowerCase() === needle) exact.push(node);
    else if (needle.length >= 2 && `${node.label} ${node.type} ${node.sourcePath ?? ""}`.toLowerCase().includes(needle)) other.push(node);
  }
  return exact.concat(other);
}
