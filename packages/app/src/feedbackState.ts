import type { CurrentMockTable } from "./screenMock";
import { writtenConnections } from "@emviz/graph/browser";
import type { EventModelProject, GraphDiff, ProjectEdge, ProjectNode, ValidationReport } from "./types";

type GraphNodeInput = Parameters<typeof writtenConnections>[0];
type GraphEdgeInput = Parameters<typeof writtenConnections>[1];

export type FeedbackView = "current" | "session" | "turn" | "draft";
export type FeedbackStatus = "idle" | "queued" | "working" | "completed" | "stopped";

export type FeedbackRequestItem = {
  id: string;
  nodeId: string;
  reference: string;
  revision: string;
  message: string;
};

export type FeedbackRequest = {
  id: string;
  clientRequestId: string;
  clientBatchId?: string;
  items?: FeedbackRequestItem[];
  message: string;
  reference: string;
  nodeId: string;
  createdAt: number;
  agentId?: string;
  reply?: string;
};

export type FeedbackSession = {
  sessionId: string;
  token?: string;
  revision: string;
  displayedRevision?: string;
  /** The server has images for this model, asked for apart from it. */
  mockImages?: boolean;
  mocks?: CurrentMockTable;
  mockRevision?: string;
  currentNodeIds?: Record<string, string>;
  project: EventModelProject;
  validation: ValidationReport;
  diff?: GraphDiff;
  /** The Agent's proposal that waits for Apply or Discard. Draft diff shows it, and only that view lists its files. */
  draft?: {
    id: string;
    conflicts: string[];
    interrupted: boolean;
    unmergeable?: boolean;
    /** `hidden` says that private values are blanked in the text, or that no text of this file can be shown. */
    files?: { path: string; change: "added" | "removed" | "changed"; before?: string; after?: string; hidden?: "part" | "all" }[];
  };
  feedback: {
    status: FeedbackStatus;
    request?: FeedbackRequest;
    history: FeedbackRequest[];
    agent: { connected: boolean; lastSeen?: number };
    error?: string;
  };
  baseline: { kind: "git" | "startup"; label: string };
  error?: string;
  errorSource?: { path: string; line?: number; column?: number };
  stale: boolean;
};

export type NodeIdentity = Pick<ProjectNode, "type" | "sourcePath" | "sourceName" | "label" | "sliceTitle">;

export type FeedbackDraft = {
  sessionId: string;
  identity: NodeIdentity;
  message: string;
};

export type FeedbackDrafts = Record<string, FeedbackDraft>;

export function feedbackDraftKey(sessionId: string, identity: NodeIdentity): string {
  return JSON.stringify([sessionId, identity.type, identity.sourcePath, identity.sourceName, identity.label, identity.sliceTitle]);
}

export function updateFeedbackDraft(
  drafts: FeedbackDrafts,
  sessionId: string,
  node: ProjectNode,
  message: string,
  expectedMessage?: string
): FeedbackDrafts {
  const key = feedbackDraftKey(sessionId, node);
  if (expectedMessage !== undefined && drafts[key]?.message !== expectedMessage) return drafts;
  if (message) return { ...drafts, [key]: { sessionId, identity: identityForNode(node), message } };
  const next = { ...drafts };
  delete next[key];
  return next;
}

export type NodeSelection = {
  identity: NodeIdentity;
  nodeId: string;
  snapshotNodes: ProjectNode[];
  occurrenceId?: string;
};

export function identityForNode(node: NodeIdentity): NodeIdentity {
  return {
    type: node.type,
    sourcePath: node.sourcePath,
    sourceName: node.sourceName,
    label: node.label,
    sliceTitle: node.sliceTitle
  };
}

function matchesIdentity(node: ProjectNode, identity: NodeIdentity): boolean {
  return node.type === identity.type &&
    node.sourcePath === identity.sourcePath &&
    node.sourceName === identity.sourceName &&
    node.label === identity.label &&
    node.sliceTitle === identity.sliceTitle;
}

export function selectionForNode(project: EventModelProject, nodeId: string): NodeSelection | undefined {
  const node = project.nodes.find((candidate) => candidate.id === nodeId);
  return node ? { identity: identityForNode(node), nodeId, snapshotNodes: project.nodes } : undefined;
}

export function selectionForOccurrence(project: EventModelProject, node: ProjectNode): NodeSelection | undefined {
  const canonical = project.nodes.find((candidate) => candidate.id === node.canonicalId);
  return canonical ? {
    identity: identityForNode(canonical),
    nodeId: canonical.id,
    snapshotNodes: project.nodes,
    ...(node.occurrenceId === undefined ? {} : { occurrenceId: node.occurrenceId })
  } : undefined;
}

export function resolveSelection(project: EventModelProject | undefined, selection: NodeSelection | undefined): ProjectNode | undefined {
  if (!project || !selection) return undefined;
  if (project.nodes === selection.snapshotNodes) {
    return project.nodes.find((node) => node.id === selection.nodeId && matchesIdentity(node, selection.identity));
  }
  const matches = project.nodes.filter((node) => matchesIdentity(node, selection.identity));
  return matches.length === 1 ? matches[0] : undefined;
}

