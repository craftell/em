import { nodeStoryKey, projectTimeline, storyKey, timelineRanks, viewSliceKey } from "./timeline";
import { canvasMembership, stableStoryId, visibleDomainEdge, type EdgeVisibility } from "./canvasState";
import { actorVisibility, type ActorFilter } from "./actors";
import { MarkerType, type Edge, type Node, Position } from "@xyflow/react";
import { laneResolver, rowPolicy, type LaneView } from "./lanes";
import { CHIP_HEIGHT, CHIP_WIDTH, chipCards, countChanges, countStatus, eventFlows, OVERVIEW_STORY_WIDTH, type Chip, type CountedChange } from "./overview";
import { GWT_HEIGHT, NODE_HEIGHT, SLICE_HEADER_HEIGHT, STORY_HEADER_HEIGHT, STORY_Y, type ExternalMarker, type LaneBand, type LayoutCell, type LayoutSlice, type LayoutStory } from "./rows";
import type { EventModelProject, FieldFlow, GraphDiffStatus, ProjectNode, SliceStatusChange, TimelineModel } from "./types";

const STORY_X = 180;
const STORY_PADDING_X = 20;
const MIN_SLICE_WIDTH = 430;
const SLICE_GAP_X = 130;
const NODE_WIDTH = 178;
const GWT_WIDTH = 300;
const ROW_GAP_X = 18;
const MAIN_BAND_GAP_X = 48;
const SLICE_PADDING_X = 30;
const MIN_SLICE_HEIGHT = 390;

type NodeData = {
  projectNode: ProjectNode;
  selected: boolean;
  connected: boolean;
  actorRelated: boolean;
  sliceKey?: string;
  filteredBy?: "Actor" | "Diff";
  diffStatus?: GraphDiffStatus;
  /** The title a renamed Story or Slice has in the old version. */
  previousTitle?: string;
  scenarios?: ProjectNode[];
  selectedScenarioId?: string;
  storyId?: string;
  collapsed?: boolean;
  /** What the diff changed inside a collapsed Story. The Story's own change is its `diffStatus`. */
  insideChanges?: readonly CountedChange[];
  /** Slices inside a collapsed Story whose `status` the diff changed. A status is no node change, so it is counted apart. */
  insideStatusChanges?: number;
  statusChanged?: boolean;
  sliceCount?: number;
  chip?: Chip;
  summary?: boolean;
};

function edgeColor(kind: string): string {
  if (kind === "slice-screen" || kind === "story-slice") return "#cbd5e1";
  return "#64748b";
}

function diffEdgeColor(status?: GraphDiffStatus): string | undefined {
  if (status === "added") return "#15803d";
  if (status === "removed") return "#b91c1c";
  if (status === "changed") return "#b45309";
  return undefined;
}

function nodeDefaults(node: ProjectNode) {
  if (node.type === "event") {
    return {
      sourcePosition: Position.Right,
      targetPosition: Position.Left
    };
  }
  return {
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top
  };
}

function sliceIndex(project: EventModelProject): Map<string, number> {
  const byPath = new Map(project.slices.map((slice) => [slice.path, slice.title]));
  const indexes = new Map<string, number>();

  for (const story of project.stories) {
    story.slices.forEach((slicePath, index) => {
      const title = byPath.get(slicePath);
      if (title) indexes.set(title, index);
    });
  }

  return indexes;
}

type SliceMetrics = {
  width: number;
  queries: ProjectNode[];
  commands: ProjectNode[];
  events: ProjectNode[];
  gwts: ProjectNode[];
};

function rowWidth(count: number, nodeWidth: number): number {
  return count === 0 ? 0 : count * nodeWidth + (count - 1) * ROW_GAP_X;
}

function sliceNodes(project: EventModelProject, slice: EventModelProject["slices"][number], type: ProjectNode["type"]): ProjectNode[] {
  return project.nodes.filter((node) => node.type === type && (node.sourcePath ? node.sourcePath === slice.path : node.sliceTitle === slice.title) &&
    (slice.occurrenceId === undefined ? node.occurrenceId === undefined : node.occurrenceId === slice.occurrenceId));
}

function eventNodesForSlice(project: EventModelProject, nodeById: Map<string, ProjectNode>, slice: EventModelProject["slices"][number]): ProjectNode[] {
  const commands = new Set(sliceNodes(project, slice, "command").map((node) => node.id));
  const eventIds = new Set(
    project.edges
      .filter((edge) => edge.kind === "command-event" && commands.has(edge.source) && project.edges.find((candidate) => candidate.kind === "command-event" && candidate.target === edge.target)?.id === edge.id)
      .map((edge) => edge.target)
  );

  return [...eventIds].map((id) => nodeById.get(id)).filter((node): node is ProjectNode => Boolean(node));
}

function buildSliceMetrics(project: EventModelProject, nodeById: Map<string, ProjectNode>): Map<string, SliceMetrics> {
  return new Map(
    project.slices.map((slice) => {
      const key = viewSliceKey(slice);
      const queries = sliceNodes(project, slice, "query");
      const commands = sliceNodes(project, slice, "command");
      const events = eventNodesForSlice(project, nodeById, slice);
      const gwts = sliceNodes(project, slice, "gwt");
      const queryBandWidth = rowWidth(queries.length, NODE_WIDTH);
      const commandBandWidth = rowWidth(commands.length, NODE_WIDTH);
      const mainRowWidth = queryBandWidth + commandBandWidth + (queryBandWidth > 0 && commandBandWidth > 0 ? MAIN_BAND_GAP_X : 0);
      const eventRowWidth = rowWidth(events.length, NODE_WIDTH);
      const gwtRowWidth = gwts.length ? GWT_WIDTH : 0;
      const width = Math.max(MIN_SLICE_WIDTH, mainRowWidth + SLICE_PADDING_X * 2, eventRowWidth + SLICE_PADDING_X * 2, gwtRowWidth + SLICE_PADDING_X * 2);

      return [key, { width, queries, commands, events, gwts }];
    })
  );
}

