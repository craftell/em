import type { EventModelProject, GraphEdge, GraphNode, GraphNodeType, StoryModel } from "@emviz/parser";
import { sliceState } from "@emviz/parser/slice-status";
import { modelChanges, storyKey, type ModelChange } from "./modelChanges.js";
import { stableJson } from "./stableJson.js";

export type { ModelChange, ModelChangeItem } from "./modelChanges.js";

export type GraphDiffStatus = "added" | "removed" | "changed" | "unchanged";

export type GraphDiffSummary = {
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
};

/** A Slice in both versions whose written status differs, by the names each version shows. */
export type SliceStatusChange = { path: string; title: string; before: string; after: string };

export type GraphDiff = {
  /** Present when either version writes a status. Status is not part of node changes. */
  statusChanges?: SliceStatusChange[];
  /** The old version's status name by Slice path. The merged project holds only the new definitions. */
  previousStatusNames?: Record<string, string>;
  base: {
    label: string;
  };
  target: {
    label: string;
  };
  previousTimelines?: EventModelProject["timelines"];
  timelinesChanged?: boolean;
  /** Changes to what no node carries: Timelines, orders, and the Actor and status entries. */
  modelChanges?: ModelChange[];
  previousGwtNodes?: Record<string, GraphNode>;
  previousNodes?: Record<string, GraphNode>;
  previousEdges?: Record<string, GraphEdge>;
  nodeStatus: Record<string, GraphDiffStatus>;
  edgeStatus: Record<string, GraphDiffStatus>;
  summary: {
    nodes: GraphDiffSummary;
    edges: GraphDiffSummary;
  };
};

export type GraphDiffResult = {
  project: EventModelProject;
  diff: GraphDiff;
};

export function selectorForNode(node: GraphNode): Record<string, string> {
  switch (node.type) {
    case "story":
      return node.storyId ? { name: node.label, storyId: node.storyId } : { name: node.label };
    case "slice":
      return { slice: node.label };
    case "screen":
    case "processor":
      return { slice: node.sliceTitle ?? node.label };
    case "command":
    case "query":
      return { slice: node.sliceTitle ?? "", name: node.sourceName ?? node.label };
    case "gwt":
      return { slice: node.sliceTitle ?? "", name: node.sourceName ?? node.label };
    case "event":
      return { name: node.sourceName ?? node.label };
  }

  return {};
}

export function nodeSelectorKey(node: { type: GraphNodeType; selector: Record<string, string> }): string {
  return JSON.stringify({ type: node.type, selector: node.selector });
}

function semanticNodeType(node: GraphNode): GraphNodeType {
  return node.type === "processor" ? "screen" : node.type;
}

function nodeKey(node: GraphNode): string {
  return nodeSelectorKey({
    type: semanticNodeType(node),
    selector: selectorForNode(node)
  });
}

/**
 * Whether each graph node field is compared. A new field does not compile until it is listed here. What the model
 * holds beyond these is decided in modelFields.ts.
 */
const NODE_FIELDS = {
  id: false, // Renumbered by unrelated edits.
  type: true,
  label: true,
  storyName: true,
  storyId: true,
  featureName: true,
  sliceTitle: false, // The label of the Slice node.
  status: false, // Listed under Status changes.
  sourcePath: false, // Identifies the item.
  sourceName: true,
  actors: true,
  actorDefinitions: true,
  screenType: true,
  url: true,
  domain: true,
  externalIO: true,
  unmatched: true,
  fields: true,
  fieldSources: true,
  notes: true,
  description: true,
  given: true,
  when: true,
  then: true,
  raw: false // The YAML text.
} as const satisfies Record<keyof GraphNode, boolean>;

export type ComparedNodeKey = { [Key in keyof typeof NODE_FIELDS]: (typeof NODE_FIELDS)[Key] extends true ? Key : never }[keyof typeof NODE_FIELDS];

const COMPARED_NODE_KEYS = (Object.keys(NODE_FIELDS) as (keyof GraphNode)[]).filter((key): key is ComparedNodeKey => NODE_FIELDS[key]);

export function changedNodeKeys(before: GraphNode, after: GraphNode): ComparedNodeKey[] {
  return COMPARED_NODE_KEYS.filter((key) => stableJson(before[key]) !== stableJson(after[key]));
}

