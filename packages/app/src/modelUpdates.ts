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
  timelineChanges: number;
  otherChanges: number;
  nodeIds: ReadonlySet<string>;
};

export type LoadFailure = {
  location?: string;
  detail: string;
};

type DiffInput = Parameters<typeof diffEventModelProjects>[0];

// A diff view's project keeps removed items on screen; the files no longer hold them.
// Removed Stories and Events come last there, so leaving them in would read as a new order.
function onDisk({ project, diff }: DisplayedModel): DiffInput {
  if (!diff) return project as unknown as DiffInput;
  const gone = project.nodes.filter((node) => diff.nodeStatus[node.id] === "removed");
  const goneSlices = new Set(gone.filter((node) => node.type === "slice").map((node) => node.sourcePath));
  const goneStories = new Set(gone.filter((node) => node.type === "story").map((node) => node.storyId ?? node.sourcePath));
  const goneEvents = new Set(gone.filter((node) => node.type === "event").map((node) => node.label));
  return {
    ...project,
    stories: project.stories.filter((story) => !goneStories.has(story.id ?? story.path)),
    slices: project.slices.filter((slice) => !goneSlices.has(slice.path)),
    events: project.events.filter((event) => !goneEvents.has(event.name)),
    nodes: project.nodes.filter((node) => diff.nodeStatus[node.id] !== "removed"),
    edges: project.edges.filter((edge) => diff.edgeStatus[edge.id] !== "removed")
  } as unknown as DiffInput;
}

export function diskUpdate(previous: DisplayedModel | undefined, next: DisplayedModel): DiskUpdate | undefined {
  if (!previous || previous.sessionId !== next.sessionId || previous.view !== next.view) return undefined;
  if (!previous.displayedRevision || !next.displayedRevision || previous.displayedRevision === next.displayedRevision) return undefined;
  const { diff } = diffEventModelProjects(onDisk(previous), onDisk(next));
  const nodeIds = new Set(Object.entries(diff.nodeStatus).filter(([, status]) => status === "added" || status === "changed").map(([id]) => id));
  const { added, changed, removed } = diff.summary.nodes;
  const statusPaths = new Set(diff.statusChanges?.map((change) => change.path));
  for (const node of next.project.nodes) {
    if (node.type === "slice" && statusPaths.has(node.sourcePath ?? "")) nodeIds.add(node.id);
  }
  const timelineChanges = diff.modelChanges?.filter((change) => change.kind === "timeline").length ?? 0;
  const otherChanges = (diff.modelChanges?.length ?? 0) - timelineChanges;
  return { added, changed, removed, statusChanges: diff.statusChanges?.length ?? 0, timelineChanges, otherChanges, nodeIds };
}

export function sliceCountText(count: number): string {
  return count + (count === 1 ? " slice" : " slices");
}

export function statusChangeCount(count: number): string {
  return count + (count === 1 ? " status change" : " status changes");
}

export function diskUpdateSummary(update: DiskUpdate): string {
  const parts = ([["changed", update.changed], ["added", update.added], ["removed", update.removed]] as const)
    .filter(([, count]) => count > 0)
    .map(([label, count]) => count + " " + label);
  if (update.statusChanges > 0) parts.push(statusChangeCount(update.statusChanges));
  // Named after the diff panel's "Timeline changes" and "Other changes" lists.
  if (update.timelineChanges > 0) parts.push(update.timelineChanges + (update.timelineChanges === 1 ? " Timeline change" : " Timeline changes"));
  if (update.otherChanges > 0) parts.push(update.otherChanges + (update.otherChanges === 1 ? " other change" : " other changes"));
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