function storyStages(project: EventModelProject, timeline: TimelineModel | undefined): (story: EventModelProject["stories"][number]) => number {
  if (timeline) {
    const ranks = timelineRanks(timeline);
    return (story) => ranks.get(storyKey(story)) ?? 0;
  }
  const order = new Map(project.stories.map((story, index) => [story, index]));
  return (story) => order.get(story)!;
}

function placeStories(project: EventModelProject, sliceMetrics: Map<string, SliceMetrics>, ownerBySlice: ReadonlyMap<string, string>, stageOf: (story: EventModelProject["stories"][number]) => number, collapsedStoryIds: ReadonlySet<string>, summarized: ReadonlySet<string>, drawnHeader: (storyId: string) => number | undefined): Map<string, LayoutStory> {
  const layouts = new Map<string, LayoutStory>();
  let nextX = STORY_X;
  const groups = new Map<number, typeof project.stories>();
  for (const story of project.stories) {
    const stage = stageOf(story);
    const group = groups.get(stage) ?? [];
    group.push(story);
    groups.set(stage, group);
  }
  for (const stage of [...groups.keys()].sort((a, b) => a - b)) {
    let maxWidth = 0;
    for (const story of groups.get(stage)!) {
      const id = stableStoryId(story);
      const collapsed = collapsedStoryIds.has(id);
      const widths = project.slices.filter((slice) => ownerBySlice.get(viewSliceKey(slice)) === id).map((slice) => sliceMetrics.get(viewSliceKey(slice))!.width);
      const summary = summarized.has(id);
      const width = summary ? OVERVIEW_STORY_WIDTH : collapsed ? MIN_SLICE_WIDTH : Math.max(widths.reduce((sum, value) => sum + value, 0) + Math.max(widths.length - 1, 0) * SLICE_GAP_X, MIN_SLICE_WIDTH);
      layouts.set(id, { id, x: nextX, width, headerHeight: Math.max(STORY_HEADER_HEIGHT, drawnHeader(id) ?? 0), collapsed, summary });
      maxWidth = Math.max(maxWidth, width);
    }
    nextX += maxWidth + SLICE_GAP_X;
  }
  return layouts;
}

export type DrawnExternalMarker = ExternalMarker & { readonly y: number; readonly processorX: number; readonly processorY: number };

/** A Story's header changes height when it collapses. Keeping both heights lets Back lay out the open Stories before they are drawn again. */
export const headerKey = (nodeId: string, collapsed = false) => collapsed ? `${nodeId}:collapsed` : nodeId;

export type VisibilityScope = "story" | "neighborhood" | "all";
export type EdgeDetail = "essential" | "normal" | "verbose";

function edgeKindsForDetail(detail: EdgeDetail): Set<string> {
  if (detail === "essential") return new Set(["command-event", "event-query"]);
  if (detail === "normal") return new Set(["query-screen", "screen-command", "command-event", "event-query"]);
  return new Set(["story-slice", "slice-screen", "query-screen", "screen-command", "command-event", "event-query"]);
}

function visibleStoryNames(project: EventModelProject, focusedStory?: string, scope: VisibilityScope = "all"): Set<string> {
  if (!focusedStory || scope === "all") return new Set(project.stories.map(storyKey));
  if (scope === "story") return new Set([focusedStory]);

  const visible = new Set([focusedStory]);
  const focusedNodeIds = new Set(project.nodes.filter((node) => nodeStoryKey(node) === focusedStory).map((node) => node.id));
  const connectedEventIds = new Set(
    project.edges
      .filter((edge) => focusedNodeIds.has(edge.source) || focusedNodeIds.has(edge.target))
      .flatMap((edge) => [edge.source, edge.target])
      .filter((id) => project.nodes.find((node) => node.id === id)?.type === "event")
  );

  for (const edge of project.edges) {
    if (!connectedEventIds.has(edge.source) && !connectedEventIds.has(edge.target)) continue;
    const source = project.nodes.find((node) => node.id === edge.source);
    const target = project.nodes.find((node) => node.id === edge.target);
    if (source && nodeStoryKey(source)) visible.add(nodeStoryKey(source)!);
    if (target && nodeStoryKey(target)) visible.add(nodeStoryKey(target)!);
  }

  return visible;
}

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type Side = "top" | "right" | "bottom" | "left";
type RouteKind = "semantic" | "same-slice-read" | "event-read";

function semanticSides(edgeKind: string): { sourceSide: Side; targetSide: Side } {
  if (edgeKind === "event-query") return { sourceSide: "top", targetSide: "bottom" };
  if (edgeKind === "query-screen") return { sourceSide: "top", targetSide: "bottom" };
  if (edgeKind === "screen-command") return { sourceSide: "bottom", targetSide: "top" };
  if (edgeKind === "command-event") return { sourceSide: "bottom", targetSide: "top" };
  if (edgeKind === "slice-screen") return { sourceSide: "bottom", targetSide: "top" };
  return { sourceSide: "right", targetSide: "left" };
}

