import { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";
import {
  Background, BaseEdge, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type NodeProps
} from "@xyflow/react";
import { CanvasControls, CanvasNavigation } from "./CanvasNavigation";
import { FIT_MIN_ZOOM } from "./canvasViewport";
import { stableStoryId } from "./canvasState";
import { businessMapLayout, CARD_WIDTH, type MapCard } from "./businessMapLayout";
import type { EventModelProject } from "./types";

/** Opens the All stories view on these stories. */
type Open = (storyIds: string[]) => void;

type CardData = MapCard & { stories: { id: string; name: string }[]; sliceCount: number };

const OpenContext = createContext<Open>(() => {});
// The zoom controls sit in the lower left corner.
const FIT = { padding: { left: "80px", right: "32px", top: "32px", bottom: "96px" } as const, maxZoom: 1 };
const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function BusinessCard({ data }: NodeProps<Node<CardData>>) {
  const open = useContext(OpenContext);
  const { business, label, conditions, stories, sliceCount, cardTop, cardHeight } = data;
  const handle = { top: cardTop + cardHeight / 2 };
  return <div className="business-node" data-business={business.id}>
    {conditions.map((condition) => <p className="business-condition" key={condition} title={condition}>{condition}</p>)}
    <section className="business-card nopan" aria-label={label} style={{ height: cardHeight }}
      onClick={() => { if (stories.length) open(stories.map((story) => story.id)); }}>
      <button type="button" className="business-name" disabled={!stories.length} title={label}>{label}</button>
      <span className="business-count">{counted(stories.length, "story", "stories")} · {counted(sliceCount, "slice", "slices")}</span>
      {stories.map((story) => <button type="button" className="business-story" key={story.id} title={story.name} onClick={(event) => {
        event.stopPropagation();
        open([story.id]);
      }}>{story.name}</button>)}
    </section>
    <Handle type="target" position={Position.Left} style={handle} isConnectable={false} />
    <Handle type="source" position={Position.Right} style={handle} isConnectable={false} />
  </div>;
}

function NoteNode({ data }: NodeProps<Node<{ title: string; detail?: string }>>) {
  return <div className="business-note"><strong>{data.title}</strong>{data.detail ? <span>{data.detail}</span> : null}</div>;
}

const curve = (from: { x: number; y: number }, to: { x: number; y: number }) => {
  const middle = (from.x + to.x) / 2;
  return `C ${middle} ${from.y} ${middle} ${to.y} ${to.x} ${to.y}`;
};

function ArrowEdge({ id, sourceX, sourceY, targetX, targetY, markerEnd, data }: EdgeProps<Edge<{ through: { x: number; y: number }[] }>>) {
  let at = { x: sourceX, y: sourceY };
  let path = `M ${sourceX} ${sourceY}`;
  for (const point of data?.through ?? []) {
    path += ` ${curve(at, point)} L ${point.x + CARD_WIDTH} ${point.y}`;
    at = { x: point.x + CARD_WIDTH, y: point.y };
  }
  return <BaseEdge id={id} path={`${path} ${curve(at, { x: targetX, y: targetY })}`} markerEnd={markerEnd} />;
}

/** The cards cut long text to one line, and a title is no use to a keyboard or a finger. */
function FullNames({ cards }: { cards: CardData[] }) {
  const canvas = useStore((state) => state.domNode);
  // React Flow draws new cards only once its store has them, which is after this receives them.
  const drawn = useStore((state) => state.nodes);
  const [cut, setCut] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!canvas) return;
    setCut([...canvas.querySelectorAll<HTMLElement>("[data-business]")]
      .filter((node) => [...node.querySelectorAll<HTMLElement>(".business-condition, .business-card button")].some((text) => text.scrollWidth > text.clientWidth))
      .map((node) => node.dataset.business!));
  }, [canvas, drawn]);
  const shown = cards.filter((card) => cut.includes(card.business.id));
  if (!shown.length) return null;
  return <Panel position="top-left">
    <details className="business-full-names">
      <summary>Full names</summary>
      <ul>{shown.map((card) => <li key={card.business.id}>
        <strong>{card.label}</strong>
        <ul>
          {card.conditions.map((condition) => <li key={condition}>{condition}</li>)}
          {card.stories.map((story) => <li key={story.id}>{story.name}</li>)}
        </ul>
      </li>)}</ul>
    </details>
  </Panel>;
}

const nodeTypes = { business: BusinessCard, note: NoteNode };
const edgeTypes = { arrow: ArrowEdge };

function MapCanvas({ project, onOpen }: { project: EventModelProject; onOpen: Open }) {
  const { fitView } = useReactFlow();
  const { cards, nodes, edges } = useMemo(() => {
    const map = project.businessMap!;
    const layout = businessMapLayout(map);
    const stories = new Map(project.stories.map((story) => [stableStoryId(story), story]));
    const cards: CardData[] = layout.cards.map((card) => {
      const own = card.business.storyIds.flatMap((id) => stories.has(id) ? [{ id, ...stories.get(id)! }] : []);
      return { ...card, stories: own.map((story) => ({ id: stableStoryId(story), name: story.name })), sliceCount: new Set(own.flatMap((story) => story.slices)).size };
    });
    // A feature may be called anything, so its node is named apart from the note.
    const nodeId = (id: string) => `business:${id}`;
    const nodes: Node[] = cards.map((card) => ({
      id: nodeId(card.business.id),
      type: "business",
      position: { x: card.x, y: card.y },
      data: card,
      width: CARD_WIDTH,
      height: card.cardTop + card.cardHeight,
      style: { pointerEvents: "all" }
    }));
    const outside = project.stories.filter((story) => !story.id).length;
    const detail = outside ? `${counted(outside, "story", "stories")} outside feature files ${outside === 1 ? "is" : "are"} not on the map.` : undefined;
    if (layout.unlisted || detail) {
      const below = layout.unlisted ?? { x: 0, y: Math.max(0, ...layout.cards.map((card) => card.y + card.cardTop + card.cardHeight)) + 48 };
      nodes.push({ id: "note", type: "note", position: below, data: { title: layout.unlisted ? "Not on the map" : "Note", detail }, width: 520, height: 24 });
    }
    const edges: Edge[] = layout.arrows.map((arrow) => ({
      id: JSON.stringify([arrow.from, arrow.to]),
      source: nodeId(arrow.from),
      target: nodeId(arrow.to),
      type: "arrow",
      data: { through: arrow.through },
      markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: "#64748b" }
    }));
    return { cards, nodes, edges };
  }, [project]);
  return <CanvasNavigation inDiff={false} label="Business map">
    <OpenContext.Provider value={onOpen}>
      <ReactFlow id="business-map" nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView fitViewOptions={FIT} minZoom={FIT_MIN_ZOOM} maxZoom={2} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
        nodesFocusable={false} edgesFocusable={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false}
        zoomActivationKeyCode={null} panActivationKeyCode={null} zoomOnDoubleClick={false} colorMode="light">
        <Background gap={18} size={1} />
        <CanvasControls onFit={() => void fitView(FIT)} />
        <FullNames cards={cards} />
      </ReactFlow>
    </OpenContext.Provider>
  </CanvasNavigation>;
}

export function BusinessMap(props: { project: EventModelProject; onOpen: Open }) {
  return <ReactFlowProvider><MapCanvas {...props} /></ReactFlowProvider>;
}
