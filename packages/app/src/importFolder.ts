import { selectorForNode } from "@emviz/graph/browser";
import { documentKind, parseConfig, type InMemoryEventModelFile } from "@emviz/parser/browser";
import type { EventModelProject, ValidationFinding } from "./types";

async function read(file: File): Promise<InMemoryEventModelFile> {
  // Folder selection includes the chosen directory's name, but model paths are relative to it.
  return { path: file.webkitRelativePath?.replace(/^[^/]+\//, "") || file.name, content: await file.text() };
}

function isSlice(file: InMemoryEventModelFile): boolean {
  try {
    return documentKind(file) === "slice";
  } catch {
    // A README or a picture chosen along with the model is not YAML, and that is no mistake in the model.
    return false;
  }
}

/** Selecting everything in a downloads folder can include a video. Without a limit, a 500 MB one held the import for 8 seconds. */
const MAX_GUESSED_SLICE_BYTES = 1_000_000;

/** The YAML and JSON files, and the Slice files, whose extension the project chooses. */
export async function filesFromFileList(fileList: FileList, kind: ImportKind): Promise<InMemoryEventModelFile[]> {
  const chosen = Array.from(fileList);
  const isYamlOrJson = ({ name }: File) => /\.(ya?ml|json)$/i.test(name);
  const files = await Promise.all(chosen.filter(isYamlOrJson).map(read));
  const others = chosen.filter((file) => !isYamlOrJson(file));
  const config = files.find((file) => kind === "files" ? documentKind(file) === "config" : file.path === ".event-modeling/config.yaml");
  if (config) {
    const { sliceExtension } = parseConfig(config.content).paths;
    return [...files, ...await Promise.all(others.filter(({ name }) => name.endsWith(sliceExtension)).map(read))];
  }
  if (kind === "folder") return files;
  // The config is in a hidden folder, so a person often chooses the files without it. Then the contents tell.
  const guessed = await Promise.all(others.filter(({ size }) => size <= MAX_GUESSED_SLICE_BYTES).map(read));
  return [...files, ...guessed.filter(isSlice)];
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