function routedSides(
  edgeKind: string,
  source?: ProjectNode,
  target?: ProjectNode,
  sourceRect?: Rect,
  targetRect?: Rect,
  sameSlice?: boolean,
  sameStory?: boolean
): { sourceSide: Side; targetSide: Side; route: RouteKind } {
  const semantic = semanticSides(edgeKind);
  const isSameSlice = sameSlice ?? Boolean(source?.sliceTitle && source.sliceTitle === target?.sliceTitle);
  if (edgeKind === "event-query" && isSameSlice) {
    return { ...semantic, route: "same-slice-read" };
  }

  const isCrossSliceEventRead = edgeKind === "event-query" && !isSameSlice;
  if (!isCrossSliceEventRead || !sourceRect || !targetRect) return { ...semantic, route: "semantic" };

  const sourceCenterX = sourceRect.x + sourceRect.width / 2;
  const sourceCenterY = sourceRect.y + sourceRect.height / 2;
  const targetCenterX = targetRect.x + targetRect.width / 2;
  const targetCenterY = targetRect.y + targetRect.height / 2;
  const isSameStory = sameStory ?? Boolean(source && target && nodeStoryKey(source) && nodeStoryKey(source) === nodeStoryKey(target));

  return {
    sourceSide: isSameStory || targetCenterY >= sourceCenterY ? "bottom" : "top",
    targetSide: targetCenterX >= sourceCenterX ? "left" : "right",
    route: "event-read"
  };
}