// The end of each edge whose YAML entry lists the other end, and the key it is listed under.
const WRITTEN_CONNECTIONS: Partial<Record<GraphEdge["kind"], { writer: "source" | "target"; key: string }>> = {
  "command-event": { writer: "source", key: "produces" },
  "event-query": { writer: "target", key: "from_events" },
  "query-screen": { writer: "target", key: "reads" },
  "screen-command": { writer: "source", key: "executes" }
};

// "key: name" entries by writing node id. Names, not ids, identify the other end: an id
// changes when an unrelated name collides or a missing event gets registered.
export function writtenConnections(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Map<string, Set<string>> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const written = new Map<string, Set<string>>();
  for (const edge of edges) {
    const connection = WRITTEN_CONNECTIONS[edge.kind];
    if (!connection) continue;
    const other = nodeById.get(connection.writer === "source" ? edge.target : edge.source);
    // Event edges carry the event name as their label, also when the registry lacks the event.
    const name = edge.label ?? other?.sourceName ?? other?.label;
    const writer = edge[connection.writer];
    written.set(writer, (written.get(writer) ?? new Set()).add(`${connection.key}: ${name}`));
  }
  return written;
}

function sameSet(a: ReadonlySet<string> = new Set(), b: ReadonlySet<string> = new Set()): boolean {
  return a.size === b.size && [...a].every((entry) => b.has(entry));
}

function edgeKey(edge: GraphEdge, nodeKeys: Map<string, string>): string {
  return stableJson({
    kind: edge.kind,
    source: nodeKeys.get(edge.source) ?? edge.source,
    target: nodeKeys.get(edge.target) ?? edge.target
  });
}

function comparableEdge(edge: GraphEdge, nodeKeys: Map<string, string>): Record<string, unknown> {
  return {
    kind: edge.kind,
    source: nodeKeys.get(edge.source) ?? edge.source,
    target: nodeKeys.get(edge.target) ?? edge.target,
    label: edge.label
  };
}

function summarize(statuses: Iterable<GraphDiffStatus>): GraphDiffSummary {
  const summary: GraphDiffSummary = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  for (const status of statuses) summary[status] += 1;
  return summary;
}

function cloneProject(project: EventModelProject): EventModelProject {
  return {
    ...project,
    events: project.events.map((event) => ({ ...event })),
    actors: project.actors?.map((actor) => ({ ...actor })),
    actorIssues: project.actorIssues?.map((issue) => ({ ...issue })),
    timelines: project.timelines?.map((timeline) => structuredClone(timeline)),
    modelIssues: project.modelIssues?.map((issue) => ({ ...issue })),
    stories: project.stories.map((story) => ({ ...story, slices: [...story.slices] })),
    slices: project.slices.map((slice) => ({
      ...slice,
      screen: { ...slice.screen, actors: [...slice.screen.actors], reads: [...slice.screen.reads], executes: [...slice.screen.executes] },
      commands: slice.commands.map((command) => ({ ...command, produces: [...command.produces] })),
      queries: slice.queries.map((query) => ({ ...query, fromEvents: [...query.fromEvents] })),
      gwt: slice.gwt.map((scenario) => ({
        ...scenario,
        given: [...scenario.given],
        when: [...scenario.when],
        then: [...scenario.then]
      }))
    })),
    nodes: project.nodes.map((node) => structuredClone(node)),
    edges: project.edges.map((edge) => ({ ...edge }))
  };
}

function uniqueNodeId(existingIds: Set<string>, id: string): string {
  if (!existingIds.has(id)) {
    existingIds.add(id);
    return id;
  }
  let index = 1;
  let next = `removed:${id}`;
  while (existingIds.has(next)) {
    index += 1;
    next = `removed:${index}:${id}`;
  }
  existingIds.add(next);
  return next;
}

function uniqueEdgeId(existingIds: Set<string>, id: string): string {
  if (!existingIds.has(id)) {
    existingIds.add(id);
    return id;
  }
  let index = 1;
  let next = `removed:${id}`;
  while (existingIds.has(next)) {
    index += 1;
    next = `removed:${index}:${id}`;
  }
  existingIds.add(next);
  return next;
}

/**
 * The base, with every Story under the name it has in the target. Each item in a Story carries the
 * Story's name, so with the old name a rename would change them all, and a removed Slice would name
 * a Story that the merged project does not hold.
 */
