import { diffEventModelProjects } from "@emviz/graph/browser";
import type { FeedbackSession, FeedbackView } from "./feedbackState";
import type { EventModelProject, GraphDiff } from "./types";

export type DisplayedModel = {
  sessionId: string;
  view: FeedbackView;
  displayedRevision?: string;
  project: EventModelProject;
  diff?: GraphDiff;
};

export type DiskUpdate = {
  added: number;
  changed: number;
  removed: number;
  statusChanges: number;
  nodeIds: ReadonlySet<string>;
};

export type LoadFailure = {
  location?: string;
  detail: string;
};

type DiffInput = Parameters<typeof diffEventModelProjects>[0];

// A diff view's project keeps removed items on screen; the files no longer hold them.
function onDisk({ project, diff }: DisplayedModel): DiffInput {
  // A renamed Slice keeps its path: the old name stays as a removed node beside the current one.
  const gone = new Set(project.nodes.filter((node) => node.type === "slice" && diff?.nodeStatus[node.id] === "removed").map((node) => node.sourcePath));
  for (const node of project.nodes) if (node.type === "slice" && diff?.nodeStatus[node.id] !== "removed") gone.delete(node.sourcePath);
  return (diff ? {
    ...project,
    slices: project.slices.filter((slice) => !gone.has(slice.path)),
    nodes: project.nodes.filter((node) => diff.nodeStatus[node.id] !== "removed"),
    edges: project.edges.filter((edge) => diff.edgeStatus[edge.id] !== "removed")
  } : project) as unknown as DiffInput;
}

export function diskUpdate(previous: DisplayedModel | undefined, next: DisplayedModel): DiskUpdate | undefined {
  if (!previous || previous.sessionId !== next.sessionId || previous.view !== next.view) return undefined;
  if (!previous.displayedRevision || !next.displayedRevision || previous.displayedRevision === next.displayedRevision) return undefined;
  const { diff } = diffEventModelProjects(onDisk(previous), onDisk(next));
  const nodeIds = new Set(Object.entries(diff.nodeStatus).filter(([, status]) => status === "added" || status === "changed").map(([id]) => id));
  const { added, changed, removed } = diff.summary.nodes;
  const statusPaths = new Set(diff.statusChanges?.map((change) => change.path));
  for (const node of next.project.nodes) {
    if (node.type === "slice" && next.diff?.nodeStatus[node.id] !== "removed" && statusPaths.has(node.sourcePath ?? "")) nodeIds.add(node.id);
  }
  return { added, changed, removed, statusChanges: diff.statusChanges?.length ?? 0, nodeIds };
}

export function diskUpdateSummary(update: DiskUpdate): string {
  const parts = ([["changed", update.changed], ["added", update.added], ["removed", update.removed]] as const)
    .filter(([, count]) => count > 0)
    .map(([label, count]) => count + " " + label);
  if (update.statusChanges > 0) parts.push(update.statusChanges + (update.statusChanges === 1 ? " status change" : " status changes"));
  return parts.length ? parts.join(", ") : "no node changes";
}

export function changedAfterReply(snapshot: FeedbackSession | undefined, view: FeedbackView): boolean {
  return view === "turn" && snapshot?.feedback.status === "completed" &&
    snapshot.displayedRevision !== undefined && snapshot.displayedRevision !== snapshot.revision;
}

export function loadFailure(snapshot: FeedbackSession | undefined): LoadFailure | undefined {
  if (!snapshot?.stale) return undefined;
  const message = snapshot.error ?? "The model could not be loaded.";
  const source = snapshot.errorSource;
  if (!source) return { detail: message };
  const prefix = source.path + ": ";
  return {
    location: [source.path, source.line, source.column].filter((part) => part !== undefined).join(":"),
    detail: message.startsWith(prefix) ? message.slice(prefix.length) : message
  };
}
