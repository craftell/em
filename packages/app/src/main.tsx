import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Background,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  getViewportForBounds,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type EdgeProps,
  type Node,
  type NodeProps,
  type NodeChange,
  Position
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import "./panels.css";
import { useNarrowWindow } from "./narrowWindow";
import { apiFetch, canReviewDrafts } from "./api";
import { buildFieldFlows, fieldFlowEdgeIdsForField, parseFieldNames } from "./fieldFlow";
import { NODE_HEIGHT } from "./rows";
import { headerKey, toFlow } from "./layout";
import { LaneBands } from "./LaneBands";
import { LANE_LABEL_GUTTER } from "./laneLabel";
import { FIT_OPTIONS, fitDiagram } from "./fitDiagram";
import { ExternalMarkers } from "./ExternalMarkers";
import { BusinessMap } from "./BusinessMap";
import type { LaneView } from "./lanes";
import { OVERVIEW_READABLE_ZOOM, type Chip, type CountedChange } from "./overview";
import { ModelSearch } from "./ModelSearch";
import { CanvasControls, CanvasNavigation } from "./CanvasNavigation";
import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM, FIT_MIN_ZOOM, openAtFirstChange, sliceViewport, type CanvasBox } from "./canvasViewport";
import { ScreenLink } from "./ScreenLink";
import { jsonForScript, standaloneMocks, withoutPrivateMocks } from "./standalone";
import { checkBrowserImage, folderSelection, prepareFolderMocks } from "./folderMocks";
import { sliceState, tallySlices } from "@emviz/parser/slice-status";
import { completionText, paintFor, SliceStatusTag, SliceStatusViewContext, StatusSummary, StoryCompletion, storyTallies } from "./sliceStatusView";
import { canvasMockSpace, mockForNode, ScreenMock, type CurrentMockTable, type MockView } from "./screenMock";
import { filesFromFileList, graphSidecarFromFiles, sidecarFindings, type ImportKind } from "./importFolder";
import { browserImportRoot, canvasMembership, canvasStorageKey, readCollapsedStories, readLaneView, stableStoryId, writeCollapsedStories, writeLaneView } from "./canvasState";
import { projectTimeline, timelineForView, timelineSlicePaths, viewSliceKey } from "./timeline";
import { eventProducers, storySummaries, type EventProducer } from "./chapterNavigation";
import { traverseHistory, visiblePlaceSelection, type CanvasPlace, type HistoryEntry } from "./canvasHistory";
import { actorOptions, actorVisibility, pruneActorFilter, screenActors, type ActorFilter } from "./actors";
import { AgentPanel, errorMessage, useFeedbackSession, type SessionController } from "./feedback";
import { changedAfterReply, diskUpdate, diskUpdateSummary, loadFailure, sliceCountText, statusChangeCount, type DiskUpdate, type DisplayedModel } from "./modelUpdates";
import { emptyFeedbackWorkspace, reconcileFeedbackQueue, restoreFeedbackWorkspace, serializeFeedbackWorkspace, type FeedbackQueue, type FeedbackWorkspace } from "./feedbackQueue";
import { oldVersionFindings } from "./versionFindings";
import { diffListEntries, externalIOLines, nodeChangeSections, orderedLineChanges } from "./diffReview";
import { changedConnections, connectionsAfter, connectionsBefore, feedbackDraftKey, previousNodeFor, resolveSelection, selectionForNode, selectionForOccurrence, updateFeedbackDraft, type FeedbackSession, type FeedbackView, type NodeSelection } from "./feedbackState";
import type { EventModelProject, FieldFlow, GraphDiff, GraphDiffStatus, ProjectNode, ValidationFinding, ValidationReport } from "./types";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles, fieldTracer, type FieldTrace, type InMemoryEventModelFile } from "@emviz/parser/browser";
import { validateEventModelProject as validateImportedProject } from "@emviz/validator/browser";


type StandalonePayload = {
  project: EventModelProject;
  report?: ValidationReport;
  exportedAt: string;
  timelineId?: string;
  mapOpen?: boolean;
} & ({ diff?: undefined; mocks?: CurrentMockTable } | { diff: GraphDiff; mocks?: never });

declare global {
  interface Window {
    __EMVIZ_EXPORT__?: StandalonePayload;
  }
}

type CustomNodeData = {
  projectNode: ProjectNode;
  selected: boolean;
  connected: boolean;
  actorRelated?: boolean;
  diffStatus?: GraphDiffStatus;
  previousTitle?: string;
  scenarios?: ProjectNode[];
  scenarioStatus?: Record<string, GraphDiffStatus>;
  selectedScenarioId?: string;
  storyId?: string;
  collapsed?: boolean;
  insideChanges?: readonly CountedChange[];
  insideStatusChanges?: number;
  statusChanged?: boolean;
  sliceCount?: number;
  chip?: Chip;
  summary?: boolean;
};

const MockViewContext = React.createContext<MockView>({ kind: "current" });

const StoryActions = React.createContext<(id: string) => void>(() => {});

const GwtActions = React.createContext<{ open: (id: string) => void; list: (id: string) => void }>({ open: () => {}, list: () => {} });

function NodeHandles() {
  return (
    <>
      <Handle id="top-target" type="target" position={Position.Top} style={{ left: "46%" }} />
      <Handle id="top-source" type="source" position={Position.Top} style={{ left: "54%" }} />
      <Handle id="bottom-target" type="target" position={Position.Bottom} style={{ left: "46%" }} />
      <Handle id="bottom-source" type="source" position={Position.Bottom} style={{ left: "54%" }} />
      <Handle id="left-target" type="target" position={Position.Left} style={{ top: "46%" }} />
      <Handle id="left-source" type="source" position={Position.Left} style={{ top: "54%" }} />
      <Handle id="right-target" type="target" position={Position.Right} style={{ top: "46%" }} />
      <Handle id="right-source" type="source" position={Position.Right} style={{ top: "54%" }} />
    </>
  );
}