function withCurrentStoryNames(base: EventModelProject, target: EventModelProject): EventModelProject {
  const currentNames = new Map(target.stories.map((story) => [storyKey(story), story.name]));
  // The last Story to list a Slice owns it, as in the parser.
  const nameBySlice = new Map(base.stories.flatMap((story) => story.slices.map((path) => [path, currentNames.get(storyKey(story)) ?? story.name] as const)));
  return {
    ...base,
    slices: base.slices.map((slice) => ({ ...slice, storyName: nameBySlice.get(slice.path) ?? slice.storyName })),
    nodes: base.nodes.map((node) => ({ ...node, storyName: nameBySlice.get(node.sourcePath ?? "") ?? node.storyName }))
  };
}

function mergeRemovedModelContainers(merged: EventModelProject, base: EventModelProject): void {
  const storyKeys = new Set(merged.stories.map(storyKey));
  const slicePaths = new Set(merged.slices.map((slice) => slice.path));
  const eventNames = new Set(merged.events.map((event) => event.name));

  for (const story of base.stories) {
    if (storyKeys.has(storyKey(story))) continue;
    merged.stories.push({ ...story, slices: [...story.slices] });
    storyKeys.add(storyKey(story));
  }

  for (const slice of base.slices) {
    if (slicePaths.has(slice.path)) continue;
    merged.slices.push({
      ...slice,
      screen: { ...slice.screen, actors: [...slice.screen.actors], reads: [...slice.screen.reads], executes: [...slice.screen.executes] },
      commands: slice.commands.map((command) => ({ ...command, produces: [...command.produces] })),
      queries: slice.queries.map((query) => ({ ...query, fromEvents: [...query.fromEvents] })),
      gwt: slice.gwt.map((scenario) => ({
        ...scenario,
        given: [...scenario.given],
        when: [...scenario.when],
        then: [...scenario.then]
      }))
    });
    slicePaths.add(slice.path);
  }

  for (const event of base.events) {
    if (eventNames.has(event.name)) continue;
    merged.events.push({ ...event });
    eventNames.add(event.name);
  }
}

function sliceStatusChanges(base: EventModelProject, target: EventModelProject): SliceStatusChange[] | undefined {
  if (!base.sliceStatuses && !target.sliceStatuses) return undefined;
  const previous = new Map(base.slices.map((slice) => [slice.path, slice]));
  return target.slices.flatMap((slice) => {
    const before = previous.get(slice.path);
    if (!before || before.status === slice.status) return [];
    return [{
      path: slice.path,
      title: slice.title,
      before: sliceState(base.sliceStatuses ?? target.sliceStatuses!, before.status).name,
      after: sliceState(target.sliceStatuses ?? base.sliceStatuses!, slice.status).name
    }];
  });
}

