import { nodeStoryKey, projectTimeline, storyKey } from "./timeline";
import { canvasMembership, stableStoryId, visibleDomainEdge, type EdgeVisibility } from "./canvasState";
import { actorVisibility, type ActorFilter } from "./actors";
import { MarkerType, type Edge, type Node, Position } from "@xyflow/react";
import type { EventModelProject, FieldFlow, GraphDiffStatus, ProjectNode } from "./types";

import { STORY_X, STORY_Y, STORY_GAP_Y, MIN_SLICE_WIDTH, MIN_SLICE_HEIGHT, SLICE_GAP_X, NODE_WIDTH, NODE_HEIGHT, GWT_WIDTH, GWT_HEIGHT, ROW_GAP_X, MAIN_BAND_GAP_X, STORY_HEADER_HEIGHT, STORY_PADDING_BOTTOM, SCREEN_Y, MAIN_ROW_Y, EVENT_ROW_Y, GWT_ROW_Y, rowWidth, buildSliceMetrics, buildStoryLayouts, positionRow } from "./rows";

type NodeData = {
  projectNode: ProjectNode;
  selected: boolean;
  connected: boolean;
  actorRelated: boolean;
  diffStatus?: GraphDiffStatus;
  scenarios?: ProjectNode[];
  selectedScenarioId?: string;
  storyId?: string;
  collapsed?: boolean;
  sliceCount?: number;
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

function storyIndex(project: EventModelProject): Map<string, number> {
  return new Map(project.stories.map((story, index) => [stableStoryId(story), index]));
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
    edgeFieldFlows?: Map<string, FieldFlow>;
    selectedFieldName?: string;
    onSelectField?: (fieldName: string) => void;
    diffNodeStatus?: Record<string, GraphDiffStatus>;
    diffEdgeStatus?: Record<string, GraphDiffStatus>;
    diffFilter?: "all" | "added" | "removed" | "changed";
    actorFilter?: ActorFilter;
    previousNodes?: Record<string, ProjectNode>;
    screenHeights?: ReadonlyMap<string, number>;
  } = {}
): { nodes: Node<NodeData>[]; edges: Edge[]; counts: { stories: number; slices: number; events: number } } {
  const timeline = project.timelines?.find((item) => item.id === options.timelineId);
  project = projectTimeline(project, timeline);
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
  const visibleSlicePaths = new Set(project.nodes.filter((node) => node.type === "slice" && actorView.nodeIds.has(node.id)).map((node) => membership.sliceByNode.get(node.id)));
  const layoutProject = actorFiltered ? {
    ...project,
    stories: project.stories.filter((story) => project.nodes.some((node) => node.type === "story" && actorView.nodeIds.has(node.id) && membership.stableStoryByNode.get(node.id) === stableStoryId(story))),
    slices: project.slices.filter((slice) => visibleSlicePaths.has(slice.path)),
    nodes: project.nodes.filter((node) => actorView.nodeIds.has(node.id)),
    edges: project.edges.filter((edge) => actorView.nodeIds.has(edge.source) && actorView.nodeIds.has(edge.target))
  } : project;
  const storyIndexes = storyIndex(layoutProject);
  const nodeById = new Map(project.nodes.map((node) => [node.id, node]));
  const layoutNodesById = new Map(layoutProject.nodes.map((node) => [node.id, node]));
  const sliceMetrics = buildSliceMetrics(layoutProject, layoutNodesById, options.screenHeights ?? new Map());
  const existingSlicePaths = new Set(project.slices.map((slice) => slice.path));
  const sliceCounts = new Map(project.stories.map((story) => [
    stableStoryId(story), new Set(story.slices.filter((path) => existingSlicePaths.has(path))).size
  ]));
  const collapsedStoryIds = options.collapsedStoryIds ?? new Set<string>();
  const storyNodeIds = new Map<string, string>();
  for (const node of project.nodes) {
    const storyId = membership.stableStoryByNode.get(node.id);
    if (node.type === "story" && storyId) storyNodeIds.set(storyId, node.id);
  }
  const sliceKey = (node?: ProjectNode) => node?.sourcePath ?? project.slices.find((slice) => slice.title === (node?.sliceTitle ?? node?.label))?.path ?? "";
  const storyLayouts = buildStoryLayouts(layoutProject, sliceMetrics, membership.stableStoryBySlice, timeline, collapsedStoryIds);
  const positions = new Map<string, { x: number; y: number }>();
  const rects = new Map<string, Rect>();
  const sliceOrigins = new Map<string, { x: number; y: number }>();
  const connectedIds = new Set<string>();
  const visibleStories = visibleStoryNames(project, options.focusedStory, options.scope ?? "all");
  const visibleEdgeKinds = edgeKindsForDetail(options.edgeDetail ?? "normal");

  if (selectedId) {
    connectedIds.add(selectedId);
    for (const edge of project.edges) {
      if (edge.source === selectedId) {
        connectedIds.add(edge.target);
      }
      if (edge.target === selectedId) {
        connectedIds.add(edge.source);
      }
    }
  }

  const nextSliceXByStory = new Map<string, number>();
  for (const story of layoutProject.stories) {
    const storyId = stableStoryId(story);
    nextSliceXByStory.set(storyId, storyLayouts.get(storyId)?.x ?? STORY_X);
  }

  for (const story of layoutProject.stories) {
    const storyId = stableStoryId(story);
    for (const slicePath of new Set(story.slices)) {
      const slice = layoutProject.slices.find((candidate) => candidate.path === slicePath);
      if (!slice || membership.stableStoryBySlice.get(slice.path) !== storyId) continue;
      const storyLayout = storyLayouts.get(storyId) ?? { x: STORY_X, y: STORY_Y, width: MIN_SLICE_WIDTH, height: MIN_SLICE_HEIGHT };
      const sliceX = nextSliceXByStory.get(storyId) ?? STORY_X;
      sliceOrigins.set(slice.path, { x: sliceX, y: storyLayout.y + STORY_HEADER_HEIGHT });
      nextSliceXByStory.set(storyId, sliceX + (sliceMetrics.get(slice.path)?.width ?? MIN_SLICE_WIDTH) + SLICE_GAP_X);
    }
  }

  for (const slice of layoutProject.slices) {
    if (sliceOrigins.has(slice.path)) continue;
    const storyId = membership.stableStoryBySlice.get(slice.path) ?? "";
    const storyY = storyLayouts.get(storyId)?.y ?? STORY_Y + (storyIndexes.get(storyId) ?? 0) * (MIN_SLICE_HEIGHT + STORY_HEADER_HEIGHT + STORY_PADDING_BOTTOM + STORY_GAP_Y);
    const sliceX = STORY_X;
    sliceOrigins.set(slice.path, { x: sliceX, y: storyY + STORY_HEADER_HEIGHT });
  }

  for (const node of layoutProject.nodes) {
    if (node.type === "story") {
      const layout = storyLayouts.get(membership.stableStoryByNode.get(node.id) ?? "");
      positions.set(node.id, { x: (layout?.x ?? STORY_X) - 20, y: layout?.y ?? STORY_Y });
    }
    if (node.type === "slice") {
      const origin = sliceOrigins.get(sliceKey(node)) ?? { x: STORY_X, y: STORY_Y };
      positions.set(node.id, origin);
    }
    if (node.type === "screen" || node.type === "processor") {
      const origin = sliceOrigins.get(sliceKey(node)) ?? { x: STORY_X, y: STORY_Y };
      const metrics = sliceMetrics.get(sliceKey(node));
      const sliceWidth = metrics?.width ?? MIN_SLICE_WIDTH;
      positions.set(node.id, { x: origin.x + (sliceWidth - NODE_WIDTH) / 2, y: origin.y + SCREEN_Y });
    }
  }

  for (const slice of layoutProject.slices) {
    const origin = sliceOrigins.get(slice.path) ?? { x: STORY_X, y: STORY_Y };
    const metrics = sliceMetrics.get(slice.path);
    const sliceWidth = metrics?.width ?? MIN_SLICE_WIDTH;
    if (!metrics) continue;

    const queryBandWidth = rowWidth(metrics.queryIds.length, NODE_WIDTH);
    const commandBandWidth = rowWidth(metrics.commandIds.length, NODE_WIDTH);
    const mainRowWidth = queryBandWidth + commandBandWidth + (queryBandWidth > 0 && commandBandWidth > 0 ? MAIN_BAND_GAP_X : 0);
    let currentX = origin.x + (sliceWidth - mainRowWidth) / 2;

    metrics.queryIds.forEach((id, index) => {
      positions.set(id, { x: currentX + index * (NODE_WIDTH + ROW_GAP_X), y: origin.y + MAIN_ROW_Y + metrics.screenOffset });
    });
    if (queryBandWidth > 0) currentX += queryBandWidth + (commandBandWidth > 0 ? MAIN_BAND_GAP_X : 0);
    metrics.commandIds.forEach((id, index) => {
      positions.set(id, { x: currentX + index * (NODE_WIDTH + ROW_GAP_X), y: origin.y + MAIN_ROW_Y + metrics.screenOffset });
    });

    positionRow(metrics.eventIds, positions, origin, sliceWidth, EVENT_ROW_Y + metrics.screenOffset, NODE_WIDTH);
    for (const id of metrics.gwtIds) {
      positions.set(id, { x: origin.x + (sliceWidth - GWT_WIDTH) / 2, y: origin.y + GWT_ROW_Y + metrics.screenOffset });
    }
  }

  let boundaryEventIndex = 0;
  for (const event of layoutProject.nodes.filter((node) => node.type === "event")) {
    const producerEdge = layoutProject.edges.find((edge) => edge.kind === "command-event" && edge.target === event.id);
    const producer = producerEdge ? layoutNodesById.get(producerEdge.source) : undefined;
    if (!positions.has(event.id)) {
      if ((timeline || actorFiltered) && !producer) {
        positions.set(event.id, { x: STORY_X - NODE_WIDTH - SLICE_GAP_X, y: STORY_Y + boundaryEventIndex++ * (NODE_HEIGHT + ROW_GAP_X) });
        continue;
      }
      const origin = sliceOrigins.get(sliceKey(producer)) ?? { x: STORY_X, y: STORY_Y };
      const metrics = sliceMetrics.get(sliceKey(producer));
      positions.set(event.id, { x: origin.x + ((metrics?.width ?? MIN_SLICE_WIDTH) - NODE_WIDTH) / 2, y: origin.y + EVENT_ROW_Y + (metrics?.screenOffset ?? 0) });
    }
  }

  const baseVisibleIds = new Set<string>();
  const nodes = project.nodes.map((node) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 };
    const isContainer = node.type === "story" || node.type === "slice";
    const storyId = membership.stableStoryByNode.get(node.id);
    const width = node.type === "story" ? storyLayouts.get(storyId ?? "")?.width ?? MIN_SLICE_WIDTH : sliceMetrics.get(sliceKey(node))?.width ?? MIN_SLICE_WIDTH;
    const height = node.type === "story" ? storyLayouts.get(storyId ?? "")?.height ?? MIN_SLICE_HEIGHT : sliceMetrics.get(sliceKey(node))?.height ?? MIN_SLICE_HEIGHT;
    const nodeWidth = isContainer ? width : node.type === "gwt" ? GWT_WIDTH : NODE_WIDTH;
    const nodeHeight = isContainer ? height : node.type === "gwt" ? GWT_HEIGHT : NODE_HEIGHT;

    rects.set(node.id, {
      x: position.x,
      y: position.y,
      width: nodeWidth,
      height: nodeHeight
    });

    const scenarios = node.type === "gwt" ? project.nodes.filter((candidate) => candidate.type === "gwt" && (node.sourcePath ? candidate.sourcePath === node.sourcePath : candidate.sliceTitle === node.sliceTitle)).filter((candidate) => actorView.nodeIds.has(candidate.id) && (!nodeStoryKey(candidate) || visibleStories.has(nodeStoryKey(candidate)!))).filter((candidate) => !options.diffFilter || options.diffFilter === "all" || options.diffNodeStatus?.[candidate.id] === options.diffFilter) : undefined;
    const collapsed = Boolean(storyId && collapsedStoryIds.has(storyId));
    const baseHidden = !actorView.nodeIds.has(node.id) || Boolean(scenarios && scenarios[0]?.id !== node.id) ||
      Boolean(membership.storyByNode.get(node.id) && !visibleStories.has(membership.storyByNode.get(node.id)!)) ||
      Boolean(!scenarios && options.diffFilter && options.diffFilter !== "all" && options.diffNodeStatus?.[node.id] !== options.diffFilter);
    if (!baseHidden) baseVisibleIds.add(node.id);
    return {
      id: node.id,
      type: isContainer ? "groupNode" : "eventModelNode",
      position,
      initialWidth: isContainer || node.type === "gwt" ? nodeWidth : undefined,
      initialHeight: isContainer || node.type === "gwt" ? nodeHeight : undefined,
      selectable: true,
      draggable: false,
      data: {
        projectNode: node,
        storyId,
        collapsed: node.type === "story" ? collapsed : undefined,
        sliceCount: node.type === "story" ? sliceCounts.get(storyId ?? "") ?? 0 : undefined,
        scenarios,
        scenarioStatus: options.diffNodeStatus,
        selectedScenarioId: selectedId,
        selected: node.id === selectedId || Boolean(scenarios?.some((scenario) => scenario.id === selectedId)),
        connected: connectedIds.has(node.id),
        actorRelated: actorView.relatedNodeIds.has(node.id),
        diffStatus: options.diffNodeStatus?.[node.id]
      },
      hidden: baseHidden || (node.type !== "story" && collapsed),
      style: isContainer
        ? { width, height, zIndex: node.type === "story" ? -20 : -10, opacity: actorView.relatedNodeIds.has(node.id) ? 0.72 : 1 }
        : { width: nodeWidth, height: node.type === "gwt" ? GWT_HEIGHT : undefined, opacity: actorView.relatedNodeIds.has(node.id) ? 0.72 : 1 },
      ...nodeDefaults(node)
    };
  });

  // A collapsed container remains available when its filtered contents match.
  for (const node of nodes) {
    if (node.data.projectNode.type !== "story" || !node.data.collapsed) continue;
    if (project.nodes.some((member) => member.type !== "story" && baseVisibleIds.has(member.id) &&
      membership.stableStoryByNode.get(member.id) === node.data.storyId)) node.hidden = false;
  }
  const visibleNodeIds = new Set(nodes.filter((node) => !node.hidden).map((node) => node.id));
  const endpoint = (id: string): string => {
    const storyId = membership.stableStoryByNode.get(id);
    return storyId && collapsedStoryIds.has(storyId) ? storyNodeIds.get(storyId) ?? id : id;
  };
  const selected = selectedId ? nodeById.get(selectedId) : undefined;
  const visibleEdges = project.edges
    .filter((edge) => visibleEdgeKinds.has(edge.kind))
    .filter((edge) => visibleDomainEdge(edge, options.edgeVisibility ?? "auto", selected, membership))
    .filter((edge) => baseVisibleIds.has(edge.source) && baseVisibleIds.has(edge.target))
    .filter((edge) => visibleNodeIds.has(endpoint(edge.source)) && visibleNodeIds.has(endpoint(edge.target)))
    .filter((edge) => endpoint(edge.source) !== endpoint(edge.target) || (endpoint(edge.source) === edge.source && endpoint(edge.target) === edge.target));
  const edges = visibleEdges.map((edge) => {
    const source = endpoint(edge.source);
    const target = endpoint(edge.target);
    const proxy = source !== edge.source || target !== edge.target;
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    const active = Boolean(options.focusedEdgeIds?.has(edge.id));
    const diffStatus = options.diffEdgeStatus?.[edge.id];
    const diffColor = diffEdgeColor(diffStatus);
    const sourceSlice = membership.sliceByNode.get(edge.source);
    const sourceStory = membership.stableStoryByNode.get(edge.source);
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
        fieldFlow: options.edgeFieldFlows?.get(edge.id),
        selectedFieldName: options.selectedFieldName,
        onSelectField: options.onSelectField
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: active ? "#111827" : diffColor ?? edgeColor(edge.kind) },
      label: options.edgeDetail === "verbose" ? edge.label : undefined,
      className: `edge ${active ? "edge-active" : ""} ${diffStatus ? `edge-diff-${diffStatus}` : ""}`,
      hidden: Boolean(options.diffFilter && options.diffFilter !== "all" && diffStatus !== options.diffFilter),
      animated: active
    };
  });

  const counts = { stories: 0, slices: 0, events: 0 };
  for (const node of nodes) {
    const type = node.data.projectNode.type;
    if (type === "story" && !node.hidden) counts.stories++;
    if (type === "slice" && baseVisibleIds.has(node.id)) counts.slices++;
    if (type === "event" && baseVisibleIds.has(node.id)) counts.events++;
  }
  return { nodes, edges, counts };
}
