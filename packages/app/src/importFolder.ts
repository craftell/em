import { documentKind, type InMemoryEventModelFile } from "@emviz/parser/browser";
import type { EventModelProject, ProjectNode, ValidationFinding } from "./types";

export async function filesFromFileList(fileList: FileList): Promise<InMemoryEventModelFile[]> {
  const files = await Promise.all(
    Array.from(fileList)
      .filter((file) => /\.(ya?ml|json)$/i.test(file.name))
      .map(async (file) => ({
        // Folder selection includes the chosen directory's name, but model paths are relative to it.
        path: file.webkitRelativePath?.replace(/^[^/]+\//, "") || file.name,
        content: await file.text()
      }))
  );

  return files;
}

export type ImportKind = "folder" | "files";

export function graphSidecarFromFiles(files: InMemoryEventModelFile[], kind: ImportKind): EventModelProject["graphSidecar"] | undefined {
  const graphFile = files.find((file) => kind === "files" ? documentKind(file) === "graph"
    : file.path === ".event-modeling/graph.json" || file.path.endsWith("/.event-modeling/graph.json"));
  if (!graphFile) return undefined;

  try {
    const parsed = JSON.parse(graphFile.content) as EventModelProject["graphSidecar"];
    return parsed;
  } catch {
    return undefined;
  }
}

function selectorForNode(node: ProjectNode): Record<string, string> {
  if (node.type === "story") return { name: node.label };
  if (node.type === "slice") return { slice: node.label };
  if (node.type === "screen" || node.type === "processor") return { slice: node.sliceTitle ?? node.label };
  if (node.type === "command" || node.type === "query") return { slice: node.sliceTitle ?? "", name: node.sourceName ?? node.label };
  return { name: node.sourceName ?? node.label };
}

export function sidecarFindings(project: EventModelProject): ValidationFinding[] {
  const sidecarNodes = project.graphSidecar?.nodes;
  if (!sidecarNodes) return [];

  return Object.entries(sidecarNodes).flatMap(([nodeId, rawNode]) => {
    const sidecarNode = rawNode as { type?: string; selector?: Record<string, string> };
    const matches = project.nodes.filter((node) => {
      if (sidecarNode.type === "screen" && node.type !== "screen" && node.type !== "processor") return false;
      if (sidecarNode.type !== "screen" && sidecarNode.type !== node.type) return false;
      const selector = selectorForNode(node);
      return Object.entries(sidecarNode.selector ?? {}).every(([key, value]) => selector[key] === value);
    });
    if (matches.length === 0) {
      return [{
        id: `V1:.event-modeling/graph.json:${nodeId}`,
        severity: "warning" as const,
        check: "V1",
        message: `graph.json node "${nodeId}" selector does not resolve.`,
        path: ".event-modeling/graph.json",
        nodeId
      }];
    }
    if (matches.length > 1) {
      return [{
        id: `V2:.event-modeling/graph.json:${nodeId}`,
        severity: "warning" as const,
        check: "V2",
        message: `graph.json node "${nodeId}" selector resolves to ${matches.length} nodes.`,
        path: ".event-modeling/graph.json",
        nodeId
      }];
    }
    return [];
  });
}