export function diffEventModelProjects(base: EventModelProject, target: EventModelProject, labels: { base?: string; target?: string } = {}): GraphDiffResult {
  base = withCurrentStoryNames(base, target);
  const merged = cloneProject(target);
  const existingNodeIds = new Set(merged.nodes.map((node) => node.id));
  const existingEdgeIds = new Set(merged.edges.map((edge) => edge.id));
  // Only events are global. Slice-local names can repeat, so keep their source and
  // occurrence separate when matching nodes and edge endpoints. The file identifies a Slice,
  // and a Story without an ID, not its name: matched by name, a renamed one would be two in one place.
  const diffKeys = (project: EventModelProject) => {
    const occurrences = new Map<string, number>();
    return new Map(project.nodes.map((node) => {
      if (node.type === "event") return [node.id, nodeKey(node)];
      if (node.type === "story") return [node.id, stableJson({ type: "story", story: node.storyId ?? node.sourcePath ?? node.label })];
      const { slice: title, ...selector } = selectorForNode(node);
      const key = stableJson({ type: semanticNodeType(node), selector, slice: node.sourcePath ?? title });
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      return [node.id, `${key}:${occurrence}`];
    }));
  };
  const baseNodeKeysById = diffKeys(base);
  const targetNodeKeysById = diffKeys(target);
  const baseNodesByKey = new Map(base.nodes.map((node) => [baseNodeKeysById.get(node.id)!, node]));
  const targetNodesByKey = new Map(target.nodes.map((node) => [targetNodeKeysById.get(node.id)!, node]));
  const nodeStatus: Record<string, GraphDiffStatus> = {};
  const previousGwtNodes: Record<string, GraphNode> = {};
  const previousNodes: Record<string, GraphNode> = {};
  const previousEdges: Record<string, GraphEdge> = {};
  const mergedNodeIdByBaseId = new Map<string, string>();

  mergeRemovedModelContainers(merged, base);

  const baseConnections = writtenConnections(base.nodes, base.edges);
  const targetConnections = writtenConnections(target.nodes, target.edges);

  for (const targetNode of target.nodes) {
    const key = targetNodeKeysById.get(targetNode.id)!;
    const baseNode = baseNodesByKey.get(key);
    if (!baseNode) {
      nodeStatus[targetNode.id] = "added";
      continue;
    }
    nodeStatus[targetNode.id] = changedNodeKeys(baseNode, targetNode).length === 0 &&
      sameSet(baseConnections.get(baseNode.id), targetConnections.get(targetNode.id))
      ? "unchanged"
      : "changed";
    if (nodeStatus[targetNode.id] === "changed") {
      previousNodes[targetNode.id] = structuredClone(baseNode);
      if (targetNode.type === "gwt") previousGwtNodes[targetNode.id] = structuredClone(baseNode);
    }
  }

  for (const baseNode of base.nodes) {
    const key = baseNodeKeysById.get(baseNode.id)!;
    if (targetNodesByKey.has(key)) continue;
    const id = uniqueNodeId(existingNodeIds, baseNode.id);
    mergedNodeIdByBaseId.set(baseNode.id, id);
    merged.nodes.push({ ...structuredClone(baseNode), id });
    nodeStatus[id] = "removed";
    previousNodes[id] = structuredClone(baseNode);
  }

  const baseEdgesByKey = new Map(base.edges.map((edge) => [edgeKey(edge, baseNodeKeysById), edge]));
  const targetEdgesByKey = new Map(target.edges.map((edge) => [edgeKey(edge, targetNodeKeysById), edge]));
  const edgeStatus: Record<string, GraphDiffStatus> = {};

  for (const targetEdge of target.edges) {
    const key = edgeKey(targetEdge, targetNodeKeysById);
    const baseEdge = baseEdgesByKey.get(key);
    if (!baseEdge) {
      edgeStatus[targetEdge.id] = "added";
      continue;
    }
    edgeStatus[targetEdge.id] =
      stableJson(comparableEdge(baseEdge, baseNodeKeysById)) === stableJson(comparableEdge(targetEdge, targetNodeKeysById))
        ? "unchanged"
        : "changed";
    if (edgeStatus[targetEdge.id] === "changed") previousEdges[targetEdge.id] = structuredClone(baseEdge);
  }

  for (const baseEdge of base.edges) {
    const key = edgeKey(baseEdge, baseNodeKeysById);
    if (targetEdgesByKey.has(key)) continue;
    const source = mergedNodeIdByBaseId.get(baseEdge.source) ?? targetNodesByKey.get(baseNodeKeysById.get(baseEdge.source) ?? "")?.id ?? baseEdge.source;
    const targetId = mergedNodeIdByBaseId.get(baseEdge.target) ?? targetNodesByKey.get(baseNodeKeysById.get(baseEdge.target) ?? "")?.id ?? baseEdge.target;
    const id = uniqueEdgeId(existingEdgeIds, baseEdge.id);
    merged.edges.push({ ...baseEdge, id, source, target: targetId });
    edgeStatus[id] = "removed";
    previousEdges[id] = structuredClone(baseEdge);
  }

  const statusChanges = sliceStatusChanges(base, target);

  return {
    project: merged,
    diff: {
      ...(statusChanges ? { statusChanges } : {}),
      ...(base.sliceStatuses ? { previousStatusNames: Object.fromEntries(base.slices.map((slice) => [slice.path, sliceState(base.sliceStatuses!, slice.status).name])) } : {}),
      base: { label: labels.base ?? "base" },
      target: { label: labels.target ?? "target" },
      previousTimelines: base.timelines ? structuredClone(base.timelines) : [],
      timelinesChanged: stableJson(base.timelines ?? []) !== stableJson(target.timelines ?? []),
      modelChanges: modelChanges(base, target),
      previousGwtNodes,
      previousNodes,
      previousEdges,
      nodeStatus,
      edgeStatus,
      summary: {
        nodes: summarize(Object.values(nodeStatus)),
        edges: summarize(Object.values(edgeStatus))
      }
    }
  };
}