export function uniqueCurrentNode(project: EventModelProject, node: ProjectNode): boolean {
  return project.nodes.filter((candidate) => matchesIdentity(candidate, identityForNode(node))).length === 1;
}

export function previousNodeFor(diff: GraphDiff | undefined, node: ProjectNode | undefined): ProjectNode | undefined {
  if (!node || diff?.nodeStatus[node.id] !== "changed") return undefined;
  return diff.previousNodes?.[node.id] ?? diff.previousGwtNodes?.[node.id];
}

/**
 * The source of an `event-query` edge may be missing: `from_events` can name an Event that is not
 * registered. The edge stays so that field sources can say so; nothing draws an edge without both ends.
 */
function kept(edge: ProjectEdge, nodeIds: ReadonlySet<string>): boolean {
  return nodeIds.has(edge.target) && (nodeIds.has(edge.source) || edge.kind === "event-query");
}

export function connectionsBefore(project: EventModelProject, diff: GraphDiff | undefined): EventModelProject {
  if (!diff) return project;
  const nodes = project.nodes
    .filter((node) => diff.nodeStatus[node.id] !== "added")
    .map((node) => {
      const previous = previousNodeFor(diff, node);
      return previous ? { ...previous, id: node.id } : node;
    });
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: ProjectEdge[] = project.edges
    .filter((edge) => diff.edgeStatus[edge.id] !== "added")
    .map((edge) => diff.previousEdges?.[edge.id] ? { ...diff.previousEdges[edge.id], id: edge.id, source: edge.source, target: edge.target } : edge)
    .filter((edge) => kept(edge, nodeIds));
  return { ...project, nodes, edges };
}

export function connectionsAfter(project: EventModelProject, diff: GraphDiff | undefined): EventModelProject {
  if (!diff) return project;
  const nodes = project.nodes.filter((node) => diff.nodeStatus[node.id] !== "removed");
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = project.edges.filter((edge) => diff.edgeStatus[edge.id] !== "removed" && kept(edge, nodeIds));
  return { ...project, nodes, edges };
}

export function changedConnections(project: EventModelProject, diff: GraphDiff, nodeId: string): { before: Set<string>; after: Set<string> } {
  const listed = (excluded: "added" | "removed") => writtenConnections(
    project.nodes as GraphNodeInput,
    project.edges.filter((edge) => diff.edgeStatus[edge.id] !== excluded) as GraphEdgeInput
  ).get(nodeId) ?? new Set<string>();
  return { before: listed("added"), after: listed("removed") };
}

export function isFeedbackSession(value: unknown): value is FeedbackSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<FeedbackSession>;
  return typeof session.sessionId === "string" && (session.token === undefined || typeof session.token === "string") &&
    typeof session.revision === "string" && Array.isArray(session.project?.nodes) &&
    Array.isArray(session.project?.edges) && Array.isArray(session.validation?.findings) &&
    typeof session.stale === "boolean" && Boolean(session.baseline) &&
    Boolean(session.feedback && ["idle", "queued", "working", "completed", "stopped"].includes(session.feedback.status) &&
      Array.isArray(session.feedback.history) && typeof session.feedback.agent?.connected === "boolean");
}

export function feedbackTargetUnavailableReason(
  session: FeedbackSession | undefined,
  view: FeedbackView,
  connected: boolean,
  node: ProjectNode,
  diff?: GraphDiff,
  showingBefore = false
): string | undefined {
  if (!session) return "Feedback is available when a project session is running.";
  if (!connected) return "Reconnect to the project server before adding feedback.";
  if (session.stale || session.error) return "The model is stale. Fix the model error before adding feedback.";
  if (session.draft) {
    if (view !== "draft") return "An Agent draft is waiting. Switch to Draft diff to ask for changes to it, or apply or discard it.";
  } else if (view === "turn" || view === "draft") return "Switch to Current or Session diff to add feedback about the current model.";
  if (diff?.nodeStatus[node.id] === "removed") return "This node was removed. Select a current node to add feedback.";
  if (showingBefore) return "Switch to New version to add feedback about the current node. Your draft is preserved.";
  if (!uniqueCurrentNode(session.project, node)) return "This node is ambiguous. Give same-named nodes distinct names before adding feedback.";
  if (view === "session" && !session.currentNodeIds) return "Refresh the project server before adding feedback from Session diff.";
  if (session.currentNodeIds && !session.currentNodeIds[node.id]) return "This node has no unique current target. Select a current node to add feedback.";
  return undefined;
}

export function feedbackUnavailableReason(
  session: FeedbackSession | undefined,
  view: FeedbackView,
  connected: boolean,
  pending: boolean,
  node: ProjectNode,
  diff?: GraphDiff,
  showingBefore = false
): string | undefined {
  const reason = feedbackTargetUnavailableReason(session, view, connected, node, diff, showingBefore);
  if (reason || !session) return reason;
  if (session.feedback.status === "stopped") return "The session is stopped. Stop the external editor before resuming.";
  if (pending || session.feedback.status === "queued" || session.feedback.status === "working") return "Wait for the current request to finish before sending another.";
  return undefined;
}