export function toFlow(
  project: EventModelProject,
  selectedId?: string,
  options: {
    timelineId?: string;
    scope?: VisibilityScope;
    focusedStory?: string;
    edgeDetail?: EdgeDetail;
    edgeVisibility?: EdgeVisibility;
    collapsedStoryIds?: ReadonlySet<string>;
    focusedEdgeIds?: Set<string>;
    focusCanonicalEdges?: boolean;
    edgeFieldFlows?: Map<string, FieldFlow>;
    selectedFieldName?: string;
    onSelectField?: (fieldName: string) => void;
    diffNodeStatus?: Record<string, GraphDiffStatus>;
    diffEdgeStatus?: Record<string, GraphDiffStatus>;
    diffFilter?: "all" | "added" | "removed" | "changed";
    actorFilter?: ActorFilter;
    previousNodes?: Record<string, ProjectNode>;
    statusChanges?: readonly SliceStatusChange[];
    screenHeights?: ReadonlyMap<string, number>;
    /** Drawn header heights by the `headerKey` of a Story or Slice node. */
    headerHeights?: ReadonlyMap<string, number>;
    extraScreenHeight?: (node: ProjectNode) => number;
    laneView?: LaneView;
    selectedOccurrenceId?: string;
  } = {}
): { nodes: Node<NodeData>[]; edges: Edge[]; bands: readonly LaneBand[]; externalMarkers: readonly DrawnExternalMarker[]; counts: { stories: number; slices: number; events: number }; occurrences: number } {
  const timeline = project.timelines?.find((item) => item.id === options.timelineId);
  project = projectTimeline(project, timeline);
  const selectedViewId = options.selectedOccurrenceId
    ? project.nodes.find((node) => node.canonicalId === selectedId && node.occurrenceId === options.selectedOccurrenceId)?.id
    : selectedId;
  const originalNodes = new Map(project.nodes.map((node) => [node.id, node]));
  project = {
    ...project,
    nodes: project.nodes.map((node) => {
      if (node.type !== "event") return node;
      const producerEdge = project.edges.find((edge) => edge.kind === "command-event" && edge.target === node.id);
      return { ...node, storyName: producerEdge ? originalNodes.get(producerEdge.source)?.storyName : timeline ? undefined : node.storyName, storyId: producerEdge ? originalNodes.get(producerEdge.source)?.storyId : timeline ? undefined : node.storyId };
    })
  };
  const membership = canvasMembership(project, Boolean(timeline));
  const actorFilter = options.actorFilter ?? { actorIds: [], includeUnassigned: false };
  const actorView = actorVisibility(project, actorFilter, options.previousNodes);
  const actorFiltered = actorFilter.actorIds.length > 0 || actorFilter.includeUnassigned;
  const collapsedStoryIds = options.collapsedStoryIds ?? new Set<string>();
  const visibleStories = visibleStoryNames(project, options.focusedStory, options.scope ?? "all");
  const baseVisibleIds = new Set<string>();
  const insideCollapsed = new Map<string, ProjectNode[]>();
  const statusChangePaths = new Set(options.statusChanges?.map((change) => change.path));
  const scenariosByNode = new Map<string, ProjectNode[]>();
  const passesDiff = (id: string) => !options.diffFilter || options.diffFilter === "all" || options.diffNodeStatus?.[id] === options.diffFilter;
  for (const node of project.nodes) {
    const scenarios = node.type === "gwt" ? project.nodes.filter((candidate) => {
      if (candidate.type !== "gwt" || !actorView.nodeIds.has(candidate.id) || !passesDiff(candidate.id)) return false;
      const sameSlice = node.sourcePath ? candidate.sourcePath === node.sourcePath : candidate.sliceTitle === node.sliceTitle;
      const candidateStory = nodeStoryKey(candidate);
      return sameSlice && candidate.occurrenceId === node.occurrenceId && (!candidateStory || visibleStories.has(candidateStory));
    }) : undefined;
    if (scenarios) scenariosByNode.set(node.id, scenarios);
    const story = membership.storyByNode.get(node.id);
    if (!actorView.nodeIds.has(node.id) || (story && !visibleStories.has(story)) || !passesDiff(node.id)) continue;
    const storyId = membership.stableStoryByNode.get(node.id);
    if (node.type !== "story" && storyId && collapsedStoryIds.has(storyId)) {
      const inside = insideCollapsed.get(storyId);
      if (inside) inside.push(node);
      else insideCollapsed.set(storyId, [node]);
    }
    // One card draws all scenarios of a Slice, so only the first is on the canvas.
    if (scenarios && scenarios[0]?.id !== node.id) continue;
    baseVisibleIds.add(node.id);
  }
  const visibleSlicePaths = new Set(project.nodes.filter((node) => node.type === "slice" && actorView.nodeIds.has(node.id)).map((node) => membership.sliceByNode.get(node.id)));
  const layoutNodes = actorFiltered ? project.nodes.filter((node) => {
    const storyId = membership.stableStoryByNode.get(node.id);
    return actorView.nodeIds.has(node.id) || (node.type === "story" && storyId && insideCollapsed.has(storyId));
  }) : project.nodes;
  const layoutStoryIds = new Set(layoutNodes.filter((node) => node.type === "story").map((node) => membership.stableStoryByNode.get(node.id)));
  const layoutProject = actorFiltered ? {
    ...project,
    stories: project.stories.filter((story) => layoutStoryIds.has(stableStoryId(story))),
    slices: project.slices.filter((slice) => visibleSlicePaths.has(viewSliceKey(slice))),
    nodes: layoutNodes,
    edges: project.edges.filter((edge) => actorView.nodeIds.has(edge.source) && actorView.nodeIds.has(edge.target))
  } : project;
  const nodeById = new Map(project.nodes.map((node) => [node.id, node]));
  const layoutNodesById = new Map(layoutProject.nodes.map((node) => [node.id, node]));
  const sliceMetrics = buildSliceMetrics(layoutProject, layoutNodesById);
  const existingSlicePaths = new Set(project.slices.map((slice) => slice.path));
  const sliceCounts = new Map(project.stories.map((story) => [
    stableStoryId(story), new Set(story.slices.filter((path) => existingSlicePaths.has(path))).size
  ]));
  const storyNodeIds = new Map<string, string>();
  for (const node of project.nodes) {
    const storyId = membership.stableStoryByNode.get(node.id);
    if (node.type === "story" && storyId) storyNodeIds.set(storyId, node.id);
  }
  const sliceKey = (node?: ProjectNode) => node?.occurrenceId && node.sourcePath ? viewSliceKey({ occurrenceId: node.occurrenceId, path: node.sourcePath }) : node?.sourcePath ?? project.slices.find((slice) => slice.title === (node?.sliceTitle ?? node?.label))?.path ?? "";
  const laneView = options.laneView ?? "expanded";
  const summarized = laneView === "expanded" ? collapsedStoryIds : new Set<string>();
  const overview = summarized.size > 0 && layoutProject.stories.every((story) => summarized.has(stableStoryId(story)));
  const storyLayouts = placeStories(layoutProject, sliceMetrics, membership.stableStoryBySlice, storyStages(layoutProject, timeline), collapsedStoryIds, summarized,
    (id) => options.headerHeights?.get(headerKey(storyNodeIds.get(id) ?? "", collapsedStoryIds.has(id))));
  const positions = new Map<string, { x: number; y: number }>();
  const rects = new Map<string, Rect>();
  const connectedIds = new Set<string>();
  const visibleEdgeKinds = edgeKindsForDetail(options.edgeDetail ?? "normal");

  if (selectedViewId) {
    connectedIds.add(selectedViewId);
    for (const edge of project.edges) {
      if (edge.source === selectedViewId) {
        connectedIds.add(edge.target);
      }
      if (edge.target === selectedViewId) {
        connectedIds.add(edge.source);
      }
    }
  }

  const sliceX = new Map<string, number>();
  const placeRow = (row: EventModelProject["slices"], startX: number) => {
    let nextX = startX;
    for (const key of row.map(viewSliceKey)) {
      sliceX.set(key, nextX);
      nextX += sliceMetrics.get(key)!.width + SLICE_GAP_X;
    }
  };
  for (const story of layoutProject.stories) {
    const storyId = stableStoryId(story);
    // A diff keeps a deleted Slice in its Story, which no longer lists it, so it goes last.
    const rank = ({ path }: { path: string }) => story.slices.includes(path) ? story.slices.indexOf(path) : story.slices.length;
    const members = layoutProject.slices.filter((slice) => membership.stableStoryBySlice.get(viewSliceKey(slice)) === storyId);
    placeRow(members.sort((a, b) => rank(a) - rank(b)), storyLayouts.get(storyId)!.x);
  }
  const sliceNodeIds = new Map(layoutProject.nodes.filter((node) => node.type === "slice").map((node) => [sliceKey(node), node.id]));
  const slices: LayoutSlice[] = layoutProject.slices.map((slice) => {
    const key = viewSliceKey(slice);
    const storyId = membership.stableStoryBySlice.get(key);
    const drawnHeader = storyId && collapsedStoryIds.has(storyId) ? 0 : options.headerHeights?.get(sliceNodeIds.get(key) ?? "") ?? 0;
    return { key, path: slice.path, storyId, x: sliceX.get(key) ?? STORY_X, width: sliceMetrics.get(key)!.width, headerHeight: Math.max(SLICE_HEADER_HEIGHT, drawnHeader) };
  });
  const sliceByKey = new Map(slices.map((slice) => [slice.key, slice]));

  const cells: LayoutCell[] = [];
  const placed = new Set<string>();
  const addCell = (members: ProjectNode[], x: number, origin: LayoutCell["origin"], key?: string) => {
    const [node] = members;
    const storyId = membership.stableStoryByNode.get(node.id);
    const minHeight = NODE_HEIGHT + (node.type === "screen" ? options.extraScreenHeight?.(node) ?? 0 : 0);
    cells.push({
      ids: members.map((member) => member.id) as [string, ...string[]], node, sliceKey: key, origin, x,
      hidden: Boolean(storyId && collapsedStoryIds.has(storyId)),
      width: node.type === "gwt" ? GWT_WIDTH : NODE_WIDTH,
      height: node.type === "gwt" ? GWT_HEIGHT : Math.max(minHeight, options.screenHeights?.get(node.id) ?? minHeight)
    });
    for (const member of members) placed.add(member.id);
  };
  const addRow = (members: ProjectNode[], startX: number, key: string) =>
    members.forEach((node, index) => addCell([node], startX + index * (NODE_WIDTH + ROW_GAP_X), "slice", key));
  for (const node of layoutProject.nodes) {
    if (node.type !== "screen" && node.type !== "processor") continue;
    const slice = sliceByKey.get(sliceKey(node));
    addCell([node], (slice?.x ?? STORY_X) + ((slice?.width ?? MIN_SLICE_WIDTH) - NODE_WIDTH) / 2, slice ? "slice" : "unplaced", slice?.key);
  }
  for (const slice of slices) {
    const key = slice.key;
    const { queries, commands, events, gwts } = sliceMetrics.get(key)!;
    const queryWidth = rowWidth(queries.length, NODE_WIDTH);
    const commandWidth = rowWidth(commands.length, NODE_WIDTH);
    const gap = queryWidth > 0 && commandWidth > 0 ? MAIN_BAND_GAP_X : 0;
    const mainX = slice.x + (slice.width - queryWidth - commandWidth - gap) / 2;
    addRow(queries, mainX, key);
    addRow(commands, mainX + queryWidth + gap, key);
    addRow(events, slice.x + (slice.width - rowWidth(events.length, NODE_WIDTH)) / 2, key);
    if (gwts.length) addCell(gwts, slice.x + (slice.width - GWT_WIDTH) / 2, "slice", key);
  }
  for (const event of layoutProject.nodes.filter((node) => node.type === "event" && !placed.has(node.id))) {
    const producerEdge = layoutProject.edges.find((edge) => edge.kind === "command-event" && edge.target === event.id);
    const producer = producerEdge ? layoutNodesById.get(producerEdge.source) : undefined;
    if ((timeline || actorFiltered || overview) && !producer) {
      addCell([event], STORY_X - NODE_WIDTH - SLICE_GAP_X, "boundary");
      continue;
    }
    const slice = sliceByKey.get(sliceKey(producer));
    addCell([event], (slice?.x ?? STORY_X) + ((slice?.width ?? MIN_SLICE_WIDTH) - NODE_WIDTH) / 2, slice ? "slice" : "unplaced", slice?.key);
  }

  const chipByNode = new Map<string, Chip>();
  const chipOwner = new Map<string, string>();
  if (summarized.size > 0) {
    const storyOf = (node: ProjectNode) => membership.stableStoryByNode.get(node.id) ?? "";
    const chipped = layoutProject.nodes.filter((node) => baseVisibleIds.has(node.id) && (node.type === "event" || node.type === "screen") && summarized.has(storyOf(node)));
    const laneOf = laneResolver(project, "expanded", overview);
    const cellById = new Map(cells.flatMap((cell) => cell.ids.map((id) => [id, cell] as const)));
    const chips = chipCards(chipped, storyOf, (node) => laneOf(node).id, selectedViewId, options.diffNodeStatus).map(({ ids, chip }): LayoutCell => {
      const [first] = ids;
      const cell = cellById.get(first)!;
      const story = storyLayouts.get(storyOf(cell.node))!;
      chipByNode.set(first, chip);
      for (const id of ids) chipOwner.set(id, first);
      const x = story.x - STORY_PADDING_X + (story.width - CHIP_WIDTH) / 2;
      return { ids, chip, node: cell.node, sliceKey: cell.sliceKey, origin: cell.origin, x, width: CHIP_WIDTH, height: CHIP_HEIGHT, hidden: false };
    });
    cells.splice(0, cells.length, ...cells.filter((cell) => !cell.ids.some((id) => chipOwner.has(id))), ...chips);
  }

  const externalMarkers: ExternalMarker[] = [];
  const slicesByPath = new Map(project.slices.map((slice) => [slice.path, slice]));
  for (const cell of cells) {
    if (cell.node.type !== "processor" || !cell.sliceKey) continue;
    const slicePath = sliceByKey.get(cell.sliceKey)?.path ?? "";
    const declared = slicesByPath.get(slicePath)?.screen?.externalIO ?? [];
    const groups = new Map<string, typeof declared>();
    for (const entry of declared) {
      const key = JSON.stringify([entry.direction, entry.system]);
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
    for (const entries of groups.values()) {
      const { direction, system } = entries[0];
      const story = membership.storyByNode.get(cell.node.id);
      const filtered = Boolean(story && !visibleStories.has(story)) || Boolean(options.diffFilter && options.diffFilter !== "all" && options.diffNodeStatus?.[cell.node.id] !== options.diffFilter);
      externalMarkers.push({ processorId: cell.node.id, processorWidth: cell.width, processorHeight: options.screenHeights?.get(cell.node.id) ?? NODE_HEIGHT, sliceKey: cell.sliceKey, direction, system,
        signals: entries.map((entry) => entry.signal), x: cell.x + (direction === "in" ? -95 : 123),
        width: 150, height: 42, hidden: cell.hidden || filtered });
    }
  }
  const rows = rowPolicy(project, laneView, overview)({ stories: [...storyLayouts.values()], slices, cells, externalMarkers });
  for (const cell of cells) for (const id of cell.ids) positions.set(id, { x: cell.x, y: rows.cells.get(cell)! });
  for (const node of layoutProject.nodes) {
    if (node.type === "story") {
      const id = membership.stableStoryByNode.get(node.id) ?? "";
      positions.set(node.id, { x: (storyLayouts.get(id)?.x ?? STORY_X) - STORY_PADDING_X, y: rows.stories.get(id)?.y ?? STORY_Y });
    }
    if (node.type === "slice") {
      const key = sliceKey(node);
      positions.set(node.id, { x: sliceByKey.get(key)?.x ?? STORY_X, y: rows.slices.get(key)?.y ?? STORY_Y });
    }
  }

  const nodes = project.nodes.map((node) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 };
    const isContainer = node.type === "story" || node.type === "slice";
    const storyId = membership.stableStoryByNode.get(node.id);
    const story = storyLayouts.get(storyId ?? "");
    const width = node.type === "story" ? (story?.width ?? MIN_SLICE_WIDTH) + (story?.collapsed ? 0 : STORY_PADDING_X * 2) : sliceMetrics.get(sliceKey(node))?.width ?? MIN_SLICE_WIDTH;
    const height = node.type === "story" ? rows.stories.get(storyId ?? "")?.height ?? MIN_SLICE_HEIGHT : rows.slices.get(sliceKey(node))?.height ?? MIN_SLICE_HEIGHT;
    const chip = chipByNode.get(node.id);
    const nodeWidth = isContainer ? width : chip ? CHIP_WIDTH : node.type === "gwt" ? GWT_WIDTH : NODE_WIDTH;
    const nodeHeight = isContainer ? height : chip ? CHIP_HEIGHT : node.type === "gwt" ? GWT_HEIGHT : NODE_HEIGHT;

    rects.set(node.id, {
      x: position.x,
      y: position.y,
      width: nodeWidth,
      height: nodeHeight
    });

    const scenarios = scenariosByNode.get(node.id);
    const previous = isContainer ? options.previousNodes?.[node.id] : undefined;
    const collapsed = Boolean(storyId && collapsedStoryIds.has(storyId));
    const inside = node.type === "story" ? insideCollapsed.get(storyId ?? "") ?? [] : undefined;
    const baseVisible = baseVisibleIds.has(node.id);
    const visible = node.type === "story" ? baseVisible || Boolean(storyId && insideCollapsed.has(storyId))
      : chipOwner.has(node.id) ? Boolean(chip) : baseVisible && !collapsed;
    return {
      id: node.id,
      type: isContainer ? "groupNode" : "eventModelNode",
      position,
      initialWidth: isContainer || chip || node.type === "gwt" ? nodeWidth : undefined,
      initialHeight: isContainer || chip || node.type === "gwt" ? nodeHeight : undefined,
      selectable: true,
      draggable: false,
      data: {
        projectNode: node,
        storyId,
        sliceKey: membership.sliceByNode.get(node.id),
        filteredBy: !actorView.nodeIds.has(node.id) ? "Actor" as const : !passesDiff(node.id) ? "Diff" as const : undefined,
        collapsed: node.type === "story" ? collapsed : undefined,
        insideChanges: inside && countChanges(inside.map((item) => item.id), options.diffNodeStatus),
        insideStatusChanges: inside?.filter((item) => item.type === "slice" && statusChangePaths.has(item.sourcePath ?? "")).length,
        statusChanged: node.type === "slice" && statusChangePaths.has(node.sourcePath ?? ""),
        sliceCount: node.type === "story" ? sliceCounts.get(storyId ?? "") ?? 0 : undefined,
        summary: node.type === "story" && story?.summary || undefined,
        chip,
        scenarios,
        scenarioStatus: options.diffNodeStatus,
        selectedScenarioId: selectedViewId,
        selected: node.id === selectedViewId || Boolean(scenarios?.some((scenario) => scenario.id === selectedViewId)),
        connected: connectedIds.has(node.id),
        actorRelated: actorView.relatedNodeIds.has(node.id),
        diffStatus: chip?.kind === "more" ? countStatus(chip.changes) : options.diffNodeStatus?.[node.id],
        previousTitle: previous && previous.label !== node.label ? previous.label : undefined
      },
      hidden: !visible,
      style: isContainer
        ? { width, height, zIndex: node.type === "story" ? -20 : -10, opacity: actorView.relatedNodeIds.has(node.id) ? 0.72 : 1 }
        : { width: nodeWidth, height: chip || node.type === "gwt" ? nodeHeight : undefined, opacity: actorView.relatedNodeIds.has(node.id) ? 0.72 : 1 },
      ...nodeDefaults(node)
    };
  });

  const visibleNodeIds = new Set(nodes.filter((node) => !node.hidden).map((node) => node.id));
  const visibleExternalMarkers = externalMarkers.flatMap((marker) => {
    const processor = positions.get(marker.processorId);
    const y = rows.markers?.get(marker);
    return processor && visibleNodeIds.has(marker.processorId) && y !== undefined ? [{ ...marker, y, processorX: processor.x, processorY: processor.y }] : [];
  });
  const markersByProcessor = new Map<string, typeof visibleExternalMarkers>();
  for (const marker of visibleExternalMarkers) {
    const markers = markersByProcessor.get(marker.processorId) ?? [];
    markers.push(marker);
    markersByProcessor.set(marker.processorId, markers);
  }
  const endpoint = (id: string): string => {
    // Lines run between Events: a counted Event ends at its count, and an actor chip takes none.
    const owner = chipOwner.get(id);
    if (owner && nodeById.get(id)?.type === "event") return owner;
    const storyId = membership.stableStoryByNode.get(id);
    return storyId && collapsedStoryIds.has(storyId) ? storyNodeIds.get(storyId) ?? id : id;
  };
  const selected = selectedViewId ? nodeById.get(selectedViewId) : undefined;
  const summaryOf = (id: string): string | undefined => {
    const storyId = membership.stableStoryByNode.get(id);
    return storyId && summarized.has(storyId) ? storyId : undefined;
  };
  // With every Story collapsed, the lines also reach the Events outside a Story, which keep their cards.
  const flowEnd = (id: string): string | undefined => chipOwner.get(id) ?? (overview && baseVisibleIds.has(id) ? id : undefined);
  const flows = new Map((options.edgeVisibility === "intra-slice" ? [] : eventFlows(layoutProject.edges)).flatMap(([from, to]) => {
    const [source, target] = [flowEnd(from), flowEnd(to)];
    return source && target && source !== target ? [[JSON.stringify([source, target]), { source, target }] as const] : [];
  }));
  // A line into a Story's Event already says that Story reads it, so the read itself is not drawn twice.
  const flowedInto = new Set([...flows.values()].flatMap(({ source, target }) => summaryOf(target) ? [JSON.stringify([source, summaryOf(target)])] : []));
  const visibleEdges = project.edges
    .filter((edge) => visibleEdgeKinds.has(edge.kind))
    .filter((edge) => visibleDomainEdge(edge, options.edgeVisibility ?? "auto", selected, membership))
    .filter((edge) => baseVisibleIds.has(edge.source) && baseVisibleIds.has(edge.target))
    .filter((edge) => visibleNodeIds.has(endpoint(edge.source)) && visibleNodeIds.has(endpoint(edge.target)))
    .filter((edge) => endpoint(edge.source) !== endpoint(edge.target) || (endpoint(edge.source) === edge.source && endpoint(edge.target) === edge.target))
    .filter((edge) => !summaryOf(edge.source) || summaryOf(edge.source) !== summaryOf(edge.target))
    .filter((edge) => !(edge.kind === "event-query" && flowedInto.has(JSON.stringify([endpoint(edge.source), summaryOf(edge.target)]))));
  const edges: Edge[] = visibleEdges.map((edge) => {
    const source = endpoint(edge.source);
    const target = endpoint(edge.target);
    const proxy = source !== edge.source || target !== edge.target;
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    const active = Boolean((options.focusedEdgeIds?.has(edge.id) || (options.focusCanonicalEdges && options.focusedEdgeIds?.has(edge.canonicalId ?? edge.id))));
    const diffStatus = options.diffEdgeStatus?.[edge.id];
    const diffColor = diffEdgeColor(diffStatus);
    const sourceSlice = membership.sliceByNode.get(edge.source);
    const sourceStory = membership.stableStoryByNode.get(edge.source);
    const externalObstacles = [
      ...(markersByProcessor.get(edge.source) ?? []),
      ...(edge.target === edge.source ? [] : markersByProcessor.get(edge.target) ?? [])
    ];
    const { sourceSide, targetSide, route } = proxy
      ? { sourceSide: "right", targetSide: "left", route: "event-read" }
      : routedSides(
        edge.kind, sourceNode, targetNode, rects.get(source), rects.get(target),
        Boolean(sourceSlice && sourceSlice === membership.sliceByNode.get(edge.target)),
        Boolean(sourceStory && sourceStory === membership.stableStoryByNode.get(edge.target))
      );

    return {
      id: edge.id,
      source,
      target,
      type: "eventModelEdge",
      sourceHandle: `${sourceSide}-source`,
      targetHandle: `${targetSide}-target`,
      data: {
        kind: edge.kind,
        sourceNodeId: edge.source,
        targetNodeId: edge.target,
        proxy,
        route,
        active,
        diffStatus,
        fieldFlow: options.edgeFieldFlows?.get(edge.canonicalId ?? edge.id),
        selectedFieldName: options.selectedFieldName,
        onSelectField: options.onSelectField,
        ...(externalObstacles.length ? { externalObstacles } : {})
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: active ? "#111827" : diffColor ?? edgeColor(edge.kind) },
      label: options.edgeDetail === "verbose" ? edge.label : undefined,
      className: `edge ${active ? "edge-active" : ""} ${diffStatus ? `edge-diff-${diffStatus}` : ""}`,
      hidden: Boolean(options.diffFilter && options.diffFilter !== "all" && diffStatus !== options.diffFilter),
      animated: active
    };
  });

  for (const [key, { source, target }] of flows) {
    const a = rects.get(source)!, b = rects.get(target)!;
    const rightward = b.x + b.width / 2 > a.x + a.width / 2;
    const beside = a.x + a.width <= b.x || b.x + b.width <= a.x;
    // When one end stands above the other, the line bows out beside them, so it never runs behind either.
    const sourceSide = rightward ? "right" : "left";
    const targetSide = !beside ? sourceSide : rightward ? "left" : "right";
    const active = Boolean(selectedViewId && [source, target].includes(flowEnd(selectedViewId) ?? ""));
    edges.push({
      id: "flow:" + key, source, target, type: "eventModelEdge", sourceHandle: `${sourceSide}-source`, targetHandle: `${targetSide}-target`,
      data: { kind: "event-flow", route: "event-read", active },
      markerEnd: { type: MarkerType.ArrowClosed, color: active ? "#111827" : "#2563eb" },
      className: `edge event-flow ${active ? "edge-active" : ""}`, hidden: false, animated: active
    });
  }

  if (timeline && options.edgeVisibility !== "intra-slice") {
    const storyByOccurrence = new Map(project.nodes.filter((node) => node.type === "story" && visibleNodeIds.has(node.id)).map((node) => [node.occurrenceId, node.id]));
    const visibleOccurrence = new Set(project.nodes.filter((node) => node.type === "slice" && baseVisibleIds.has(node.id)).map((node) => node.occurrenceId));
    const nodesByOccurrence = new Map(project.nodes.filter((node) => node.occurrenceId && node.canonicalId).map((node) => [JSON.stringify([node.occurrenceId, node.canonicalId]), node.id]));
    const viewNode = (place: { occurrenceId: string; canonicalNodeId: string }) => nodesByOccurrence.get(JSON.stringify([place.occurrenceId, place.canonicalNodeId]));
    const branches = new Map<string, Edge>();
    for (const { occurrenceId } of timeline.steps) {
      if (!occurrenceId) continue;
      const links = project.sceneLinks?.[occurrenceId];
      if (!links) continue;
      links.outcomes.forEach(({ condition, to }, index) => {
        const source = storyByOccurrence.get(occurrenceId);
        const target = to.status === "resolved" ? storyByOccurrence.get(to.occurrenceId) : undefined;
        if (!source || !target || source === target || !visibleOccurrence.has(occurrenceId) || to.status !== "resolved" || !visibleOccurrence.has(to.occurrenceId)) return;
        const key = JSON.stringify([source, target]);
        const existing = branches.get(key);
        if (existing) existing.data = { ...existing.data, condition: `${existing.data?.condition}\n${condition}` };
        else branches.set(key, { id: JSON.stringify(["branch", occurrenceId, index]), source, target, type: "sceneBranchEdge", sourceHandle: "right-source", targetHandle: "left-target", data: { kind: "scene-branch", condition }, markerEnd: { type: MarkerType.ArrowClosed, color: "#7c3aed" }, className: "edge scene-branch", hidden: false, animated: false });
      });
      links.values.forEach(({ receiver, from }, index) => from.forEach((source, position) => {
        if (receiver.status === "broken" || source.status === "broken") return;
        const a = viewNode(source), b = viewNode(receiver);
        if (!a || !b || !visibleOccurrence.has(source.occurrenceId) || !visibleOccurrence.has(receiver.occurrenceId) || !baseVisibleIds.has(a) || !baseVisibleIds.has(b) || (options.edgeVisibility !== "all" && selectedViewId !== a && selectedViewId !== b)) return;
        const [start, end] = [endpoint(a), endpoint(b)];
        if (start === end || !visibleNodeIds.has(start) || !visibleNodeIds.has(end)) return;
        edges.push({ id: JSON.stringify(["value", occurrenceId, index, position]), source: start, target: end, type: "sceneBranchEdge", sourceHandle: "bottom-source", targetHandle: "bottom-target", data: { kind: "value-source", route: "event-read", condition: source.field, dashed: true }, markerEnd: { type: MarkerType.ArrowClosed, color: "#7c3aed" }, className: "edge value-source", hidden: false, animated: false });
      }));
    }
    edges.push(...branches.values());
  }

  const counts = { stories: 0, slices: 0, events: 0 };
  const sliceDefinitions = new Set<string>();
  let occurrences = 0;
  const eventDefinitions = new Set<string>();
  for (const node of nodes) {
    const type = node.data.projectNode.type;
    if (type === "story" && !node.hidden) counts.stories++;
    if (type === "slice" && baseVisibleIds.has(node.id)) {
      if (node.data.projectNode.sourcePath) sliceDefinitions.add(node.data.projectNode.sourcePath);
      if (node.data.projectNode.occurrenceId) occurrences++;
    }
    if (type === "event" && baseVisibleIds.has(node.id)) eventDefinitions.add(node.data.projectNode.canonicalId ?? node.id);
  }
  counts.slices = sliceDefinitions.size;
  counts.events = eventDefinitions.size;
  return { nodes, edges, bands: rows.bands, externalMarkers: visibleExternalMarkers, counts, occurrences };
}