function NodeChanges({ before, after, connections }: { before: ProjectNode; after: ProjectNode; connections: ReturnType<typeof changedConnections> }) {
  const sections = nodeChangeSections(before, after, connections);
  return <section className="node-changes" aria-label="Changes">
    <h3>Changes</h3>
    {sections.map((section) => (
      <div className="node-changes-section" key={section.title}>
        <h4>{section.title}</h4>
        {section.note ? <p className="muted">{section.note}</p> : null}
        <ul>
          {section.lines.map((line, index) => (
            <li key={index} className={line.sign === "+" ? "node-change-added" : "node-change-removed"}>
              <span aria-hidden="true">{line.sign === "+" ? "+" : "−"}</span>
              <span className="sr-only">{line.sign === "+" ? "Added:" : "Removed:"}</span>
              <code>{line.text}</code>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </section>;
}

function GwtStepList({ title, items }: { title: string; items?: ProjectNode["given"] }) {
  const visibleItems = items && items.length > 0 ? items : [{ type: "empty", name: "empty" }];

  return (
    <div className="gwt-step">
      <div className="gwt-step-title">{title}</div>
      <div className="gwt-step-items">
        {visibleItems.map((item, index) => (
          <div className={`gwt-step-item gwt-step-item-${item.type ?? "empty"}`} key={`${index}-${item.type ?? "empty"}-${item.name ?? ""}`}>
            <span>{item.type ?? "empty"}</span>
            <div className="gwt-item-content">
              <strong>{item.name ?? "empty"}</strong>
              {item.fields ? <pre>{item.fields}</pre> : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function GwtSummary({ nodeData }: { nodeData: CustomNodeData }) {
  const actions = React.useContext(GwtActions);
  const scenarios = nodeData.scenarios ?? [];
  return (
    <div className={`em-node em-node-gwt ${nodeData.selected ? "selected" : ""} ${nodeData.diffStatus ? `diff-node-${nodeData.diffStatus}` : ""}`}>
      <NodeHandles />
      <div className="node-type">GWT · {scenarios.length} cases</div>
      {nodeData.scenarioStatus ? <div className="gwt-diff-counts">{(["added", "removed", "changed"] as const).map((status) => `${status}: ${scenarios.filter((scenario) => nodeData.scenarioStatus?.[scenario.id] === status).length}`).join(" · ")}</div> : null}
      <div className="gwt-summary nodrag nopan nowheel">
        {scenarios.slice(0, 3).map((scenario) => (
          <button type="button" key={scenario.id} aria-current={nodeData.selectedScenarioId === scenario.id ? "true" : undefined} onClick={(event) => { event.stopPropagation(); actions.open(scenario.id); }}><span className="gwt-scenario-name">{scenario.label}</span>{nodeData.scenarioStatus ? <span className="gwt-scenario-status">{` · ${nodeData.scenarioStatus[scenario.id] ?? "unchanged"}`}</span> : null}</button>
        ))}
      </div>
      <div className="gwt-more nodrag nopan nowheel">
        {scenarios.length > 3 ? <button type="button" onClick={(event) => { event.stopPropagation(); actions.list(nodeData.projectNode.id); }}>+{scenarios.length - 3} more</button> : null}
      </div>
    </div>
  );
}

function ActorChips({ node }: { node: ProjectNode }) {
  const actors = screenActors(node);
  if (actors.length === 0) return null;
  return <div className="chips actor-chips" aria-label="Actors">
    {actors.map((actor) => <span className="actor-chip" data-actor-id={actor.id} key={actor.id} title={actor.name + " (" + actor.id + ")"} style={{ borderColor: actor.color }}>
      <i className="actor-swatch" aria-hidden="true" style={{ backgroundColor: actor.color }} />
      <span className="actor-name">{actor.name}</span>
    </span>)}
  </div>;
}

function ChangeCounts({ changes }: { changes: readonly CountedChange[] }) {
  return changes.map(({ status, count }) => <span key={status} className={`diff-badge diff-badge-${status}`}>{count} {status}</span>);
}

function ChipNode({ nodeData, chip }: { nodeData: CustomNodeData; chip: Chip }) {
  const toggleStory = React.useContext(StoryActions);
  const node = nodeData.projectNode;
  const status = chip.kind !== "actors" && nodeData.diffStatus !== "unchanged" ? nodeData.diffStatus : undefined;
  return (
    <div className={`em-chip em-chip-${chip.kind} ${status ? `diff-node-${status}` : ""} ${nodeData.selected ? "selected" : ""} ${nodeData.connected ? "connected" : ""}`}>
      <NodeHandles />
      {status && chip.kind === "event" ? <div className={`diff-badge diff-badge-${status}`}>{status}</div> : null}
      {chip.kind === "actors" ? <span className="em-chip-label">
        {chip.actors.length === 0 ? "Unassigned actor" : chip.actors.map((actor) => <span key={actor.id} data-actor-id={actor.id}><i className="actor-swatch" aria-hidden="true" style={{ backgroundColor: actor.color }} /> {actor.name} </span>)}
      </span> : chip.kind === "more" ? <button type="button" className="nodrag nopan" title="Open this Story" onClick={(event) => { event.stopPropagation(); toggleStory(chip.storyId); }}>
        +{chip.count} more events
        {chip.changes.length > 0 ? <span className="em-chip-changes"><ChangeCounts changes={chip.changes} /></span> : null}
      </button>
        : <span className="em-chip-label" title={node.label}>{node.label}</span>}
    </div>
  );
}

function EventModelNode({ data }: NodeProps) {
  const nodeData = data as CustomNodeData;
  const node = nodeData.projectNode;
  const mock = mockForNode(React.useContext(MockViewContext), node);
  const diffBadge = nodeData.diffStatus && nodeData.diffStatus !== "unchanged" ? <div className={`diff-badge diff-badge-${nodeData.diffStatus}`}>{nodeData.diffStatus}</div> : null;
  if (node.type === "gwt") return <GwtSummary nodeData={nodeData} />;
  if (nodeData.chip) return <ChipNode nodeData={nodeData} chip={nodeData.chip} />;

  return (
    <div className={`em-node em-node-${node.type} ${nodeData.selected ? "selected" : ""} ${nodeData.connected ? "connected" : ""} ${nodeData.diffStatus ? `diff-node-${nodeData.diffStatus}` : ""}`}>
      <NodeHandles />
      {diffBadge}
      <div className="node-heading"><div className="node-type">{node.type}</div><ScreenLink node={node} compact /></div>
      <div className="node-label">{node.label}</div>
      <ActorChips node={node} />
      {mock ? <ScreenMock mock={mock} /> : null}
    </div>
  );
}

const HeaderContext = React.createContext<(id: string, height: number) => void>(() => {});

/** Reports how far the header reaches below the top of its Story or Slice, because its lines wrap. */
function GroupHeader({ id, type, color, children }: { id: string; type: ProjectNode["type"]; color?: string; children: React.ReactNode }) {
  const report = React.useContext(HeaderContext);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = ref.current!;
    const observer = new ResizeObserver(() => report(id, header.offsetTop + header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, [id, report]);
  return <div className={`${type}-header ${color ? "slice-header-painted" : ""}`} style={color ? paintFor(color) : undefined} ref={ref}>{children}</div>;
}

function GroupNode({ id, data }: NodeProps) {
  const toggleStory = React.useContext(StoryActions);
  const nodeData = data as CustomNodeData;
  const node = nodeData.projectNode;
  const statusView = React.useContext(SliceStatusViewContext);
  const state = node.type === "slice" && statusView.definitions ? sliceState(statusView.definitions, node.status) : undefined;
  const statusChange = node.type === "slice" ? statusView.changes.get(node.sourcePath ?? "") : undefined;
  const storyTally = node.type === "story" ? statusView.storyTallies.get(nodeData.storyId ?? "") : undefined;
  const { insideChanges = [], insideStatusChanges = 0 } = nodeData;
  const changedInside = insideChanges.length > 0 || insideStatusChanges > 0;
  // Green and red keep saying that the Story itself was added or removed.
  const outline = changedInside && nodeData.diffStatus === "unchanged" ? "changed" : nodeData.diffStatus;
  const title = nodeData.previousTitle ? <span><span className="previous-title">{nodeData.previousTitle}</span> → {node.label}</span> : node.label;
  const header = <>
    <div className="group-title">
      {node.type === "story" && nodeData.storyId ? <button type="button" className="story-toggle nodrag nopan" aria-label={`${nodeData.collapsed ? "Expand" : "Collapse"} ${nodeData.previousTitle ? `${nodeData.previousTitle} → ` : ""}${node.label}`} aria-expanded={!nodeData.collapsed} onClick={(event) => { event.stopPropagation(); toggleStory(nodeData.storyId!); }}>
        <span aria-hidden="true">{nodeData.collapsed ? "▸" : "▾"}</span> {title}
        <span className="story-slice-count">{sliceCountText(nodeData.sliceCount ?? 0)}</span>
      </button> : title}
      {node.type === "slice" && nodeData.actorRelated ? <span className="actor-related-badge">Related</span> : null}
      {state ? <SliceStatusTag definitions={statusView.definitions!} status={node.status} /> : null}
      {statusChange ? <span className="slice-status-change">{statusChange.before} → {statusChange.after}</span> : null}
      {storyTally && storyTally.states.length > 0 ? <StoryCompletion tally={storyTally} /> : null}
    </div>
    {changedInside ? <div className="story-changes">Inside <ChangeCounts changes={insideChanges} />{insideStatusChanges > 0 ? <span className="slice-status-change">{statusChangeCount(insideStatusChanges)}</span> : null}</div> : null}
    {node.description && !nodeData.collapsed ? <div className="group-description">{node.description}</div> : null}
    {node.type === "slice" && node.screenState ? <div className="occurrence-state" aria-label={`Screen state ${node.screenState.name}`}>
      <strong>{node.screenState.name}</strong>
      <code>{node.screenState.id}</code>
    </div> : null}
  </>;
  return (
    <div className={`group-node group-${node.type} ${nodeData.summary ? "group-summary" : ""} ${nodeData.selected ? "selected" : ""} ${outline ? `diff-node-${outline}` : ""} ${state ? (state.color ? "slice-status-colored" : "slice-status-open") : ""}`} style={state?.color ? { "--slice-status": state.color } as React.CSSProperties : undefined}>
      {nodeData.diffStatus && nodeData.diffStatus !== "unchanged" ? <div className={`diff-badge diff-badge-${nodeData.diffStatus}`}>{nodeData.diffStatus}</div> : null}
      {node.type === "story" ? <NodeHandles /> : null}
      <GroupHeader id={headerKey(id, nodeData.collapsed)} type={node.type} color={state?.color}>{header}</GroupHeader>
    </div>
  );
}

const nodeTypes = {
  eventModelNode: EventModelNode,
  groupNode: GroupNode
};

type EdgeRoute = {
  kind?: string;
  route?: "semantic" | "same-slice-read" | "event-read";
  active?: boolean;
  diffStatus?: GraphDiffStatus;
  fieldFlow?: FieldFlow;
  selectedFieldName?: string;
  onSelectField?: (fieldName: string) => void;
  externalObstacles?: readonly { x: number; y: number; width: number; height: number }[];
};

function positionVector(position: Position): { x: number; y: number } {
  if (position === Position.Top) return { x: 0, y: -1 };
  if (position === Position.Right) return { x: 1, y: 0 };
  if (position === Position.Bottom) return { x: 0, y: 1 };
  return { x: -1, y: 0 };
}

type Curve = [[number, number], [number, number], [number, number], [number, number]];

function eventModelCurve({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data
}: EdgeProps): Curve {
  const route = data as EdgeRoute | undefined;
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const verticalBend = Math.max(56, Math.min(180, Math.abs(dy) * 0.42));
  const horizontalBend = Math.max(70, Math.min(180, Math.abs(dx) * 0.38));
  const bend = Math.max(72, Math.min(180, Math.max(Math.abs(dx), Math.abs(dy)) * 0.38));

  if (route?.route === "same-slice-read") {
    const sourceDirection = sourcePosition === Position.Top ? -1 : 1;
    const targetDirection = targetPosition === Position.Bottom ? 1 : -1;
    const lift = Math.max(72, Math.min(150, Math.abs(dy) * 0.65));
    return [[sourceX, sourceY], [sourceX, sourceY + sourceDirection * lift], [targetX, targetY + targetDirection * lift], [targetX, targetY]];
  }

  if (route?.route === "event-read") {
    const sourceVector = positionVector(sourcePosition);
    const targetVector = positionVector(targetPosition);
    return [[sourceX, sourceY], [sourceX + sourceVector.x * bend, sourceY + sourceVector.y * bend], [targetX + targetVector.x * bend, targetY + targetVector.y * bend], [targetX, targetY]];
  }

  if (sourcePosition === Position.Bottom || sourcePosition === Position.Top) {
    const sourceDirection = sourcePosition === Position.Top ? -1 : 1;
    const targetDirection = targetPosition === Position.Top ? -1 : 1;
    return [[sourceX, sourceY], [sourceX, sourceY + sourceDirection * verticalBend], [targetX, targetY + targetDirection * verticalBend], [targetX, targetY]];
  }

  const sourceDirection = sourcePosition === Position.Left ? -1 : 1;
  const targetDirection = targetPosition === Position.Left ? -1 : 1;
  return [[sourceX, sourceY], [sourceX + sourceDirection * horizontalBend, sourceY], [targetX + targetDirection * horizontalBend, targetY], [targetX, targetY]];
}

function curveMayCross(points: readonly [number, number][], rect: NonNullable<EdgeRoute["externalObstacles"]>[number], depth = 0): boolean {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  if (Math.max(...xs) <= rect.x || Math.min(...xs) >= rect.x + rect.width || Math.max(...ys) <= rect.y || Math.min(...ys) >= rect.y + rect.height) return false;
  // Bézier control bounds enclose the curve; an unresolved boundary is treated as a collision.
  if (depth === 10) return true;
  const mid = (a: readonly [number, number], b: readonly [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [a, b, c, d] = points;
  const ab = mid(a, b), bc = mid(b, c), cd = mid(c, d);
  const abc = mid(ab, bc), bcd = mid(bc, cd), center = mid(abc, bcd);
  return curveMayCross([a, ab, abc, center], rect, depth + 1) || curveMayCross([center, bcd, cd, d], rect, depth + 1);
}

function avoidExternalMarkers(points: Curve, props: EdgeProps, obstacles: NonNullable<EdgeRoute["externalObstacles"]>): string {
  const path = `M ${points[0]} C ${points[1]} ${points[2]} ${points[3]}`;
  if (!obstacles.length || ![Position.Top, Position.Bottom].includes(props.sourcePosition) || ![Position.Top, Position.Bottom].includes(props.targetPosition)) return path;
  const blocked = obstacles.some((rect) => curveMayCross(points, rect));
  if (!blocked) return path;
  const left = Math.min(...obstacles.map((rect) => rect.x)) - 24;
  const right = Math.max(...obstacles.map((rect) => rect.x + rect.width)) + 24;
  const cost = (x: number) => Math.abs(props.sourceX - x) + Math.abs(props.targetX - x);
  const side = cost(left) <= cost(right) ? left : right;
  const direction = props.targetY >= props.sourceY ? 1 : -1;
  const startY = props.sourceY + direction * 8;
  const endY = props.targetY - direction * 8;
  return `M ${props.sourceX},${props.sourceY} L ${props.sourceX},${startY} L ${side},${startY} L ${side},${endY} L ${props.targetX},${endY} L ${props.targetX},${props.targetY}`;
}

function EventModelEdge(props: EdgeProps) {
  const route = props.data as EdgeRoute | undefined;
  const diffStroke = route?.diffStatus === "added" ? "#15803d" : route?.diffStatus === "removed" ? "#b91c1c" : route?.diffStatus === "changed" ? "#b45309" : undefined;
  const stroke = route?.active ? "#111827" : diffStroke ?? (route?.kind === "event-flow" ? "#2563eb" : "#64748b");
  const flow = route?.fieldFlow;
  const selectedFieldInFlow = Boolean(
    route?.selectedFieldName &&
      (flow?.sharedFieldNames.includes(route.selectedFieldName) || flow?.derivedFieldNames.includes(route.selectedFieldName))
  );
  const labelX = (props.sourceX + props.targetX) / 2;
  const labelY = (props.sourceY + props.targetY) / 2;
  return (
    <>
      <BaseEdge
        path={avoidExternalMarkers(eventModelCurve(props), props, route?.externalObstacles ?? [])}
        markerEnd={props.markerEnd}
        style={{ ...props.style, stroke, strokeDasharray: route?.diffStatus === "removed" ? "7 5" : undefined, strokeWidth: route?.kind === "event-flow" || (route?.diffStatus && route.diffStatus !== "unchanged") ? 2.4 : undefined }}
        className={route?.active ? "edge-path-active" : "edge-path"}
      />
      {flow && flow.visibleFieldNames.length > 0 && (route?.active || selectedFieldInFlow) ? (
        <EdgeLabelRenderer>
          <div
            className={`edge-field-label nodrag nopan ${route?.active ? "active" : ""} ${selectedFieldInFlow ? "field-selected" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {flow.visibleFieldNames.map((fieldName) => (
              <button type="button" key={fieldName} onClick={() => route?.onSelectField?.(fieldName)}>
                {fieldName}
              </button>
            ))}
            {flow.remainingCount > 0 ? <span>+{flow.remainingCount}</span> : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

function SceneBranchEdge(props: EdgeProps) {
  const data = props.data as { condition: string; dashed?: boolean };
  const labelTop = useStore((state) => {
    const top = state.nodes.reduce((min, node) => node.hidden ? min : Math.min(min, node.position.y), Infinity);
    let offset = 0;
    for (const edge of state.edges) {
      if (edge.id === props.id) break;
      if (edge.type === "sceneBranchEdge" && !edge.hidden && !edge.data?.dashed) offset += String(edge.data?.condition ?? "").split("\n").length * 22 + 8;
    }
    return top - offset;
  });
  const branchIndex = useStore((state) => {
    let index = 0;
    for (const edge of state.edges) {
      if (edge.id === props.id) break;
      if (edge.type === "sceneBranchEdge" && !edge.hidden && !edge.data?.dashed) index++;
    }
    return index;
  });
  const [a, b, c, d] = eventModelCurve(props);
  const laneY = Math.min(labelTop, props.sourceY, props.targetY) - 12;
  const sourceLaneX = props.sourceX + (branchIndex + 1) * 30;
  const targetLaneX = props.targetX - (branchIndex + 1) * 30;
  const path = data.dashed ? `M ${a} C ${b} ${c} ${d}` : `M ${props.sourceX} ${props.sourceY} C ${sourceLaneX} ${props.sourceY}, ${sourceLaneX} ${props.sourceY}, ${sourceLaneX} ${props.sourceY - 24} L ${sourceLaneX} ${laneY} L ${targetLaneX} ${laneY} L ${targetLaneX} ${props.targetY - 24} C ${targetLaneX} ${props.targetY}, ${targetLaneX} ${props.targetY}, ${props.targetX} ${props.targetY}`;
  return <>
    <BaseEdge path={path} markerEnd={props.markerEnd} style={{ stroke: "#7c3aed", strokeWidth: 2, strokeDasharray: data.dashed ? "6 4" : undefined }} />
    {!data.dashed ? <EdgeLabelRenderer><div className="scene-branch-label nodrag nopan" data-edge-id={props.id} data-bottom={laneY - 3} style={{ transform: `translate(-50%, -100%) translate(${(sourceLaneX + targetLaneX) / 2}px, ${laneY - 3}px)` }}>{data.condition}</div></EdgeLabelRenderer> : null}
  </>;
}

const edgeTypes = {
  sceneBranchEdge: SceneBranchEdge,
  eventModelEdge: EventModelEdge
};

function CopyAction({
  label,
  description,
  value,
  copiedKey,
  onCopy
}: {
  label: string;
  description: string;
  value: string;
  copiedKey: string;
  onCopy: (key: string, value: string) => void;
}) {
  return (
    <button type="button" className="copy-action" onClick={() => onCopy(copiedKey, value)}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
    </button>
  );
}

function isBehaviorConnection(edgeKind: string): boolean {
  return edgeKind === "query-screen" || edgeKind === "screen-command" || edgeKind === "command-event" || edgeKind === "event-query";
}

function modelFileBaseName(project: EventModelProject): string {
  const name = project.graphSidecar?.model?.name ?? project.graphSidecar?.model?.id ?? "event-model";
  const cleanName = name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleanName || "event-model";
}

async function fetchAssetText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.text();
}

async function createStandaloneHtml(project: EventModelProject, mockView: MockView, report?: ValidationReport, diff?: GraphDiff, timelineId?: string, mapOpen?: boolean): Promise<string> {
  const moduleScripts = Array.from(document.querySelectorAll<HTMLScriptElement>("script[type=\"module\"][src]"))
    .map((script) => new URL(script.src, window.location.href))
    .filter((url) => !url.pathname.includes("/@vite/") && !url.pathname.endsWith("/@react-refresh"));

  if (moduleScripts.length === 0 || moduleScripts.some((url) => url.pathname.includes("/src/") || url.pathname.endsWith(".tsx"))) {
    throw new Error("Standalone export requires a built emviz app. Run the packaged CLI or `pnpm --filter @emviz/app build` and open the built app.");
  }

  const stylesheetLinks = Array.from(document.querySelectorAll<HTMLLinkElement>("link[rel=\"stylesheet\"][href]"))
    .map((link) => new URL(link.href, window.location.href));
  const linkedCss = await Promise.all(stylesheetLinks.map((url) => fetchAssetText(url.href)));
  const inlineCss = Array.from(document.querySelectorAll<HTMLStyleElement>("style"))
    .map((style) => style.textContent ?? "")
    .filter(Boolean);
  const scripts = await Promise.all(moduleScripts.map((url) => fetchAssetText(url.href)));
  const payload: StandalonePayload = {
    project: withoutPrivateMocks(project),
    report,
    timelineId,
    mapOpen,
    exportedAt: new Date().toISOString(),
    ...(diff ? { diff } : { mocks: standaloneMocks(mockView) })
  };

  return [
    "<!doctype html>",
    "<html lang=\"en\">",
    "  <head>",
    "    <meta charset=\"UTF-8\" />",
    "    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />",
    `    <title>emviz - ${project.graphSidecar?.model?.name ?? "export"}</title>`,
    `    <style>${[...linkedCss, ...inlineCss].join("\n\n")}</style>`,
    "  </head>",
    "  <body>",
    "    <div id=\"root\"></div>",
    `    <script>window.__EMVIZ_EXPORT__ = ${jsonForScript(payload)};</script>`,
    `    <script type=\"module\">${scripts.join("\n\n")}</script>`,
    "  </body>",
    "</html>"
  ].join("\n");
}

type DiffFilter = "all" | "added" | "removed" | "changed";

function SliceStatusRow({ project, diff, path, showingBefore }: { project: EventModelProject; diff?: GraphDiff; path?: string; showingBefore: boolean }) {
  const slice = project.slices.find((candidate) => candidate.path === path);
  if (!slice) return null;
  const change = diff?.statusChanges?.find((candidate) => candidate.path === path);
  if (change) return <div className="meta-row status-text"><span>状態</span><strong>{change.before} → {change.after}</strong></div>;
  const name = showingBefore ? diff?.previousStatusNames?.[slice.path]
    : project.sliceStatuses && sliceState(project.sliceStatuses, slice.status).name;
  return name ? <div className="meta-row status-text"><span>状態</span><strong>{name}</strong></div> : null;
}

function ModelChangeList({ title, changes }: { title: string; changes: NonNullable<GraphDiff["modelChanges"]> }) {
  if (!changes.length) return null;
  return <section className="model-changes" aria-label={title}>
    <h3>{title}</h3>
    {changes.map((change, position) => <div className="node-changes" key={position}>
      <h4 className="model-change-name">{change.name} <small>{change.kind === "timeline" || change.kind === "model" || change.kind === "business-map" ? change.status : `${change.kind} · ${change.status}`}</small></h4>
      {change.items.map((item, index) => <div className="node-changes-section" key={index}>
        <h5>{item.place ? `${item.place}: ${item.title}` : item.title}</h5>
        <ul>
          {[...item.before.map((text) => ["removed", text]), ...item.after.map((text) => ["added", text])].map(([sign, text], line) => (
            <li key={line} className={`node-change-${sign}`}>
              <span aria-hidden="true">{sign === "added" ? "+" : "−"}</span>
              <span className="sr-only">{sign === "added" ? "After:" : "Before:"}</span>
              <code>{text}</code>
            </li>
          ))}
        </ul>
      </div>)}
    </div>)}
  </section>;
}

// The person decides from this list, so a changed row says what changed without opening it.
function DraftLines({ diff, node }: { diff: GraphDiff; node?: ProjectNode }) {
  const previous = previousNodeFor(diff, node);
  if (!node || !previous || diff.nodeStatus[node.id] !== "changed") return null;
  return <span className="draft-lines">
    {nodeChangeSections(previous, node).flatMap((section) => section.lines).map((line, index) => (
      <code key={index} className={line.sign === "+" ? "added" : "removed"}>{line.sign === "+" ? "+" : "−"} {line.text}</code>
    ))}
  </span>;
}

type DraftReview = {
  conflicts: string[];
  interrupted: boolean;
  unmergeable: boolean;
  files: NonNullable<NonNullable<FeedbackSession["draft"]>["files"]>;
  /** Only the viewer link lets the person decide. */
  allowed: boolean;
  busy: boolean;
  working: boolean;
  error?: string;
  onApply: () => void;
  onDiscard: () => void;
};

function DraftActions({ review }: { review: DraftReview }) {
  return <section className="draft-review" aria-label="Agent draft">
    <h2>Diff</h2>
    <p>Proposed by the Agent. This proposal has not been applied.</p>
    <div className="draft-actions">
      <button type="button" className="draft-apply" onClick={review.onApply} disabled={!review.allowed || review.busy || review.working || review.unmergeable}>Apply</button>
      <button type="button" onClick={review.onDiscard} disabled={!review.allowed || review.busy}>Discard</button>
    </div>
    {review.allowed ? null : <p role="status">To apply or discard, open the viewer link that emviz printed.</p>}
    {review.unmergeable ? <p className="draft-warning">This proposal cannot be combined with your current YAML, so it is shown alone. Discard it and ask again.</p> : null}
    {review.working ? <p role="status">The Agent is working on this draft. Apply is available after its reply.</p> : null}
    {review.conflicts.length && !review.error ? <p className="draft-warning">Changed since the request: {review.conflicts.join(", ")}. Apply will not write anything. Discard and ask again.</p> : null}
    {review.interrupted ? <p className="draft-warning">An interrupted Apply was undone because a file had changed. The draft is kept.</p> : null}
    {review.error ? <p className="draft-warning" role="alert">{review.error}</p> : null}
  </section>;
}

// Every line counts here, blank ones and indentation too: any of them can change what the YAML means.
const fileLines = (text: string | undefined) => text === undefined ? [] : text.replace(/\n$/, "").split("\n");

// Apply writes whole files, so what no node shows, such as a comment, has to be readable here.
function DraftFiles({ files, open }: { files: DraftReview["files"]; open: boolean }) {
  return <section className="draft-files" aria-label="Changed files">
    <h3>Changed files</h3>
    {files.map((file) => {
      const lines = orderedLineChanges(fileLines(file.before), fileLines(file.after));
      return <details key={file.path} open={open}>
        <summary>{file.path}{file.change === "added" ? " (new)" : file.change === "removed" ? " (removed)" : ""}</summary>
        <span className="draft-lines">
          {lines.map((line, index) => <code key={index} className={line.sign === "+" ? "added" : "removed"}>{line.sign === "+" ? "+" : "−"} {line.text}</code>)}
          {file.hidden === "all" ? <span>This file cannot be shown without exposing a private Mock value.</span>
            : lines.length ? file.hidden ? <span>Private values are hidden, so changes to them are not listed.</span> : null
              : <span>{file.hidden ? "Changed only in a hidden private value." : "Only the final line break changed."}</span>}
        </span>
      </details>;
    })}
  </section>;
}

function DiffPanel({
  diff,
  nodes,
  filter,
  onFilter,
  onSelect,
  review,
  hasBusinessMap
}: {
  review?: DraftReview;
  diff: GraphDiff;
  hasBusinessMap: boolean;
  nodes: ProjectNode[];
  filter: DiffFilter;
  onFilter: (filter: DiffFilter) => void;
  onSelect: (nodeId: string) => void;
}) {
  const changedNodeEntries = diffListEntries(diff, nodes);

  return (
    <aside className="panel diff-panel">
      {review ? <DraftActions review={review} /> : <>
        <h2>Diff</h2>
        <p>All stories are shown in diff views so removed items remain accessible.</p>
      </>}
      {diff.timelinesChanged ? <p role="status">Timeline layout changed. Ordering does not add event dependencies.</p> : null}
      {hasBusinessMap || diff.modelChanges?.some((change) => change.kind === "business-map") ? <p role="status">The Business map is not drawn in a diff. Any change to it is listed here.</p> : null}
      <div className="diff-range">
        <code>{diff.base.label}</code>
        <span>to</span>
        <code>{diff.target.label}</code>
      </div>
      <div className="diff-counts">
        <button type="button" className={filter === "added" ? "active added" : "added"} onClick={() => onFilter(filter === "added" ? "all" : "added")}>
          <strong>{diff.summary.nodes.added}</strong>
          <span>Added</span>
        </button>
        <button type="button" className={filter === "removed" ? "active removed" : "removed"} onClick={() => onFilter(filter === "removed" ? "all" : "removed")}>
          <strong>{diff.summary.nodes.removed}</strong>
          <span>Removed</span>
        </button>
        <button type="button" className={filter === "changed" ? "active changed" : "changed"} onClick={() => onFilter(filter === "changed" ? "all" : "changed")}>
          <strong>{diff.summary.nodes.changed}</strong>
          <span>Changed</span>
        </button>
      </div>
      {filter !== "all" ? (
        <button type="button" className="clear-diff-filter" onClick={() => onFilter("all")}>Show full graph</button>
      ) : null}
      {diff.statusChanges?.length ? <section className="status-text" aria-label="Status changes">
        <h3>状態の変更 {diff.statusChanges.length} 件</h3>
        <div className="diff-list">
          {diff.statusChanges.map((change) => <button type="button" className="diff-list-item" key={change.path} onClick={() => {
            const slice = nodes.find((node) => node.type === "slice" && node.sourcePath === change.path);
            if (slice) onSelect(slice.id);
          }}>
            <span className="diff-list-name">{change.title}</span>
            <small className="diff-list-meta">{change.before} → {change.after}</small>
          </button>)}
        </div>
      </section> : null}
      <ModelChangeList title="Timeline changes" changes={diff.modelChanges?.filter((change) => change.kind === "timeline") ?? []} />
      <ModelChangeList title="Business map changes" changes={diff.modelChanges?.filter((change) => change.kind === "business-map") ?? []} />
      <ModelChangeList title="Other changes" changes={diff.modelChanges?.filter((change) => change.kind !== "timeline" && change.kind !== "business-map") ?? []} />
      <h3>Changed Nodes</h3>
      <div className="diff-list">
        {changedNodeEntries.length === 0 ? <p className="muted">No node changes.</p> : changedNodeEntries.map((entry) => (
          <button type="button" className={`diff-list-item ${entry.status}`} key={entry.nodeId} onClick={() => onSelect(entry.nodeId)}>
            <span className="diff-list-name">{entry.label}</span>
            <small className="diff-list-meta">{entry.type}{entry.place ? ` · ${entry.place}` : ""}</small>
            <strong>{entry.status}</strong>
            {review ? <DraftLines diff={diff} node={nodes.find((node) => node.id === entry.nodeId)} /> : null}
          </button>
        ))}
      </div>
      {review ? <DraftFiles files={review.files} open={!diff.summary.nodes.added && !diff.summary.nodes.removed && !diff.summary.nodes.changed} /> : null}
    </aside>
  );
}

function downloadTextFile(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ImportPanel({
  onImport,
  error
}: {
  onImport: (files: FileList, kind: ImportKind) => void;
  error?: string;
}) {
  return (
    <div className="import-panel">
      <div className="import-card">
        <h1>emviz</h1>
        <p>Import an Event Modeling project folder or select YAML/JSON files to visualize the model.</p>
        <div className="import-actions">
          <label>
            Import folder
            <input
              type="file"
              multiple
              {...{ webkitdirectory: "", directory: "" }}
              onChange={(event) => event.currentTarget.files && onImport(event.currentTarget.files, "folder")}
            />
          </label>
          <label>
            Import files
            <input
              type="file"
              multiple
              onChange={(event) => event.currentTarget.files && onImport(event.currentTarget.files, "files")}
            />
          </label>
        </div>
        {error ? <p className="import-error">{error}</p> : null}
      </div>
    </div>
  );
}

type InspectorTab = "details" | "agent";

function InspectorTabs({ tab, onTab, toggle }: { tab: InspectorTab; onTab: (tab: InspectorTab) => void; toggle?: React.ReactNode }) {
  // The wrapper stays without a toggle too, so React keeps the focused tab when the panel content changes.
  return <div className="inspector-bar"><div className="inspector-tabs" role="tablist" aria-label="Inspector">
    {(["details", "agent"] as const).map((name) => <button type="button" key={name}
      id={"inspector-tab-" + name} role="tab" aria-selected={tab === name}
      aria-controls={"inspector-" + name} tabIndex={tab === name ? 0 : -1}
      onClick={() => onTab(name)}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? "details" : event.key === "End" ? "agent" : name === "details" ? "agent" : "details";
        onTab(next);
        requestAnimationFrame(() => document.getElementById("inspector-tab-" + next)?.focus());
      }}>{name === "details" ? "Details" : "Agent"}</button>)}
  </div>{toggle}</div>;
}

type ScenePlace = import("@emviz/parser/browser").SceneLinks["incoming"][number]["from"];

function keyedValues<T>(values: readonly T[]): { key: string; value: T }[] {
  const counts = new Map<string, number>();
  return values.map((value) => {
    const identity = JSON.stringify(value);
    const count = counts.get(identity) ?? 0;
    counts.set(identity, count + 1);
    return { key: JSON.stringify([identity, count]), value };
  });
}

function sceneExamplesSummary(total: number, examples: import("@emviz/parser/browser").SceneLinks["examples"], malformed: boolean): string | undefined {
  const label = (count: number) => count === 1 ? "scenario" : "scenarios";
  if (examples === undefined) return `No examples assigned to this scene; all ${total} slice ${label(total)} ${total === 1 ? "is" : "are"} shown.`;
  if (malformed) return undefined;
  if (examples.length === 0) return `No examples in this scene. The slice has ${total} ${label(total)}.`;
  const shown = new Set(examples.flatMap((item) => item.status === "resolved" ? [item.canonicalNodeId] : [])).size;
  const hidden = Math.max(0, total - shown);
  return `${hidden} slice ${label(hidden)} ${hidden === 1 ? "is" : "are"} not shown in this scene.`;
}

function SceneExamplesDetails({ project, occurrenceId }: { project: EventModelProject; occurrenceId: string }) {
  const links = project.sceneLinks?.[occurrenceId];
  const slicePath = project.timelines?.flatMap((timeline) => timeline.steps).find((step) => step.occurrenceId === occurrenceId)?.slice;
  const total = project.nodes.filter((item) => item.type === "gwt" && item.sourcePath === slicePath).length;
  const summary = sceneExamplesSummary(total, links?.examples, links?.malformed.some((item) => item.at === "examples") ?? false);
  const broken = links?.examples?.filter((item) => item.status === "broken") ?? [];
  return <>
    <h3>Examples</h3>
    {summary && <p>{summary}</p>}
    {keyedValues(broken).map(({ value: item, key }) => <p key={key}>Broken reference: {item.reason} · {item.written}</p>)}
  </>;
}

function SceneLinkDetails({ project, node, occurrenceId, onScene }: { project: EventModelProject; node: ProjectNode; occurrenceId: string; onScene: (place: ScenePlace) => void }) {
  const links = project.sceneLinks?.[occurrenceId];
  const sceneName = (place: ScenePlace) => {
    const timeline = project.timelines?.find((item) => item.id === place.timelineId);
    const step = timeline?.steps.find((item) => item.occurrenceId === place.occurrenceId);
    return `${timeline?.name ?? place.timelineId} · ${step?.id ?? place.occurrenceId}`;
  };
  const eventLink = (event: import("@emviz/parser/browser").SceneLinks["eventValues"][number], key: string) => event.status === "broken"
    ? <p key={key}>Broken reference: {event.reason} · {event.written}</p>
    : <p key={key}><button type="button" onClick={() => onScene(event)}>{event.event}.{event.field} · {sceneName(event)}</button>{"value" in event ? <> · Example value: {JSON.stringify(event.value)}</> : null}</p>;
  const placeLink = (place: import("@emviz/parser/browser").SceneLinks["outcomes"][number]["to"]) => place.status === "broken"
    ? <span>Broken reference: {place.reason} · {place.written}</span>
    : <button type="button" onClick={() => onScene(place)}>{sceneName(place)}</button>;
  const hasSlice = project.timelines?.some((timeline) => timeline.steps.some((step) => step.occurrenceId === occurrenceId && step.slice !== undefined)) ?? false;
  const fields = hasSlice && (node.type === "command" || node.type === "query") ? parseFieldNames(node.fields) : [];
  const values = links?.values.filter((item) => item.target.kind === node.type && item.target.name === node.label) ?? [];
  const eventValues = links?.eventValues.filter((item) => item.status === "resolved" && item.event === node.label) ?? [];
  return <section className="scene-links" aria-label="Scene links">
    {hasSlice ? <SceneExamplesDetails project={project} occurrenceId={occurrenceId} /> : null}
    {fields.length ? <><h3>Value sources</h3>{fields.map((field) => {
      const sources = values.filter((item) => item.target.field === field);
      const malformed = links?.malformed.filter((item) => item.target?.kind === node.type && item.target.name === node.label && item.target.field === field) ?? [];
      const unidentified = links?.malformed.some((item) => item.at.startsWith("value_sources") && !item.target) ?? false;
      return <div key={field} role="group" aria-label={`Value source for ${field}`}><strong>{field}</strong>{sources.length ? keyedValues(sources).map(({ value: item, key }) => <div key={key}>{item.receiver.status === "broken" ? <p>Broken reference: {item.receiver.reason} · {item.receiver.written}</p> : keyedValues(item.from).map(({ value: entry, key: sourceKey }) => eventLink(entry, sourceKey))}</div>) : malformed.length || unidentified ? null : <p>Source not specified</p>}{keyedValues(malformed).map(({ value: item, key }) => <p key={key}>Invalid scene link: {item.at} · {item.message}</p>)}</div>;
    })}</> : null}
    {node.type === "event" && eventValues.length ? <><h3>Example values</h3><p className="muted">Example values are not records of actual events.</p>{keyedValues(eventValues).map(({ value: item, key }) => item.status === "resolved" ? <p key={key}>{item.field}: {JSON.stringify(item.value)}</p> : null)}</> : null}
    {links?.outcomes.length ? <><h3>Branches</h3>{keyedValues(links.outcomes).map(({ value: branch, key }) => <div key={key}><p>{branch.condition} → {placeLink(branch.to)}</p>{branch.basis.length ? keyedValues(branch.basis).map(({ value: item, key: basisKey }) => eventLink(item, basisKey)) : branch.basisMalformed.length ? null : <p>Basis not specified</p>}{keyedValues(branch.basisMalformed).map(({ value: item, key: issueKey }) => <p key={issueKey}>Invalid scene link: {item.at} · {item.message}</p>)}</div>)}</> : null}
    {links?.incoming.length ? <><h3>Reached by</h3>{keyedValues(links.incoming).map(({ value: branch, key }) => <div key={key}><p>{branch.condition} ← <button type="button" onClick={() => onScene(branch.from)}>{sceneName(branch.from)}</button></p>{branch.basis.length ? keyedValues(branch.basis).map(({ value: item, key: basisKey }) => eventLink(item, basisKey)) : branch.basisMalformed.length ? null : <p>Basis not specified</p>}{keyedValues(branch.basisMalformed).map(({ value: item, key: issueKey }) => <p key={issueKey}>Invalid scene link: {item.at} · {item.message}</p>)}</div>)}</> : null}
    {links && keyedValues(links.malformed.filter((item) => !(item.target?.kind === node.type && item.target.name === node.label && fields.includes(item.target.field)) && !links.outcomes.some((branch) => branch.basisMalformed.some((issue) => issue.at === item.at && issue.message === item.message)))).map(({ value: item, key }) => <p key={key}>Invalid scene link: {item.at} · {item.message}</p>)}
    {links && keyedValues(links.values.filter((item) => item.receiver.status === "broken" && ["unknown-target", "unknown-target-field"].includes(item.receiver.reason))).map(({ value: item, key }) => item.receiver.status === "broken" ? <p key={key}>Broken reference: {item.receiver.reason} · {item.receiver.written}</p> : null)}
    {links && keyedValues(links.eventValues.filter((item) => item.status === "broken")).map(({ value: item, key }) => item.status === "broken" ? <p key={key}>Broken reference: {item.reason} · {item.written}</p> : null)}
  </section>;
}

function SourcePanel({
  project,
  showScenes,
  collapsible,
  selection,
  selectedNode: currentNode,
  occurrenceNode,
  occurrenceNodes,
  onSelectOccurrence,
  onScene,
  diff,
  findings,
  selectedFieldName,
  onSelect,
  onSelectField,
  onClearField,
  onPreviewConnection,
  onClearPreview,
  gwtList,
  onGwtList,
  onClose,
  onFocusNode,
  onOpenProducer,
  tab,
  onTab,
  agentPanel,
  oldVersionId,
  onVersion
}: {
  project: EventModelProject;
  showScenes: boolean;
  collapsible: boolean;
  selection?: NodeSelection;
  selectedNode?: ProjectNode;
  occurrenceNode?: ProjectNode;
  occurrenceNodes: ProjectNode[];
  onScene: (place: { timelineId: string; occurrenceId: string; canonicalNodeId: string }) => void;
  onSelectOccurrence: (nodeId: string) => void;
  diff?: GraphDiff;
  findings: ValidationFinding[];
  selectedFieldName?: string;
  onSelect: (nodeId: string) => void;
  onSelectField: (fieldName: string) => void;
  onClearField: () => void;
  onPreviewConnection: (edgeId: string) => void;
  onClearPreview: () => void;
  gwtList?: ProjectNode[];
  onGwtList: (id: string) => void;
  onClose: () => void;
  onFocusNode: (id: string) => void;
  onOpenProducer?: (eventId: string, producer: EventProducer) => void;
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  agentPanel: React.ReactNode;
  oldVersionId?: string;
  onVersion: (nodeId: string | undefined) => void;
}) {
  const previousNode = previousNodeFor(diff, currentNode);
  const selectedNode = currentNode && previousNode && oldVersionId === currentNode?.id ? { ...previousNode, id: currentNode.id } : currentNode;
  const mockView = React.useContext(MockViewContext);
  const mock = selectedNode ? mockForNode(mockView, selectedNode) : undefined;
  // A new selection, even a jump to the same Slice, needs its name visible in Details.
  const [foldedSelection, setFoldedSelection] = useState<NodeSelection>();
  if (foldedSelection && foldedSelection !== selection) setFoldedSelection(undefined);
  const collapsed = collapsible && !!selection && foldedSelection === selection;
  const [copied, setCopied] = useState<string>();
  const [nameFilter, setNameFilter] = useState("");
  const listPanel = useRef<HTMLElement>(null);
  const listScroll = useRef(0);
  const showingList = Boolean(gwtList);
  useLayoutEffect(() => {
    if (showingList && listPanel.current) listPanel.current.scrollTop = listScroll.current;
  }, [showingList, tab]);
  const stopPanelKeys = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape") event.stopPropagation();
  };

  const copyPanelText = useCallback((key: string, value: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(key);
      window.setTimeout(() => setCopied((current) => current === key ? undefined : current), 1400);
    });
  }, []);

  const tabs = <InspectorTabs tab={tab} onTab={onTab} />;
  if (tab === "agent") {
    return <aside id="inspector-agent" className="panel panel-right agent-panel" aria-label="Agent" onKeyDown={stopPanelKeys} onKeyUp={stopPanelKeys}>
      {tabs}
      {agentPanel}
    </aside>;
  }

  if (gwtList) {
    const needle = nameFilter.trim().toLowerCase();
    const results = gwtList.filter((scenario) => scenario.label.toLowerCase().includes(needle));
    return <aside ref={listPanel} id="inspector-details" className="panel panel-right gwt-panel" aria-label="GWT scenarios" onKeyDown={stopPanelKeys} onKeyUp={stopPanelKeys} onScroll={(event) => { listScroll.current = event.currentTarget.scrollTop; }}>
      {tabs}
      <button type="button" onClick={onClose}>Close</button>
      <h2>{gwtList[0]?.sliceTitle} · All scenarios ({gwtList.length})</h2>
      <div className="gwt-filter">
        <label htmlFor="gwt-name-filter">Filter by scenario name</label>
        <input id="gwt-name-filter" type="search" value={nameFilter} onChange={(event) => {
          setNameFilter(event.target.value);
          listScroll.current = 0;
          if (listPanel.current) listPanel.current.scrollTop = 0;
        }} />
        <button type="button" disabled={!nameFilter} onClick={() => {
          setNameFilter("");
          listScroll.current = 0;
          if (listPanel.current) listPanel.current.scrollTop = 0;
          listPanel.current?.querySelector("input")?.focus({ preventScroll: true });
        }}>Clear filter</button>
      </div>
      <p role="status">{results.length ? `${results.length} of ${gwtList.length} scenarios` : "No scenarios match this name."}</p>
      <div className="gwt-all-list">{results.map((scenario) => <button type="button" key={scenario.id} aria-current={selectedNode?.id === (scenario.canonicalId ?? scenario.id) ? "true" : undefined} onClick={() => {
        // Focus can scroll the list before the browser delivers its scroll event.
        listScroll.current = listPanel.current?.scrollTop ?? listScroll.current;
        onSelect(scenario.id);
      }}>{scenario.label}{diff ? ` · ${diff.nodeStatus[scenario.id] ?? "unchanged"}` : ""}</button>)}</div>
    </aside>;
  }

  if (!selectedNode) {
    return (
      <aside id="inspector-details" className="panel panel-right panel-row" aria-label="Node details">
        {tabs}
        <h2>Selection</h2>
        <p className="muted">Select a node to inspect source and connections.</p>
      </aside>
    );
  }

  const showingBefore = Boolean(previousNode && oldVersionId === currentNode?.id) || diff?.nodeStatus[selectedNode.id] === "removed";
  const detailsProject = showingBefore ? connectionsBefore(project, diff) : connectionsAfter(project, diff);
  const nodeById = new Map(detailsProject.nodes.map((node) => [node.id, node]));
  const connections = detailsProject.edges.filter((edge) => {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    return isBehaviorConnection(edge.kind) && source && target && source.type !== "gwt" && target.type !== "gwt";
  });
  const incoming = connections.filter((edge) => edge.target === selectedNode.id);
  const outgoing = connections.filter((edge) => edge.source === selectedNode.id);
  const fieldNames = parseFieldNames(selectedNode.fields);
  // A timeline occurrence has an id of its own; edges and findings name the definition's.
  const definition = nodeById.get(selectedNode.canonicalId ?? selectedNode.id);
  const trace = definition && fieldTrace(definition, detailsProject);
  const shownFindings = showingBefore && definition ? oldVersionFindings(findings, definition, trace) : findings;
  const modelId = project.graphSidecar?.model?.id ?? "event_model";
  const reference = `em://${modelId}/${selectedNode.id}`;
  const yaml = selectedNode.raw ?? selectedNode.fields ?? selectedNode.description ?? selectedNode.label;
  const connectedContext = [
    `Reference: ${reference}`,
    `Node: ${selectedNode.label} (${selectedNode.type})`,
    `Source: ${selectedNode.sourcePath ?? "unknown"}`,
    "",
    "Incoming:",
    ...(incoming.length === 0 ? ["- none"] : incoming.map((edge) => `- ${nodeById.get(edge.source)?.label ?? edge.source} -> ${selectedNode.label}`)),
    "",
    "Outgoing:",
    ...(outgoing.length === 0 ? ["- none"] : outgoing.map((edge) => `- ${selectedNode.label} -> ${nodeById.get(edge.target)?.label ?? edge.target}`)),
    "",
    "Source excerpt:",
    yaml
  ].join("\n");
  const prompt = `Please update this event model node.\n\nReference:\n${reference}\n\nSource path:\n${selectedNode.sourcePath ?? "unknown"}\n\nCurrent context:\n${yaml}\n\nGoal:\n`;

  return (
    <aside id="inspector-details" className={`panel panel-right ${selectedNode.type === "gwt" ? "gwt-panel" : ""} ${collapsed ? "panel-row" : ""}`} aria-label="Node details" onKeyDown={stopPanelKeys} onKeyUp={stopPanelKeys}>
      <InspectorTabs tab={tab} onTab={onTab} toggle={collapsible && selectedNode.type !== "gwt" ? <button type="button" className="icon-button inspector-toggle" aria-expanded={!collapsed} aria-label="Node details" title={collapsed ? "Show details" : "Hide details"} onClick={() => setFoldedSelection(collapsed ? undefined : selection)}><span className="chevron-icon" aria-hidden="true" /></button> : undefined} />
      {selectedNode.type === "gwt" ? <div className="gwt-panel-actions"><button type="button" onClick={() => onGwtList(selectedNode.id)}>All scenarios</button><button type="button" onClick={onClose}>Close</button></div> : null}
      <div className="panel-heading">
        <h2 className={selectedNode.type === "slice" ? "slice-name" : undefined}>{selectedNode.label}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={() => onFocusNode(selectedNode.id)}
          aria-label="Focus selected node"
          title="Focus selected node (Shift+2 on the canvas)"
        >
          <span className="target-icon" aria-hidden="true" />
        </button>
      </div>
      {diff && currentNode ? <p>{diff.nodeStatus[currentNode.id]} · {showingBefore ? "Old version" : "New version"}</p> : null}
      {diff && currentNode && previousNode && !showingBefore ? <NodeChanges before={previousNode} after={selectedNode} connections={changedConnections(project, diff, currentNode.id)} /> : null}
      {previousNode ? <div className="gwt-panel-actions" role="group" aria-label="Node version"><button type="button" aria-pressed={oldVersionId !== currentNode?.id} onClick={() => onVersion(undefined)}>New version</button><button type="button" aria-pressed={oldVersionId === currentNode?.id} onClick={() => onVersion(currentNode?.id)}>Old version</button></div> : null}
      {selectedNode.type === "gwt" ? <section aria-label="Scenario details">
        {selectedNode.description ? <p>{selectedNode.description}</p> : null}
        <GwtStepList title="Given" items={selectedNode.given} />
        <GwtStepList title="When" items={selectedNode.when} />
        <GwtStepList title="Then" items={selectedNode.then} />
        <p className="muted">YAML below is the source slice, not an individual scenario excerpt.</p>
      </section> : null}
      <div className="meta-row"><span>Type</span><strong>{selectedNode.type}</strong></div>
      <SliceStatusRow project={project} diff={diff} path={selectedNode.sourcePath} showingBefore={showingBefore} />
      {occurrenceNode ? <section className="occurrence-panel" aria-label="Slice occurrence">
        <h3>Screen state</h3>
        <p><strong>{occurrenceNode.screenState?.name ?? "No screen state"}</strong>{occurrenceNode.screenState ? <code>{occurrenceNode.screenState.id}</code> : null}</p>
        {occurrenceNode.screenState?.values ? <pre>{JSON.stringify(occurrenceNode.screenState.values, null, 2)}</pre> : null}
        <div className="meta-row"><span>Occurrence</span><code>{occurrenceNode.occurrenceId}</code></div>
        <div className="meta-row"><span>Definition</span><code>{occurrenceNode.sourcePath}</code></div>
        <h3>Same definition</h3>
        <div className="occurrence-list">
          {occurrenceNodes.map((node) => <button type="button" key={node.id} aria-current={node.occurrenceId === occurrenceNode.occurrenceId ? "true" : undefined} onClick={() => onSelectOccurrence(node.id)}>
            <span>{node.screenState?.name ?? node.stepId ?? node.occurrenceId}</span>
            <small>{node.stepId}</small>
          </button>)}
        </div>
      </section> : null}
      {showScenes && occurrenceNode?.occurrenceId ? <SceneLinkDetails project={project} node={selectedNode} occurrenceId={occurrenceNode.occurrenceId} onScene={onScene} /> : null}
      <ActorChips node={selectedNode} />
      <ScreenLink node={selectedNode} />
      {mock ? <ScreenMock mock={mock} detail /> : null}
      {selectedNode.externalIO?.length ? <section aria-label="External input and output">
        <h3>External input and output</h3>
        <ul>{externalIOLines(selectedNode).map((line, index) => <li key={index}>{line}</li>)}</ul>
      </section> : null}
      <div className="meta-row"><span>Reference</span><code>{reference}</code></div>
      {selectedNode.sourcePath ? <div className="meta-row"><span>Source</span><code>{selectedNode.sourcePath}</code></div> : null}
      <details className="copy-section">
        <summary>
          <span>Copy for LLM</span>
          {copied ? <strong className="copy-feedback" aria-live="polite">Copied {copied}</strong> : null}
        </summary>
        <div className="copy-actions">
          <CopyAction
            label="Reference"
            description="Stable em:// node handle"
            value={reference}
            copiedKey="reference"
            onCopy={copyPanelText}
          />
          <CopyAction
            label="YAML"
            description={selectedNode.type === "gwt" ? "Source YAML for the whole slice" : "Source excerpt for this node"}
            value={yaml}
            copiedKey="YAML"
            onCopy={copyPanelText}
          />
          <CopyAction
            label="Context"
            description="Reference plus incoming/outgoing links"
            value={connectedContext}
            copiedKey="context"
            onCopy={copyPanelText}
          />
          <CopyAction
            label="Edit prompt"
            description="Prompt scaffold for asking an LLM to edit"
            value={prompt}
            copiedKey="prompt"
            onCopy={copyPanelText}
          />
        </div>
      </details>
      {selectedNode.type === "event" && onOpenProducer ? <section className="event-producers" aria-label="Event producers">
        <h3>Event producers</h3>
        {eventProducers(project, selectedNode.id).length === 0 ? <p>No producer is modeled for this event.</p> : eventProducers(project, selectedNode.id).map((producer) =>
          <button type="button" key={producer.commandId} onClick={() => onOpenProducer(selectedNode.id, producer)}>
            Open producer · {producer.commandName}{producer.storyName ? ` · ${producer.storyName}` : ""}
          </button>)}
      </section> : null}
      <h3>Connections</h3>
      <div className="connection-list">
        <strong>Incoming</strong>
        {incoming.length === 0 ? <p className="muted">None</p> : incoming.map((edge) => (
          <button
            type="button"
            className="connection-button"
            key={edge.id}
            onClick={() => onSelect(edge.source)}
            onMouseEnter={() => onPreviewConnection(edge.id)}
            onMouseLeave={onClearPreview}
            onFocus={() => onPreviewConnection(edge.id)}
            onBlur={onClearPreview}
          >
            <span>{nodeById.get(edge.source)?.label ?? edge.source}</span>
          </button>
        ))}
        <strong>Outgoing</strong>
        {outgoing.length === 0 ? <p className="muted">None</p> : outgoing.map((edge) => (
          <button
            type="button"
            className="connection-button"
            key={edge.id}
            onClick={() => onSelect(edge.target)}
            onMouseEnter={() => onPreviewConnection(edge.id)}
            onMouseLeave={onClearPreview}
            onFocus={() => onPreviewConnection(edge.id)}
            onBlur={onClearPreview}
          >
            <span>{nodeById.get(edge.target)?.label ?? edge.target}</span>
          </button>
        ))}
      </div>
      {selectedNode.type === "command" || selectedNode.type === "event" || selectedNode.type === "query" ? (
        <>
          <h3>Fields</h3>
          <div className="field-panel">
            {fieldNames.length === 0 ? (
              <p className="field-empty">No fields documented.</p>
            ) : (
              <div className={trace ? "field-list field-sources" : "field-list"}>
                {fieldNames.map((fieldName) => {
                  const traced = trace?.fields.find((item) => item.field === fieldName);
                  const chip = (
                    <button
                      type="button"
                      key={fieldName}
                      className={[selectedFieldName === fieldName ? "selected" : "", traced && !traced.sourced ? "unsourced" : ""].join(" ").trim()}
                      onClick={() => onSelectField(fieldName)}
                    >
                      {fieldName}
                    </button>
                  );
                  return traced ? <div className="field-source-row" key={fieldName}>{chip}<FieldOrigins key={`${selectedNode.id}:${showingBefore}`} traced={traced} /></div> : chip;
                })}
              </div>
            )}
            {selectedFieldName ? (
              <button type="button" className="clear-field" onClick={onClearField}>
                Clear field focus
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      <h3>Findings</h3>
      {shownFindings.length === 0 ? <p className="muted">No findings for this node.</p> : shownFindings.map((finding) => (
        <div className={`finding finding-${finding.severity}`} key={finding.id}>
          <strong>{finding.check}</strong>
          <span>{finding.message}</span>
        </div>
      ))}
      <h3>{selectedNode.type === "gwt" ? "Source slice YAML" : "Source"}</h3>
      <pre>{yaml}</pre>
    </aside>
  );
}

function fieldTrace(node: ProjectNode, project: ReturnType<typeof connectionsAfter>): FieldTrace | undefined {
  if (node.type !== "query" && node.type !== "event") return undefined;
  const nodes = project.nodes as Parameters<typeof fieldTracer>[0];
  return fieldTracer(nodes, project.edges as Parameters<typeof fieldTracer>[1])(node as Parameters<ReturnType<typeof fieldTracer>>[0]);
}

function FieldOrigins({ traced }: { traced: FieldTrace["fields"][number] }) {
  const [expanded, setExpanded] = useState(false);
  // The field's own name adds nothing to where it comes from.
  const origins = traced.origins.map((origin) => ({ ...origin, text: origin.text.endsWith(`.${traced.field}`) ? origin.text.slice(0, -traced.field.length - 1) : origin.text }));
  const sound = origins.filter((origin) => !origin.broken).map((origin) => origin.text);
  const folds = sound.length > 2;
  return (
    <span className="field-origins">
      {sound.length ? <span>← {folds && !expanded ? sound[0] : sound.join(", ")}</span> : null}
      {folds ? <button type="button" aria-expanded={expanded} aria-label={`All ${sound.length} sources of ${traced.field}`} onClick={() => setExpanded(!expanded)}>{expanded ? "Show fewer" : `+${sound.length - 1}`}</button> : null}
      {!traced.sourced ? <strong>No source</strong> : null}
      {origins.filter((origin) => origin.broken).map((origin, index) => <span className="field-origin-broken" key={index}>Broken: {origin.text} ({origin.broken})</span>)}
    </span>
  );
}

function ValidationButton({ report, open, onOpen }: { report?: ValidationReport; open: boolean; onOpen: () => void }) {
  const errors = report?.errors ?? 0;
  const warnings = report?.warnings ?? 0;
  const total = errors + warnings;

  return (
    <button
      type="button"
      className={`validation-fab ${errors > 0 ? "has-errors" : warnings > 0 ? "has-warnings" : ""}`}
      onClick={onOpen}
      aria-expanded={open}
      aria-controls="validation-panel"
      title="Open validation"
    >
      <span aria-hidden="true">!</span>
      {total > 0 ? <strong aria-label={`${total} validation findings`}>{total}</strong> : null}
    </button>
  );
}

function CanvasOverlays({
  narrow,
  report,
  onSelect,
  open,
  onOpen,
  onClose
}: {
  narrow: boolean;
  report?: ValidationReport;
  onSelect: (nodeId: string) => void;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <>
      {narrow ? null : <div className="canvas-corner">
        <ValidationButton report={report} open={open} onOpen={onOpen} />
        <div className="canvas-navigation-help" aria-hidden="true">Space + drag to pan · Scroll to pan · Shift to pan sideways · ⌘/Ctrl + scroll to zoom<br />+ / − Zoom · Shift+1 Fit View · Shift+2 Focus selection</div>
      </div>}
      {open ? (
        <aside className="panel validation-drawer" id="validation-panel">
          <div className="panel-heading">
            <h2>Validation</h2>
            <button type="button" className="panel-close" onClick={onClose} aria-label="Close validation">Close</button>
          </div>
          {!report ? <p className="muted">Loading validation...</p> : (
            <>
              <div className="status-row">
                <span className="status error">{report.errors} errors</span>
                <span className="status warning">{report.warnings} warnings</span>
              </div>
              <div className="findings-list">
                {report.findings.length === 0 ? <p className="muted">No validation findings.</p> : report.findings.map((finding) => (
                  <div className={`finding finding-${finding.severity}`} key={finding.id}>
                    <div className="finding-header">
                      <strong>{finding.check}</strong>
                      {finding.nodeId ? (
                        <button type="button" onClick={() => onSelect(finding.nodeId!)}>Focus</button>
                      ) : null}
                    </div>
                    <span>{finding.message}</span>
                    {finding.path ? <code>{finding.path}</code> : null}
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>
      ) : null}
    </>
  );
}

function motionDuration(ms: number) {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}

type HistoryActions = {
  remember: (entry?: HistoryEntry) => void;
  prune: (project: EventModelProject) => void;
  clear: () => void;
};

// A Fit only changes the camera. Recording it must not render the entire workspace on the first frame.
function HistoryButtons({ ref, visit }: {
  ref: React.Ref<HistoryActions>;
  visit: (entry: HistoryEntry) => HistoryEntry | undefined;
}) {
  const [back, setBack] = useState<HistoryEntry[]>([]);
  const [forward, setForward] = useState<HistoryEntry[]>([]);
  React.useImperativeHandle(ref, () => ({
    remember(entry) {
      if (entry) setBack((stack) => [...stack, entry]);
      setForward([]);
    },
    prune(project) {
      const valid = (item: HistoryEntry) => item.kind !== "selection" || resolveSelection(project, item.selection);
      setBack((stack) => stack.filter(valid));
      setForward((stack) => stack.filter(valid));
    },
    clear() {
      setBack([]);
      setForward([]);
    }
  }), []);
  const move = (direction: "back" | "forward") => {
    const entry = (direction === "back" ? back : forward).at(-1);
    if (!entry) return;
    const next = traverseHistory(back, forward, direction, visit(entry));
    setBack(next.back);
    setForward(next.forward);
  };
  return <div className="segmented toolbar-history" aria-label="Selection history">
    <button type="button" disabled={back.length === 0} onClick={() => move("back")} aria-label="Back" title="Back">←</button>
    <button type="button" disabled={forward.length === 0} onClick={() => move("forward")} aria-label="Forward" title="Forward">→</button>
  </div>;
}

function FlowWorkspace() {
  const [project, setProject] = useState<EventModelProject>();
  const [report, setReport] = useState<ValidationReport>();
  const [diff, setDiff] = useState<GraphDiff>();
  const [timelineId, setTimelineId] = useState<string | undefined>(() => window.__EMVIZ_EXPORT__?.timelineId);
  const [mapOpen, setMapOpen] = useState(() => Boolean(window.__EMVIZ_EXPORT__?.mapOpen));
  const [edgeVisibility, setEdgeVisibility] = useState<"auto" | "intra-slice" | "all">("auto");
  const [collapsedByScope, setCollapsedByScope] = useState<Map<string, ReadonlySet<string>>>(() => new Map());
  const collapseKey = project ? canvasStorageKey(project, timelineForView(timelineId, Boolean(diff))) : "";
  const restoredCollapsed = useMemo(() => collapseKey ? readCollapsedStories(collapseKey) : new Set<string>(), [collapseKey]);
  const collapsedStoryIds = collapsedByScope.get(collapseKey) ?? restoredCollapsed;
  const changeCollapsedStories = useCallback((ids: ReadonlySet<string>) => {
    if (!collapseKey) return;
    setCollapsedByScope((current) => new Map(current).set(collapseKey, ids));
    writeCollapsedStories(collapseKey, ids);
  }, [collapseKey]);
  const toggleStory = useCallback((id: string) => {
    const ids = new Set(collapsedStoryIds);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    changeCollapsedStories(ids);
  }, [changeCollapsedStories, collapsedStoryIds]);
  const [sourceMode, setSourceMode] = useState<"remote" | "local">("remote");
  const [importedMocks, setImportedMocks] = useState<CurrentMockTable | "loading">();
  const [laneViewByScope, setLaneViewByScope] = useState<Map<string, LaneView>>(() => new Map());
  // The Stories menu and links between places work only on a running Current.
  const runningCurrent = sourceMode === "remote" && !diff && !window.__EMVIZ_EXPORT__;
  const laneViewFor = useCallback((timeline: string | undefined): LaneView => {
    if (!project) return "expanded";
    const key = canvasStorageKey(project, timeline, "lane-view");
    return laneViewByScope.get(key) ?? readLaneView(key);
  }, [laneViewByScope, project]);
  const laneView = laneViewFor(timelineForView(timelineId, Boolean(diff)));
  const [diffFilter, setDiffFilter] = useState<DiffFilter>("all");
  const [actorFilter, setActorFilter] = useState<ActorFilter>({ actorIds: [], includeUnassigned: false });
  const actorProjectRoot = useRef<string | undefined>(undefined);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "import">("loading");
  const [importError, setImportError] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuTrigger.current?.focus();
  }, []);
  const [exportState, setExportState] = useState<"idle" | "exporting">("idle");
  const [exportError, setExportError] = useState<string>();
  const [feedbackWorkspace, setFeedbackWorkspace] = useState<FeedbackWorkspace>(() => {
    try {
      return restoreFeedbackWorkspace(sessionStorage.getItem("emviz:feedback-workspace:v1"));
    } catch {
      return emptyFeedbackWorkspace();
    }
  });
  const { drafts, queue } = feedbackWorkspace;
  const [storageWarning, setStorageWarning] = useState<string>();
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("details");
  const narrow = useNarrowWindow();
  const [oldVersionId, setOldVersionId] = useState<string>();
  const setQueue = useCallback<React.Dispatch<React.SetStateAction<FeedbackQueue>>>((update) => {
    setFeedbackWorkspace((current) => {
      const next = typeof update === "function" ? update(current.queue) : update;
      return next === current.queue ? current : { ...current, queue: next };
    });
  }, []);
  useEffect(() => {
    if (feedbackWorkspace.recoveryWarning) {
      setStorageWarning(feedbackWorkspace.recoveryWarning);
      return;
    }
    try {
      sessionStorage.setItem("emviz:feedback-workspace:v1", serializeFeedbackWorkspace(feedbackWorkspace));
      setStorageWarning(undefined);
    } catch {
      setStorageWarning("Browser storage is unavailable. Your drafts and Queue are kept in this tab, but reloading the page may lose them.");
    }
  }, [feedbackWorkspace]);
  const [selection, setSelection] = useState<NodeSelection>();
  const [gwtListSelection, setGwtListSelection] = useState<NodeSelection>();
  const selectedId = resolveSelection(project, selection)?.id;
  const selectedOccurrenceId = selection?.occurrenceId;
  const gwtListId = resolveSelection(project, gwtListSelection)?.id;
  const gwtOpener = useRef<HTMLElement | null>(null);
  const history = useRef<HistoryActions>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string>();
  const [selectedFieldName, setSelectedFieldName] = useState<string>();
  const [validationOpen, setValidationOpen] = useState(false);
  const { setCenter, fitView, getNodes, getNodesBounds, screenToFlowPosition, getInternalNode, getViewport, setViewport } = useReactFlow();
  const [minZoom, setMinZoom] = useState(FIT_MIN_ZOOM);
  const fitCanvas = useCallback((opening = false, floor = CANVAS_MIN_ZOOM) => {
    const labels = [...document.querySelectorAll<HTMLElement>(".scene-branch-label")];
    const nodes = getNodes().filter((node) => !node.hidden);
    if (!nodes.length) return;
    const bounds = getNodesBounds(nodes);
    let left = bounds.x, top = bounds.y, right = bounds.x + bounds.width, bottom = bounds.y + bounds.height;
    const paths = [...document.querySelectorAll<SVGPathElement>(".react-flow__edge.scene-branch .react-flow__edge-path")];
    for (const element of [...labels, ...paths]) {
      const rect = element.getBoundingClientRect();
      const a = screenToFlowPosition({ x: rect.left, y: rect.top });
      const b = screenToFlowPosition({ x: rect.right, y: rect.bottom });
      left = Math.min(left, a.x); top = Math.min(top, a.y);
      right = Math.max(right, b.x); bottom = Math.max(bottom, b.y);
    }
    const canvas = document.querySelector<HTMLElement>(".react-flow");
    if (!canvas) return fitView(FIT_OPTIONS);
    const diagram = { x: left, y: top, width: right - left, height: bottom - top };
    const bands = [...canvas.querySelectorAll<HTMLElement>(".lane-band")];
    let viewport;
    if (opening) {
      viewport = getViewportForBounds(diagram, canvas.clientWidth, canvas.clientHeight, floor, CANVAS_MAX_ZOOM, FIT_OPTIONS.padding);
      // The lanes of an open Slice start left of every node, and a name with no room beside its lane may not be drawn.
      const lanesLeft = Math.min(left, ...bands.map((band) => screenToFlowPosition({ x: band.getBoundingClientRect().left, y: 0 }).x));
      // Below CANVAS_MIN_ZOOM a lane one card high is too short to show its name, so a wider model opens at its first Story, or a diff at its first change.
      viewport.x = Math.max(viewport.x, LANE_LABEL_GUTTER + 8 - lanesLeft * viewport.zoom);
      viewport.y = Math.max(viewport.y, 24 - top * viewport.zoom);
      const changes: CanvasBox[] = [], statusChanges: CanvasBox[] = [], slices: CanvasBox[] = [];
      for (const node of nodes as Node<CustomNodeData>[]) {
        const box = { ...node.position, width: node.measured?.width ?? node.initialWidth ?? 0, height: node.measured?.height ?? node.initialHeight ?? 0 };
        if (node.data.projectNode.type === "slice") slices.push(box);
        if ((node.data.diffStatus && node.data.diffStatus !== "unchanged") || node.data.insideChanges?.length) changes.push(box);
        if (node.data.statusChanged || node.data.insideStatusChanges) statusChanges.push(box);
      }
      Object.assign(viewport, openAtFirstChange(viewport, changes.length ? changes : statusChanges, slices, { width: canvas.clientWidth, height: canvas.clientHeight }, right, LANE_LABEL_GUTTER + 8));
    } else {
      const current = getViewport();
      const pane = canvas.getBoundingClientRect();
      const controls = canvas.querySelector(".react-flow__controls")?.getBoundingClientRect();
      const tallestLane = Math.max(0, ...bands.map((band) => band.offsetHeight));
      const labelWidth = Math.max(0, ...[...canvas.querySelectorAll<HTMLElement>("[data-lane-measure]")].map((label) => label.offsetWidth));
      const inset = Math.max(0, (document.querySelector(".canvas-notices")?.getBoundingClientRect().bottom ?? 0) - pane.top);
      if (!canvas.clientWidth || canvas.clientHeight <= inset) return;
      viewport = fitDiagram(diagram, { width: canvas.clientWidth, height: canvas.clientHeight - inset }, tallestLane, controls && {
        x: controls.left - pane.left, y: controls.top - pane.top - inset, width: controls.width, height: controls.height
      }, labelWidth);
      viewport.y += inset;
      if (Math.abs(current.x - viewport.x) < 0.01 && Math.abs(current.y - viewport.y) < 0.01 && Math.abs(current.zoom - viewport.zoom) < 1e-7) return;
      history.current?.remember({ kind: "viewport", viewport: current });
    }
    setMinZoom(Math.min(FIT_MIN_ZOOM, viewport.zoom));
    return setViewport(viewport, { duration: motionDuration(220), interpolate: "linear" });
  }, [fitView, getNodes, getNodesBounds, getViewport, screenToFlowPosition, setViewport]);
  const onMap = mapOpen && !diff && Boolean(project?.businessMap);
  const [travelNotice, setTravelNotice] = useState<string>();
  const pendingViewport = useRef<CanvasPlace | { sliceId: string } | { storyIds: string[] } | undefined>(undefined);
  const [view, setView] = useState<FeedbackView>("current");
  const session = useFeedbackSession(!window.__EMVIZ_EXPORT__ && sourceMode === "remote" && loadState !== "import", view);
  const currentMocks = sourceMode === "remote" && session.snapshotView === "current" && !session.snapshot?.stale
    ? session.snapshot?.mocks : undefined;
  const mockRevision = currentMocks && (session.snapshot?.mockRevision ?? true);
  const appliedSnapshot = useRef<({ key: string } & DisplayedModel) | undefined>(undefined);
  // State, because images that arrive after their model change nothing else that would redraw.
  const [appliedMocks, setAppliedMocks] = useState<CurrentMockTable>();
  const importController = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => importController.current?.abort(), []);
  const mockView = useMemo<MockView>(() => {
    const savedView = window.__EMVIZ_EXPORT__;
    if (diff || savedView?.diff || view !== "current") return { kind: "diff" };
    if (sourceMode === "local") return { kind: "current", mocks: importedMocks === "loading" ? undefined : importedMocks };
    const liveMocks = mockRevision && project === appliedSnapshot.current?.project ? appliedMocks : undefined;
    return { kind: "current", mocks: savedView ? (project === savedView.project ? savedView.mocks : undefined) : liveMocks };
  }, [appliedMocks, diff, importedMocks, mockRevision, project, sourceMode, view]);
  useEffect(() => {
    if (session.snapshot) setQueue((current) => reconcileFeedbackQueue(current, session.snapshot!));
  }, [session.snapshot, setQueue]);
  const [diskNotice, setDiskNotice] = useState<DiskUpdate>();
  const snapshotKey = session.snapshot ? JSON.stringify([
    session.snapshot.sessionId, session.snapshot.revision, view, session.snapshot.feedback.request?.id, session.snapshot.feedback.status,
    mockRevision
  ]) : undefined;
  const displayedSession: SessionController = {
    ...session,
    connection: sourceMode !== "remote" || window.__EMVIZ_EXPORT__ ? "unavailable" : session.connection === "live" && snapshotKey && appliedSnapshot.current?.key !== snapshotKey ? "checking" : session.connection
  };

  useEffect(() => {
    if (window.__EMVIZ_EXPORT__?.project) {
      setProject(window.__EMVIZ_EXPORT__.project);
      setReport(window.__EMVIZ_EXPORT__.report);
      setDiff(window.__EMVIZ_EXPORT__.diff);
      setLoadState("ready");
      window.setTimeout(() => void fitCanvas(true), 50);
      return;
    }

    if (sourceMode === "local" || session.connection !== "unavailable") return;
    let cancelled = false;
    void Promise.all([
      apiFetch("/api/model").then((res) => res.json()),
      apiFetch("/api/validation").then((res) => res.ok ? res.json() : undefined).catch(() => undefined),
      apiFetch("/api/diff").then((res) => res.ok ? res.json() : undefined).catch(() => undefined)
    ]).then(([model, validation, diffPayload]) => {
      if (cancelled) return;
      if (!model || !Array.isArray(model.nodes) || !Array.isArray(model.edges)) throw new Error("No project server is available.");
      history.current?.prune(model);
      setProject(model);
      setReport(validation);
      setDiff(diffPayload);
      setLoadState("ready");
      window.setTimeout(() => void fitCanvas(true), 50);
    }).catch(() => {
      if (!cancelled) setLoadState("import");
    });
    return () => { cancelled = true; };
  }, [fitCanvas, session.connection, sourceMode]);

  useEffect(() => {
    const snapshot = session.snapshot;
    if (!snapshot || session.snapshotView !== view) return;
    const key = snapshotKey!;
    if (appliedSnapshot.current?.key === key) return;
    const firstSnapshot = !appliedSnapshot.current;
    if (appliedSnapshot.current && appliedSnapshot.current.view !== view) setDiskNotice(undefined);
    if (appliedSnapshot.current && appliedSnapshot.current.sessionId !== snapshot.sessionId) {
      setSelection(undefined);
      setGwtListSelection(undefined);
      setActorFilter({ actorIds: [], includeUnassigned: false });
      history.current?.clear();
      setSelectedFieldName(undefined);
    }
    const displayedModel: DisplayedModel = { sessionId: snapshot.sessionId, view, displayedRevision: snapshot.displayedRevision, project: snapshot.project, diff: snapshot.diff };
    const update = diskUpdate(appliedSnapshot.current, displayedModel);
    if (update) setDiskNotice(update);
    appliedSnapshot.current = { key, ...displayedModel };
    setAppliedMocks(view === "current" ? currentMocks : undefined);
    history.current?.prune(snapshot.project);
    setProject(snapshot.project);
    setReport(snapshot.validation);
    setDiff(snapshot.diff);
    setLoadState("ready");
    setHoveredEdgeId(undefined);
    if (firstSnapshot) {
      window.setTimeout(() => void fitCanvas(true), 50);
    }
  }, [fitCanvas, currentMocks, session.snapshot, session.snapshotView, snapshotKey, view]);

  useEffect(() => {
    if (!diskNotice) return;
    const timer = window.setTimeout(() => setDiskNotice(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [diskNotice]);
  const draft = session.snapshot?.draft;
  const draftBusy = session.snapshot?.feedback.status === "queued" || session.snapshot?.feedback.status === "working";
  const shownDraft = useRef<string | undefined>(undefined);
  const [draftError, setDraftError] = useState<string>();
  useEffect(() => {
    if (!session.snapshot || draftBusy) return;
    // A new proposal opens itself once; the person can leave it and come back.
    if (draft && shownDraft.current !== draft.id) {
      shownDraft.current = draft.id;
      setDraftError(undefined);
      setView("draft");
      setDiffFilter("all");
    } else if (!draft && shownDraft.current) {
      shownDraft.current = undefined;
      setDraftError(undefined);
      setView("current");
      setDiffFilter("all");
    }
  }, [session.snapshot, draft, draftBusy]);
  const conflictKey = draft?.conflicts.join("\n");
  // A refusal stops being true once the files it named change again.
  useEffect(() => setDraftError(undefined), [conflictKey]);
  const decide = (action: "apply" | "discard") => {
    if (!draft) return;
    setDraftError(undefined);
    void session.command(action, { draft: draft.id }).catch((caught) => setDraftError(errorMessage(caught)));
  };
  const failure = loadFailure(session.snapshot);
  const showTurnNotice = changedAfterReply(session.snapshot, view);

  const availableActors = useMemo(() => project ? actorOptions(project, diff?.previousNodes) : [], [project, diff?.previousNodes]);
  const hasUnassigned = Boolean(project?.nodes.some((node) => node.type === "screen" && !node.actors?.length) ||
    Object.values(diff?.previousNodes ?? {}).some((node) => node.type === "screen" && !node.actors?.length));
  useEffect(() => {
    if (!project) return;
    const newRoot = actorProjectRoot.current !== project.root;
    actorProjectRoot.current = project.root;
    setActorFilter((current) => newRoot ? { actorIds: [], includeUnassigned: false } : pruneActorFilter(project, current, diff?.previousNodes));
  }, [project, diff?.previousNodes]);

  useEffect(() => {
    if (!project) return;
    if (selection && !resolveSelection(project, selection)) setSelection(undefined);
    if (gwtListSelection && !resolveSelection(project, gwtListSelection)) setGwtListSelection(undefined);
  }, [project, selection, gwtListSelection]);

  const selectedNode = useMemo(() => project?.nodes.find((node) => node.id === selectedId), [project, selectedId]);
  const draftSessionId = session.snapshot?.sessionId;
  const draftKey = draftSessionId && selectedNode ? feedbackDraftKey(draftSessionId, selectedNode) : undefined;
  useEffect(() => setOldVersionId(undefined), [draftKey]);
  const changeDraft = (message: string, expectedMessage?: string) => {
    if (!draftSessionId || !selectedNode) return;
    setFeedbackWorkspace((current) => ({ ...current, drafts: updateFeedbackDraft(current.drafts, draftSessionId, selectedNode, message, expectedMessage) }));
  };
  const selectedFindings = useMemo(
    () => report?.findings.filter((finding) => finding.nodeId === selectedId) ?? [],
    [report, selectedId]
  );
  const fieldFlows = useMemo(() => project ? buildFieldFlows(project) : new Map<string, FieldFlow>(), [project]);
  const projectedProject = useMemo(() => project ? projectTimeline(project, project.timelines?.find((item) => item.id === timelineForView(timelineId, Boolean(diff)))) : undefined, [project, timelineId, diff]);
  const selectedViewNode = selectedOccurrenceId
    ? projectedProject?.nodes.find((node) => node.canonicalId === selectedId && node.occurrenceId === selectedOccurrenceId)
    : projectedProject?.nodes.find((node) => node.id === selectedId);
  const fieldEdgeIds = useMemo(() => fieldFlowEdgeIdsForField(fieldFlows, selectedFieldName), [fieldFlows, selectedFieldName]);
  const focusCanonicalEdges = Boolean(hoveredEdgeId || fieldEdgeIds);
  const focusedEdgeIds = useMemo(() => {
    if (hoveredEdgeId) return new Set([hoveredEdgeId]);
    if (fieldEdgeIds) return fieldEdgeIds;
    if (!projectedProject || !selectedViewNode) return undefined;
    return new Set(projectedProject.edges.filter((edge) => isBehaviorConnection(edge.kind) &&
      (edge.source === selectedViewNode.id || edge.target === selectedViewNode.id)).map((edge) => edge.id));
  }, [fieldEdgeIds, hoveredEdgeId, projectedProject, selectedViewNode]);
  const [nodeMeasurements, setNodeMeasurements] = useState<ReadonlyMap<string, { width: number; height: number }>>(new Map());
  const screenHeights = useMemo(() => new Map([...nodeMeasurements].map(([id, size]) => [id, size.height])), [nodeMeasurements]);
  const [headerHeights, setHeaderHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const reportHeader = useCallback((id: string, height: number) =>
    setHeaderHeights((current) => current.get(id) === height ? current : new Map(current).set(id, height)), []);
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const measuredIds = new Set(projectedProject?.nodes.filter((node) => ["screen", "processor", "command", "query", "event"].includes(node.type)).map((node) => node.id));
    setNodeMeasurements((current) => {
      let next: Map<string, { width: number; height: number }> | undefined;
      for (const change of changes) {
        if (change.type !== "dimensions" || !change.dimensions || !measuredIds.has(change.id)) continue;
        const known = (next ?? current).get(change.id);
        if (known?.width === change.dimensions.width && known.height === change.dimensions.height) continue;
        (next ??= new Map(current)).set(change.id, change.dimensions);
      }
      return next ?? current;
    });
  }, [projectedProject]);
  const flow = useMemo(
    () => project ? toFlow(project, selectedId, {
      screenHeights,
      headerHeights,
      extraScreenHeight: (node) => mockForNode(mockView, node) ? canvasMockSpace : 0,
      timelineId: timelineForView(timelineId, Boolean(diff)),
      edgeVisibility,
      collapsedStoryIds,
      focusedEdgeIds,
      focusCanonicalEdges,
      edgeFieldFlows: fieldFlows,
      selectedFieldName,
      onSelectField: setSelectedFieldName,
      diffNodeStatus: diff?.nodeStatus,
      diffEdgeStatus: diff?.edgeStatus,
      diffFilter,
      actorFilter,
      previousNodes: diff?.previousNodes,
      statusChanges: diff?.statusChanges,
      laneView,
      selectedOccurrenceId
    }) : { nodes: [], edges: [], bands: [], externalMarkers: [], counts: { stories: 0, slices: 0, events: 0 }, occurrences: 0 },
    [laneView, screenHeights, headerHeights, mockView, timelineId, edgeVisibility, collapsedStoryIds, actorFilter, diff?.previousNodes, diff?.statusChanges, diff?.edgeStatus, diff?.nodeStatus, diffFilter, fieldFlows, focusedEdgeIds, focusCanonicalEdges, project, selectedFieldName, selectedId, selectedOccurrenceId]
  );
  const [statusFilter, setStatusFilter] = useState<string>();
  // A diff draws no status color or count, only the changes.
  const statusDefinitions = diff ? undefined : project?.sliceStatuses;
  const viewTally = useMemo(() => statusDefinitions && projectedProject ? tallySlices(statusDefinitions, projectedProject.slices) : undefined, [statusDefinitions, projectedProject]);
  // A filter whose state left the view would dim everything with no pressed button to undo it.
  const activeStatusFilter = viewTally?.states.some(({ state }) => state.key === statusFilter) ? statusFilter : undefined;
  // Under an Actor filter the state buttons and dimming speak of the Slices on screen; completion stays overall.
  const actorSlices = useMemo(() => {
    if (!statusDefinitions || !projectedProject || (actorFilter.actorIds.length === 0 && !actorFilter.includeUnassigned)) return undefined;
    const { nodeIds } = actorVisibility(projectedProject, actorFilter, diff?.previousNodes);
    const { sliceByNode } = canvasMembership(projectedProject);
    const keys = new Set(projectedProject.nodes.filter((node) => node.type === "slice" && nodeIds.has(node.id)).map((node) => sliceByNode.get(node.id)));
    return projectedProject.slices.filter((slice) => keys.has(viewSliceKey(slice)));
  }, [statusDefinitions, projectedProject, actorFilter, diff?.previousNodes]);
  const shownTally = useMemo(() => statusDefinitions && actorSlices ? tallySlices(statusDefinitions, actorSlices) : undefined, [statusDefinitions, actorSlices]);
  const shownStoryTallies = useMemo(() => storyTallies(statusDefinitions, projectedProject?.stories.map((story) => ({ id: stableStoryId(story), slices: story.slices })) ?? [], actorSlices ?? []), [statusDefinitions, projectedProject, actorSlices]);
  const statusView = useMemo(() => ({
    definitions: statusDefinitions,
    storyTallies: storyTallies(statusDefinitions, projectedProject?.stories.map((story) => ({ id: stableStoryId(story), slices: story.slices })) ?? [], projectedProject?.slices ?? []),
    changes: new Map((diff?.statusChanges ?? []).map((change) => [change.path, change]))
  }), [statusDefinitions, projectedProject, diff?.statusChanges]);
  const timelineCompletion = useMemo(() => {
    const labels = new Map<string, string>();
    if (!project || !statusDefinitions) return labels;
    labels.set("", " · " + completionText(tallySlices(statusDefinitions, project.slices)));
    for (const timeline of project.timelines ?? []) {
      const paths = timelineSlicePaths(project, timeline);
      labels.set(timeline.id, " · " + completionText(tallySlices(statusDefinitions, project.slices.filter((slice) => paths.has(slice.path)))));
    }
    return labels;
  }, [project, statusDefinitions]);
  const dimmedNodeIds = useMemo(() => {
    const dimmed = new Set<string>();
    if (!activeStatusFilter || !statusDefinitions || !projectedProject) return dimmed;
    const unmatched = new Set(projectedProject.slices.filter((slice) => sliceState(statusDefinitions, slice.status).key !== activeStatusFilter).map(viewSliceKey));
    const { sliceByNode } = canvasMembership(projectedProject);
    for (const { id, data } of flow.nodes) {
      const slice = sliceByNode.get(data.projectNode.id);
      const story = data.projectNode.type === "story" ? (actorSlices ? shownStoryTallies : statusView.storyTallies).get(data.storyId ?? "") : undefined;
      if (story ? !story.states.some(({ state }) => state.key === activeStatusFilter) : slice && unmatched.has(slice)) dimmed.add(id);
    }
    return dimmed;
  }, [activeStatusFilter, statusDefinitions, projectedProject, flow.nodes, statusView, actorSlices, shownStoryTallies]);
  const flowEdges = useMemo(() => dimmedNodeIds.size === 0 ? flow.edges : flow.edges.map((edge) =>
    dimmedNodeIds.has(edge.source) && dimmedNodeIds.has(edge.target) ? { ...edge, className: `${edge.className ?? ""} status-dimmed` } : edge
  ), [dimmedNodeIds, flow.edges]);
  const flowNodes = useMemo(() => flow.nodes.map((node) => ({
    ...node,
    // A layout update can render before React Flow commits its current measurements.
    measured: nodeMeasurements.get(node.id) ?? getInternalNode(node.id)?.measured,
    ...(diskNotice?.nodeIds.has(node.data.projectNode.canonicalId ?? node.id) ? { className: "recently-updated" } : {}),
    // The layout sets opacity inline, so a class cannot dim a node.
    ...(dimmedNodeIds.has(node.id) ? { style: { ...node.style, opacity: 0.22 } } : {})
  })), [dimmedNodeIds, diskNotice, flow.nodes, getInternalNode, nodeMeasurements]);
  const selectedOccurrenceNode = selectedOccurrenceId ? selectedViewNode : undefined;
  const occurrenceNodes = selectedOccurrenceNode
    ? projectedProject?.nodes.filter((node) => node.type === "slice" && node.sourcePath === selectedOccurrenceNode.sourcePath) ?? []
    : [];
  useEffect(() => {
    if (timelineId && project && !project.timelines?.some((item) => item.id === timelineId)) setTimelineId(undefined);
  }, [project, timelineId]);
  useEffect(() => {
    if (!timelineId || diff) return;
    const present = (id: string, occurrenceId?: string) => flow.nodes.some(({ data: { projectNode } }) => occurrenceId ? projectNode.canonicalId === id && projectNode.occurrenceId === occurrenceId : (projectNode.canonicalId ?? projectNode.id) === id);
    if (selectedId && !present(selectedId, selection?.occurrenceId)) setSelection(undefined);
    if (gwtListId && !present(gwtListId, gwtListSelection?.occurrenceId)) setGwtListSelection(undefined);
  }, [flow.nodes, timelineId, selectedId, gwtListId, selection?.occurrenceId, gwtListSelection?.occurrenceId, diff]);
  const slicesById = useMemo(() => new Map(flow.nodes.filter((node) => node.data.projectNode.type === "slice").map((node) => [node.id, node])), [flow.nodes]);
  const sliceBlockedBy = (id: string) => {
    const filter = slicesById.get(id)?.data.filteredBy ?? (dimmedNodeIds.has(id) ? "Status" : undefined);
    return filter && `Outside the ${filter} filter`;
  };

  const focusNode = useCallback((nodeId: string, recordHistory = true, moveToNode = false) => {
    setMapOpen(false);
    let destinationNodes = flow.nodes;
    const neighborIds = new Set(projectedProject?.edges.flatMap((edge) => edge.source === selectedViewNode?.id ? [edge.target] : edge.target === selectedViewNode?.id ? [edge.source] : []) ?? []);
    let node = destinationNodes.find((candidate) => candidate.id === nodeId) ??
      destinationNodes.find((candidate) => neighborIds.has(candidate.id) && candidate.data.projectNode.canonicalId === nodeId) ??
      destinationNodes.find((candidate) => candidate.data.projectNode.canonicalId === nodeId && candidate.data.projectNode.occurrenceId === selectedOccurrenceId) ??
      destinationNodes.find((candidate) => candidate.data.projectNode.canonicalId === nodeId);
    const leaveTimeline = Boolean(!node && timelineId && project?.nodes.some((candidate) => candidate.id === nodeId));
    if (leaveTimeline && project) {
      setTimelineId(undefined);
      const allKey = canvasStorageKey(project, undefined);
      const allCollapsed = collapsedByScope.get(allKey) ?? readCollapsedStories(allKey);
      destinationNodes = toFlow(project, undefined, { laneView: laneViewFor(undefined), screenHeights, headerHeights, collapsedStoryIds: allCollapsed, actorFilter }).nodes;
      node = destinationNodes.find((candidate) => candidate.id === nodeId);
    }
    setHoveredEdgeId(undefined);
    if (recordHistory && (selectedId !== (node?.data.projectNode.canonicalId ?? nodeId) || selectedOccurrenceId !== node?.data.projectNode.occurrenceId)) {
      history.current?.remember(selection && { kind: "selection", selection });
    }
    const isGwt = node?.data.projectNode.type === "gwt";
    if (isGwt && !gwtOpener.current) {
      const active = document.activeElement;
      gwtOpener.current = active?.closest(".search-results") ? document.querySelector<HTMLInputElement>(".search-box input") : active instanceof HTMLElement ? active : null;
    }
    if (!isGwt) gwtOpener.current = null;
    setGwtListSelection(undefined);
    if (project) setSelection(node?.data.projectNode.canonicalId
      ? selectionForOccurrence(project, node.data.projectNode)
      : selectionForNode(project, nodeId));
    if (node && moveToNode) {
      if (node.hidden && node.data.storyId) {
        node = destinationNodes.find((candidate) => candidate.data.collapsed && candidate.data.storyId === node!.data.storyId) ?? node;
      }
      const center = { x: node.position.x + (node.initialWidth ?? 178) / 2, y: node.position.y + (node.initialHeight ?? 92) / 2 };
      if (leaveTimeline) window.setTimeout(() => void setCenter(center.x, center.y, { zoom: 1.2, duration: motionDuration(350) }), 50);
      else void setCenter(center.x, center.y, { zoom: 1.2, duration: motionDuration(350) });
    }
  }, [actorFilter, collapsedByScope, flow.nodes, laneViewFor, project, projectedProject, screenHeights, headerHeights, selection, selectedId, selectedOccurrenceId, selectedViewNode, setCenter, timelineId]);

  const clearFocus = useCallback(() => {
    setSelection(undefined);
    setHoveredEdgeId(undefined);
    setSelectedFieldName(undefined);
    setGwtListSelection(undefined);
    const opener = gwtOpener.current;
    gwtOpener.current = null;
    if (!opener) return;
    requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>(".canvas")?.focus({ preventScroll: true });
    });
  }, []);

  const showGwtList = useCallback((id: string) => {
    if (!gwtOpener.current) gwtOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = (flow.nodes.find((candidate) => candidate.id === id) ?? flow.nodes.find((candidate) => candidate.data.projectNode.canonicalId === id && candidate.data.projectNode.occurrenceId === selectedOccurrenceId))?.data.projectNode;
    if (project) setGwtListSelection(node?.canonicalId ? selectionForOccurrence(project, node) : selectionForNode(project, id));
  }, [project, flow.nodes, selectedOccurrenceId]);
  const gwtActions = useMemo(() => ({ open: focusNode, list: showGwtList }), [focusNode, showGwtList]);
  const gwtListNode = project?.nodes.find((node) => node.id === gwtListId);
  const gwtList = gwtListNode ? projectedProject?.nodes.filter((node) => node.type === "gwt" && node.occurrenceId === gwtListSelection?.occurrenceId && (gwtListNode.sourcePath ? node.sourcePath === gwtListNode.sourcePath : node.sliceTitle === gwtListNode.sliceTitle)).filter((node) => !diff || diffFilter === "all" || diff.nodeStatus[node.canonicalId ?? node.id] === diffFilter) : undefined;
  useEffect(() => {
    if (gwtListId || selectedNode?.type === "gwt") {
      const selectedResult = gwtListId ? document.querySelector<HTMLElement>(".gwt-all-list button[aria-current]") : null;
      (selectedResult ?? document.querySelector<HTMLElement>('.gwt-panel button:not([role="tab"])'))?.focus({ preventScroll: true });
    }
  }, [gwtListId, selectedNode?.id, selectedNode?.type]);

  const previewConnection = useCallback((edgeId: string) => {
    const edge = project?.edges.find((candidate) => candidate.id === edgeId);
    if (!edge) return;
    setHoveredEdgeId(edgeId);
  }, [project?.edges]);

  const clearPreviewConnection = useCallback(() => {
    setHoveredEdgeId(undefined);
  }, []);

  const exportStandalone = useCallback(() => {
    if (!project) return;
    setExportState("exporting");
    setExportError(undefined);
    closeMenu();
    const { sceneLinks: _sceneLinks, ...exportProject } = project;
    if (mockView.kind === "current" && mockView.mocks) {
      exportProject.root = ".";
    }
    void createStandaloneHtml(exportProject, mockView, report, diff, timelineId, onMap)
      .then((html) => {
        downloadTextFile(`${modelFileBaseName(project)}.emviz.html`, html);
      })
      .catch((error) => {
        setExportError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setExportState("idle"));
  }, [closeMenu, diff, mockView, onMap, project, report, timelineId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        if (menuOpen) closeMenu();
        else clearFocus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearFocus, closeMenu, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menuTrigger.current?.parentElement?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [menuOpen]);

  const capturePlace = (): CanvasPlace => {
    const viewport = getViewport();
    const anchor = flow.nodes.find((node) => !node.hidden && (selection?.occurrenceId
      ? node.data.projectNode.canonicalId === selectedId && node.data.projectNode.occurrenceId === selection.occurrenceId
      : node.id === selectedId));
    return {
      timelineId, mapOpen: onMap, collapsed: new Set(collapsedStoryIds), selection, viewport,
      anchor: anchor ? { nodeId: anchor.id, x: viewport.x + anchor.position.x * viewport.zoom, y: viewport.y + anchor.position.y * viewport.zoom } : undefined
    };
  };

  const rememberPlace = () => {
    history.current?.remember({ kind: "place", place: capturePlace() });
    setTravelNotice(undefined);
  };

  const restorePlace = (place: CanvasPlace) => {
    if (!project) return;
    const validTimeline = !place.timelineId || project.timelines?.some((item) => item.id === place.timelineId);
    const nextTimeline = validTimeline ? place.timelineId : undefined;
    const key = canvasStorageKey(project, nextTimeline);
    const nodes = toFlow(project, undefined, { timelineId: nextTimeline, laneView: laneViewFor(nextTimeline), screenHeights, headerHeights, collapsedStoryIds: new Set(), actorFilter }).nodes;
    const validStories = new Set(projectTimeline(project, project.timelines?.find((item) => item.id === nextTimeline)).stories.map(stableStoryId));
    const collapsed = new Set([...place.collapsed].filter((id) => validStories.has(id)));
    const visibleIds = new Set(nodes.filter((node) => !node.hidden).map((node) => node.id));
    const occurrenceIds = new Set(nodes.filter((node) => !node.hidden).map((node) => node.data.projectNode.occurrenceId).filter((id): id is string => Boolean(id)));
    const projectedNodes = projectTimeline(project, project.timelines?.find((item) => item.id === nextTimeline)).nodes;
    const selectionNode = visiblePlaceSelection(project, visibleIds, place.selection, projectedNodes, occurrenceIds);
    const shown = Boolean(selectionNode);
    const anchorNode = place.selection?.occurrenceId
      ? nodes.find((node) => !node.hidden && node.data.projectNode.canonicalId === selectionNode?.id && node.data.projectNode.occurrenceId === place.selection?.occurrenceId)
      : selectionNode ? nodes.find((node) => !node.hidden && node.id === selectionNode.id) : undefined;
    setTravelNotice(!validTimeline ? "The original Timeline no longer exists." : place.selection && !shown ? "The original selection is unavailable or hidden by the Actor filter." : undefined);
    setMapOpen(Boolean(place.mapOpen));
    setTimelineId(nextTimeline);
    setCollapsedByScope((current) => new Map(current).set(key, collapsed));
    writeCollapsedStories(key, collapsed);
    setSelection(shown ? place.selection : undefined);
    pendingViewport.current = { ...place, timelineId: nextTimeline, collapsed, anchor: place.anchor && anchorNode ? { ...place.anchor, nodeId: anchorNode.id } : undefined };
  };

  useLayoutEffect(() => {
    const place = pendingViewport.current;
    if (!place) return;
    if ("sliceId" in place) {
      const slice = slicesById.get(place.sliceId);
      const canvas = document.querySelector<HTMLElement>(".react-flow");
      if (!slice || slice.hidden || !canvas) {
        pendingViewport.current = undefined;
        return;
      }
      // A Story can open together with the bottom inspector. Measure after both have their new size.
      const frame = requestAnimationFrame(() => {
        pendingViewport.current = undefined;
        const first = flowNodes.filter((node) => !node.hidden && node.type === "eventModelNode" && slice.data.sliceKey && node.data.sliceKey === slice.data.sliceKey)
          .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0];
        const box = (node: Node): CanvasBox => ({
          ...node.position,
          width: node.measured?.width ?? node.initialWidth ?? Number(node.style?.width),
          height: node.measured?.height ?? node.initialHeight ?? NODE_HEIGHT
        });
        const area = canvas.getBoundingClientRect();
        const top = Math.max(0, (document.querySelector(".canvas-notices")?.getBoundingClientRect().bottom ?? 0) - area.top);
        const pane = { x: 0, y: top, width: area.width, height: area.height - top };
        // A summary chip and its expanded card share a React Flow ID. The cached dimensions can still be the chip's.
        const element = first && canvas.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(first.id)}"]`);
        const card = element ? { ...first.position, width: element.offsetWidth, height: element.offsetHeight } : first && box(first);
        const controls = canvas.querySelector(".react-flow__controls")?.getBoundingClientRect();
        let viewport = sliceViewport(pane, box(slice), card);
        if (card && controls && viewport.x + card.x * viewport.zoom < controls.right - area.left &&
          viewport.y + (card.y + card.height) * viewport.zoom > controls.top - area.top) {
          const x = controls.right - area.left;
          const above = { ...pane, height: controls.top - area.top - top };
          const beside = { ...pane, x, width: pane.width - x };
          viewport = sliceViewport(card.height * viewport.zoom <= above.height ? above : beside, box(slice), card);
        }
        document.querySelector("#inspector-details")?.scrollTo(0, 0);
        // React Flow's default curve zooms out past the overview on long trips.
        void setViewport(viewport, {
          interpolate: "linear",
          duration: motionDuration(220)
        });
      });
      return () => cancelAnimationFrame(frame);
    }
    if ("storyIds" in place) {
      const canvas = document.querySelector<HTMLElement>(".react-flow");
      if (onMap || timelineId !== undefined || !canvas) return;
      const frame = requestAnimationFrame(() => {
        pendingViewport.current = undefined;
        const boxes = flowNodes.filter((node) => !node.hidden && place.storyIds.includes(node.data.storyId ?? "")).map((node) => {
          const element = canvas.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
          return { ...node.position, width: element?.offsetWidth ?? Number(node.style?.width ?? 0), height: element?.offsetHeight ?? Number(node.style?.height ?? 0) };
        });
        if (!boxes.length) return;
        const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
        const stories = { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
        const area = canvas.getBoundingClientRect();
        const top = Math.max(0, (document.querySelector(".canvas-notices")?.getBoundingClientRect().bottom ?? 0) - area.top);
        const viewport = getViewportForBounds(stories, area.width, area.height - top, FIT_MIN_ZOOM, 1, 0.08);
        viewport.y += top;
        setMinZoom(Math.min(FIT_MIN_ZOOM, viewport.zoom));
        void setViewport(viewport);
      });
      return () => cancelAnimationFrame(frame);
    }
    if (timelineId !== place.timelineId) return;
    const anchor = place.anchor && flow.nodes.find((node) => node.id === place.anchor!.nodeId && !node.hidden);
    const viewport = anchor && place.anchor ? {
      x: place.anchor.x - anchor.position.x * place.viewport.zoom,
      y: place.anchor.y - anchor.position.y * place.viewport.zoom,
      zoom: place.viewport.zoom
    } : place.viewport;
    pendingViewport.current = undefined;
    setMinZoom(Math.min(FIT_MIN_ZOOM, viewport.zoom));
    void setViewport(viewport);
  }, [flowNodes, flow.nodes, onMap, selection, setViewport, slicesById, timelineId]);

  const focusSelection = (id: string, recordHistory = true) => {
    const slice = selectedViewNode && slicesById.get(selectedViewNode.id);
    if (slice && (!slice.hidden || slice.data.filteredBy)) travelTo({ kind: "slice", id: slice.id }, recordHistory);
    else focusNode(slice?.id ?? id, recordHistory, true);
  };

  const travelTo = (destination: { kind: "business"; storyIds: string[] } | { kind: "slice"; id: string } | { kind: "overview" } | { kind: "story"; storyId: string } | { kind: "event"; eventId: string; producer: EventProducer } | { kind: "scene"; timelineId: string; occurrenceId: string; canonicalNodeId: string }, recordHistory = true) => {
    if (!project) return;
    if (destination.kind === "business") {
      const key = canvasStorageKey(project, undefined);
      const collapsed = new Set(collapsedByScope.get(key) ?? readCollapsedStories(key));
      destination.storyIds.forEach((id) => collapsed.delete(id));
      const nodes = toFlow(project, undefined, { laneView: laneViewFor(undefined), screenHeights, headerHeights, collapsedStoryIds: collapsed, actorFilter }).nodes;
      const targets = nodes.filter((node) => !node.hidden && node.data.projectNode.type === "story" && destination.storyIds.includes(node.data.storyId ?? ""));
      rememberPlace();
      setMapOpen(false);
      setTimelineId(undefined);
      setSelection(undefined);
      setCollapsedByScope((current) => new Map(current).set(key, collapsed));
      writeCollapsedStories(key, collapsed);
      if (!targets.length) {
        setTravelNotice("The stories are hidden by the Actor filter. Clear the filter to see them.");
        return;
      }
      // The diagram under the map is laid out and sized for the map, so measure once these stories are shown.
      pendingViewport.current = { storyIds: destination.storyIds };
      return;
    }
    setMapOpen(false);
    if (destination.kind === "slice") {
      const slice = slicesById.get(destination.id);
      const reason = sliceBlockedBy(destination.id);
      if (!slice || reason) {
        setTravelNotice(reason ?? "This Slice is no longer available.");
        return;
      }
      if (recordHistory) rememberPlace();
      if (slice.data.storyId && collapsedStoryIds.has(slice.data.storyId)) toggleStory(slice.data.storyId);
      setInspectorTab("details");
      focusNode(slice.id, false);
      pendingViewport.current = { sliceId: slice.id };
      return;
    }
    const nextTimeline = destination.kind === "scene" ? destination.timelineId : destination.kind === "event" ? undefined : timelineId;
    const key = canvasStorageKey(project, nextTimeline);
    const collapsed = new Set(nextTimeline === timelineId ? collapsedStoryIds : collapsedByScope.get(key) ?? readCollapsedStories(key));
    if (destination.kind === "overview") storySummaries(project, timelineId).forEach((story) => collapsed.add(story.id));
    if (destination.kind === "story") collapsed.delete(destination.storyId);
    if (destination.kind === "scene") {
      const story = projectTimeline(project, project.timelines?.find((item) => item.id === nextTimeline)).stories.find((item) => item.occurrenceId === destination.occurrenceId);
      if (story) collapsed.delete(stableStoryId(story));
    }
    if (destination.kind === "event") {
      if (destination.producer.storyId) collapsed.delete(destination.producer.storyId);
      const eventOwner = canvasMembership(project).stableStoryByNode.get(destination.eventId);
      if (eventOwner) collapsed.delete(eventOwner);
    }
    const nodes = toFlow(project, undefined, { timelineId: nextTimeline, laneView: laneViewFor(nextTimeline), screenHeights, headerHeights, collapsedStoryIds: collapsed, actorFilter }).nodes;
    const target = destination.kind === "scene" ? nodes.find((node) => node.data.projectNode.occurrenceId === destination.occurrenceId && node.data.projectNode.canonicalId === destination.canonicalNodeId) : destination.kind === "story" ? nodes.find((node) => node.data.projectNode.type === "story" && node.data.storyId === destination.storyId) : destination.kind === "event" ? nodes.find((node) => node.id === destination.eventId) : undefined;
    // Only the first scenario of a slice owns the visible card. Travel to that card while selecting the exact scenario.
    const card = destination.kind === "scene" && target?.hidden && target.data.projectNode.type === "gwt" ? nodes.find((node) => !node.hidden && node.data.projectNode.type === "gwt" && node.data.projectNode.occurrenceId === destination.occurrenceId && node.data.projectNode.sourcePath === target.data.projectNode.sourcePath) : target;
    const producerNode = destination.kind === "event" ? nodes.find((node) => node.id === destination.producer.commandId) : undefined;
    const sceneSlice = destination.kind === "scene" ? nodes.find((node) => node.data.projectNode.type === "slice" && node.data.projectNode.occurrenceId === destination.occurrenceId && (target?.data.projectNode.type !== "gwt" || node.data.projectNode.sourcePath === target.data.projectNode.sourcePath)) : undefined;
    if (destination.kind !== "overview" && (!card || card.hidden || (destination.kind === "event" && (!producerNode || producerNode.hidden)) || (destination.kind === "scene" && (!sceneSlice || sceneSlice.hidden)))) {
      setTravelNotice("The destination is unavailable or hidden by the Actor filter. Clear the filter to open it.");
      return;
    }
    rememberPlace();
    setTimelineId(nextTimeline);
    setCollapsedByScope((current) => new Map(current).set(key, collapsed));
    writeCollapsedStories(key, collapsed);
    if (destination.kind === "event") setSelection(selectionForNode(project, destination.eventId));
    if (destination.kind === "scene" && target) setSelection(selectionForOccurrence(project, target.data.projectNode));
    if (card) {
      const zoom = Math.max(getViewport().zoom, 0.7);
      const pane = document.querySelector(".react-flow")?.getBoundingClientRect();
      if (pane) void setViewport({ x: pane.width / 2 - (card.position.x + 89) * zoom, y: pane.height / 2 - (card.position.y + 46) * zoom, zoom });
    }
    if (destination.kind === "overview" && laneViewFor(nextTimeline) === "expanded") {
      window.setTimeout(() => void fitCanvas(true, OVERVIEW_READABLE_ZOOM), 50);
    }
  };

  const visitHistory = (entry: HistoryEntry) => {
    const current: HistoryEntry | undefined = entry.kind === "viewport" ? { kind: "viewport", viewport: getViewport() }
      : entry.kind === "place" ? { kind: "place", place: capturePlace() } : selection ? { kind: "selection", selection } : undefined;
    // These two move only the diagram, so show it.
    if (entry.kind !== "place") setMapOpen(false);
    if (entry.kind === "viewport") {
      setMinZoom(Math.min(FIT_MIN_ZOOM, entry.viewport.zoom));
      void setViewport(entry.viewport);
    } else if (entry.kind === "place") restorePlace(entry.place);
    else {
      const node = resolveSelection(project, entry.selection);
      const occurrenceNode = entry.selection.occurrenceId
        ? flow.nodes.find((candidate) => candidate.data.projectNode.canonicalId === node?.id && candidate.data.projectNode.occurrenceId === entry.selection.occurrenceId)
        : undefined;
      if (occurrenceNode) focusNode(occurrenceNode.id, false);
      else if (node) focusNode(node.id, false);
    }
    return current;
  };

  const importFiles = useCallback((fileList: FileList, kind: ImportKind) => {
    importController.current?.abort();
    const controller = new AbortController();
    importController.current = controller;
    const { signal } = controller;
    void filesFromFileList(fileList, kind).then(async (files) => {
      if (signal.aborted) return;
      const sidecar = graphSidecarFromFiles(files, kind);
      const load = kind === "files" ? loadEventModelProjectFromChosenFiles : loadEventModelProjectFromFiles;
      const parserProject = load(files, { root: browserImportRoot(sidecar?.model?.id, crypto.getRandomValues(new Uint32Array(4)).join("-")) });
      const { sceneLinks: _sceneLinks, ...importedProject } = parserProject as EventModelProject;
      importedProject.graphSidecar = sidecar ?? {
        model: {
          id: "browser_import",
          name: "Browser Import"
        }
      };
      // Read now: a file replaced after the selection can still be read through the old list.
      const images = prepareFolderMocks(importedProject,
        kind === "files" ? { unavailable: "folder-required" } : folderSelection(fileList, navigator.userAgent), checkBrowserImage, signal).catch(() => undefined);
      setImportedMocks("loading");
      setMapOpen(false);
      setTimelineId(undefined);
      setView("current");
      setSourceMode("local");
      setProject(importedProject);
      const baseReport = validateImportedProject(parserProject);
      const extraFindings = sidecarFindings(importedProject);
      setReport({
        errors: baseReport.errors,
        warnings: baseReport.warnings + extraFindings.filter((finding) => finding.severity === "warning").length,
        findings: [...baseReport.findings, ...extraFindings]
      });
      setDiff(undefined);
      setGwtListSelection(undefined);
      setDiffFilter("all");
      setActorFilter({ actorIds: [], includeUnassigned: false });
      setSelection(undefined);
      setHoveredEdgeId(undefined);
      setSelectedFieldName(undefined);
      history.current?.clear();
      setLoadState("ready");
      setImportError(undefined);
      window.setTimeout(() => void fitCanvas(true), 50);
      const mocks = await images;
      if (!signal.aborted) setImportedMocks(mocks);
    }).catch((error) => {
      if (signal.aborted) return;
      setImportError(error instanceof Error ? error.message : String(error));
      setLoadState("import");
    });
  }, [fitCanvas]);

  const changeLaneView = (next: LaneView) => {
    if (!project || next === laneView) return;
    const key = canvasStorageKey(project, timelineForView(timelineId, Boolean(diff)), "lane-view");
    setLaneViewByScope((current) => new Map(current).set(key, next));
    writeLaneView(key, next);
  };

  if (loadState === "import") {
    return <ImportPanel onImport={importFiles} error={importError} />;
  }

  if (!project) {
    return <div className="loading"><div>{session.error ? <><p role="alert">{session.error}</p><button type="button" onClick={session.refresh}>Retry connection</button></> : "Loading event model..."}</div></div>;
  }

  const edgePicker = <label className="edge-visibility-picker">
    <span>Edges</span>
    <select aria-label="Edge visibility" value={edgeVisibility} onChange={(event) => setEdgeVisibility(event.target.value as typeof edgeVisibility)}>
      <option value="auto">Auto</option>
      <option value="intra-slice">Intra-slice only</option>
      <option value="all">All</option>
    </select>
  </label>;
  const setAllStories = (collapsed: boolean) => {
    changeCollapsedStories(new Set(collapsed ? projectedProject?.stories.map(stableStoryId) : []));
    if (narrow) closeMenu();
  };
  const openMap = () => {
    rememberPlace();
    setTravelNotice(undefined);
    setSelection(undefined);
    setGwtListSelection(undefined);
    setMapOpen(true);
  };
  const storyControls = <div className="segmented story-controls" aria-label="Story visibility">
    <button type="button" onClick={() => setAllStories(false)}>Expand all stories</button>
    <button type="button" onClick={() => setAllStories(true)}>Collapse all stories</button>
  </div>;

  return (
    <MockViewContext.Provider value={mockView}>
    <div className={`app-shell ${diff ? "diff-mode" : ""}`} data-standalone={window.__EMVIZ_EXPORT__ ? "" : undefined}>
      <header className="toolbar">
        <div className="model-summary">
          <strong>emviz</strong>
          <span>{flow.counts.stories} stories</span>
          <span>{sliceCountText(flow.counts.slices)}</span>
          {flow.occurrences > 0 ? <span>{flow.occurrences} scenes</span> : null}
          <span>{flow.counts.events} events</span>
        </div>
        {project.timelines?.length || project.businessMap ? <label className="timeline-picker">
          <span>Timeline</span>
          <select aria-label="Timeline" disabled={Boolean(diff)} title={diff ? "Diff shows all stories, including removed items." : undefined} value={onMap ? "business-map" : timelineForView(timelineId, Boolean(diff)) ?? ""} onChange={(event) => {
            // Timeline ids are JSON arrays, so none can be mistaken for the map.
            if (event.target.value === "business-map") {
              openMap();
              return;
            }
            setMapOpen(false);
            setTimelineId(event.target.value || undefined);
            setSelection(undefined);
            setGwtListSelection(undefined);
            history.current?.clear();
            setHoveredEdgeId(undefined);
            setSelectedFieldName(undefined);
            window.setTimeout(() => void fitCanvas(true), 50);
          }}>
            <option value="">All stories{timelineCompletion.get("")}</option>
            {project.businessMap ? <option value="business-map">Business map</option> : null}
            {project.timelines?.map((timeline) => <option key={timeline.id} value={timeline.id}>{timeline.name}{timelineCompletion.get(timeline.id)} · {timeline.path}</option>)}
          </select>
        </label> : null}
        {project.businessMap && !onMap && !diff ? <button type="button" className="business-map-return" onClick={openMap}>Business map</button> : null}
        {/* These change only the diagram under the map, so the map does not offer them. */}
        {!narrow && !onMap && edgePicker}
        {onMap ? null : <div className="segmented lane-controls" role="group" aria-label="Lanes">
          {([["compact", "Compact"], ["expanded", "Expanded"]] as const).map(([value, label]) =>
            <button key={value} type="button" aria-pressed={laneView === value} className={laneView === value ? "active" : ""} onClick={() => changeLaneView(value)}>{label}</button>)}
        </div>}
        {!narrow && !onMap && storyControls}
        {runningCurrent ? <details className="story-navigation">
          <summary>Stories</summary>
          <div className="story-navigation-menu">
            <p>{timelineId ? "Timeline order" : "No order specified"}</p>
            <button type="button" onClick={(event) => { travelTo({ kind: "overview" }); event.currentTarget.closest("details")?.removeAttribute("open"); }}>Story overview</button>
            {storySummaries(project, timelineId).map((story) => <button type="button" key={story.id} onClick={(event) => { travelTo({ kind: "story", storyId: story.id }); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
              {story.name} · {sliceCountText(story.sliceCount)}{story.order.kind === "timeline" && story.order.afterNames.length ? ` · after ${story.order.afterNames.join(", ")}` : ""}
            </button>)}
          </div>
        </details> : null}
        <HistoryButtons ref={history} visit={visitHistory} />
        <ModelSearch nodes={projectedProject?.nodes ?? []} blockedBy={sliceBlockedBy}
          onSelect={focusNode}
          onJump={(id) => travelTo({ kind: "slice", id })} />
        {onMap ? null : <details className="actor-filter" onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary>Actors · {actorFilter.actorIds.length + Number(actorFilter.includeUnassigned) || "All"}</summary>
          <div className="actor-filter-popover">
            <p>Match any selected actor. Related system steps stay visible.</p>
            <div className="actor-filter-options" role="group" aria-label="Filter by actor">
              {availableActors.map((actor) => <label key={actor.id}>
                <input type="checkbox" aria-label={actor.name === actor.id ? actor.name : actor.name + " (" + actor.id + ")"} checked={actorFilter.actorIds.includes(actor.id)} onChange={(event) => {
                  const checked = event.target.checked;
                  setActorFilter((current) => ({ ...current, actorIds: checked ? [...current.actorIds, actor.id] : current.actorIds.filter((id) => id !== actor.id) }));
                }} />
                <i className="actor-swatch" aria-hidden="true" style={{ backgroundColor: actor.color }} />
                <span>{actor.name}{actor.name !== actor.id ? <small>{actor.id}</small> : null}</span>
              </label>)}
              {hasUnassigned ? <label><input type="checkbox" aria-label="Unassigned screens" checked={actorFilter.includeUnassigned} onChange={(event) => {
                const checked = event.target.checked;
                setActorFilter((current) => ({ ...current, includeUnassigned: checked }));
              }} /><span>Unassigned screens</span></label> : null}
            </div>
            <button type="button" disabled={actorFilter.actorIds.length === 0 && !actorFilter.includeUnassigned} onClick={() => setActorFilter({ actorIds: [], includeUnassigned: false })}>Clear actors</button>
          </div>
        </details>}
        <div className="toolbar-menu">
          <button
            type="button"
            ref={menuTrigger}
            className="menu-trigger"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup={narrow ? undefined : "menu"}
            aria-expanded={menuOpen}
            aria-label="Open menu"
            title="Open menu"
          >
            ...
          </button>
          {menuOpen ? (
            <div className="menu-popover">
              {narrow && !onMap && <div className="view-options">
                {edgePicker}
                {storyControls}
              </div>}
              <div role="menu">
                <button type="button" role="menuitem" onClick={exportStandalone} disabled={exportState === "exporting"}>
                  {exportState === "exporting" ? "Exporting..." : "Export"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
        {narrow ? <ValidationButton report={report} open={validationOpen} onOpen={() => setValidationOpen(true)} /> : null}
        {viewTally ? <StatusSummary tally={viewTally} shown={shownTally} filter={activeStatusFilter} onFilter={setStatusFilter} /> : null}
        {exportError ? <div className="toolbar-error" role="alert">{exportError}</div> : null}
        {session.imagesPending || importedMocks === "loading" ? <div className="toolbar-images" role="status" aria-label="Loading images">Loading images. HTML exported now has no images.</div> : null}
      </header>
      <div className="workspace">
      <CanvasOverlays
        narrow={narrow}
        report={report}
        onSelect={focusNode}
        open={validationOpen}
        onOpen={() => setValidationOpen(true)}
        onClose={() => setValidationOpen(false)}
      />
      {diff ? (
        <DiffPanel
          diff={diff}
          hasBusinessMap={Boolean(project.businessMap)}
          nodes={project?.nodes ?? []}
          review={draft && view === "draft" ? {
            conflicts: draft.conflicts,
            interrupted: draft.interrupted,
            unmergeable: Boolean(draft.unmergeable),
            files: draft.files ?? [],
            allowed: canReviewDrafts(),
            working: draftBusy,
            busy: session.pending || session.connection !== "live" || session.snapshotView !== view,
            error: draftError,
            onApply: () => decide("apply"),
            onDiscard: () => decide("discard")
          } : undefined}
          filter={diffFilter}
          onFilter={setDiffFilter}
          onSelect={(nodeId) => {
            // A list row is a way to inspect a node, so it shows that node's Details.
            setInspectorTab("details");
            focusNode(nodeId);
          }}
        />
      ) : null}
      <SourcePanel
        key={(gwtListNode ?? selectedNode)?.type === "gwt" ? `gwt:${(gwtListNode ?? selectedNode)?.sourcePath ?? (gwtListNode ?? selectedNode)?.sliceTitle}:${gwtListSelection?.occurrenceId ?? selectedOccurrenceId ?? ""}` : "selection"}
        diff={diff}
        tab={inspectorTab}
        onTab={setInspectorTab}
        oldVersionId={oldVersionId}
        onVersion={setOldVersionId}
        agentPanel={<>
          {storageWarning ? <div className="feedback-storage-warning"><p className="feedback-warning" role="alert">{storageWarning}</p>
            {feedbackWorkspace.recoveryWarning ? <button type="button" onClick={() => setFeedbackWorkspace((current) => ({ ...current, recoveryWarning: undefined }))}>Replace damaged saved feedback</button> : null}
          </div> : null}
          <AgentPanel session={displayedSession} drafts={Object.values(drafts)} view={view}
            onView={(next) => { setView(next); setDiffFilter("all"); }}
            node={selectedNode} diff={diff}
            showingBefore={Boolean(previousNodeFor(diff, selectedNode) && oldVersionId === selectedNode?.id) || Boolean(selectedNode && diff?.nodeStatus[selectedNode.id] === "removed")}
            message={draftKey ? drafts[draftKey]?.message ?? "" : ""}
            onMessageChange={changeDraft}
            onAdded={(message) => changeDraft("", message)}
            queue={queue} onQueueChange={setQueue} storageNeedsReview={Boolean(feedbackWorkspace.recoveryWarning)} />
        </>}
        gwtList={gwtList}
        onGwtList={showGwtList}
        onClose={clearFocus}
        onFocusNode={focusSelection}
        onOpenProducer={runningCurrent ? (eventId, producer) => travelTo({ kind: "event", eventId, producer }) : undefined}
        project={project}
        showScenes={runningCurrent}
        collapsible={!diff}
        selection={selection}
        selectedNode={selectedNode}
        occurrenceNode={selectedOccurrenceNode}
        occurrenceNodes={occurrenceNodes}
        onScene={(place) => travelTo({ kind: "scene", ...place })}
        onSelectOccurrence={focusNode}
        findings={selectedFindings}
        selectedFieldName={selectedFieldName}
        onSelect={focusNode}
        onSelectField={setSelectedFieldName}
        onClearField={() => setSelectedFieldName(undefined)}
        onPreviewConnection={previewConnection}
        onClearPreview={clearPreviewConnection}
      />
      {failure || showTurnNotice || diskNotice ? <div className="canvas-notices">
        {failure ? <section className="canvas-notice canvas-notice-error" role="alert" aria-label="Model reload failed">
          <strong>Model reload failed. The diagram shows the last valid model.</strong>
          {failure.location ? <code className="canvas-notice-location">{failure.location}</code> : null}
          <pre>{failure.detail}</pre>
        </section> : null}
        {showTurnNotice ? <section className="canvas-notice canvas-notice-turn" role="status" aria-label="Changed after reply">
          <span>Files changed after the agent replied. Turn diff stays at the reply.</span>
          <button type="button" onClick={() => { setView("current"); setDiffFilter("all"); }}>Show Current</button>
        </section> : null}
        {diskNotice ? <section className="canvas-notice canvas-notice-update" role="status" aria-label="Updated from disk">
          <span>Updated from disk · {diskUpdateSummary(diskNotice)}</span>
          <button type="button" aria-label="Dismiss update notice" onClick={() => setDiskNotice(undefined)}>×</button>
        </section> : null}
      </div> : null}
      <CanvasNavigation inDiff={Boolean(diff)} covered={onMap}>
        {travelNotice ? <div role="status" className="actor-empty">{travelNotice}</div> : null}
        {(actorFilter.actorIds.length > 0 || actorFilter.includeUnassigned) && !flow.nodes.some((node) => !node.hidden && ((node.data.projectNode.type !== "story" && node.data.projectNode.type !== "slice") || (node.data.collapsed && (node.data.sliceCount ?? 0) > 0))) ? <div className="actor-empty" role="status">No screens match the selected actors and current filters.</div> : null}
        <SliceStatusViewContext.Provider value={statusView}>
        <StoryActions.Provider value={toggleStory}>
        <GwtActions.Provider value={gwtActions}>
        <HeaderContext.Provider value={reportHeader}>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={(_, node) => focusNode(node.id)}
          fitView
          fitViewOptions={FIT_OPTIONS}
          minZoom={minZoom}
          maxZoom={CANVAS_MAX_ZOOM}
          nodesDraggable={false}
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomActivationKeyCode={null}
          panActivationKeyCode={null}
          zoomOnDoubleClick={false}
          autoPanOnNodeFocus={false}
          colorMode="light"
        >
          <Background gap={18} size={1} />
          <CanvasControls onFit={() => void fitCanvas()} onFocus={selectedId ? () => focusSelection(selectedId, false) : undefined} />
          <LaneBands bands={flow.bands} markers={flow.externalMarkers} compact={laneView === "compact"} guide={{
            onFocus: () => {
              if (selectedViewNode?.type === "slice") travelTo({ kind: "slice", id: selectedViewNode.id });
              else if (selectedId) {
                rememberPlace();
                focusSelection(selectedId, false);
              }
            },
            onStory: (storyId, nodeId) => {
              if (runningCurrent) travelTo({ kind: "story", storyId });
              else {
                rememberPlace();
                focusNode(nodeId, false, true);
              }
            }
          }} />
          <ExternalMarkers markers={flow.externalMarkers} dimmedNodeIds={dimmedNodeIds} />
        </ReactFlow>
        </HeaderContext.Provider>
        </GwtActions.Provider>
        </StoryActions.Provider>
        </SliceStatusViewContext.Provider>
      </CanvasNavigation>
      {onMap ? <BusinessMap project={project} onOpen={(storyIds) => travelTo({ kind: "business", storyIds })} /> : null}
      </div>
    </div>
    </MockViewContext.Provider>
  );
}

function App() {
  return (
    <ReactFlowProvider>
      <FlowWorkspace />
    </ReactFlowProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
