import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ViewportPortal, useNodes, useOnViewportChange, useStore, useViewport, type Viewport } from "@xyflow/react";
import type { LaneBand } from "./rows";
import type { DrawnExternalMarker, toFlow } from "./layout";
import { LANE_LABEL_GUTTER, MIN_LABEL_HEIGHT, placeLaneLabel, type Rect } from "./laneLabel";
import { StoryGuide, type GuideActions } from "./StoryGuide";
import { OVERVIEW_READABLE_ZOOM } from "./overview";
import { useNarrowWindow } from "./narrowWindow";

/** Flow units between the points an edge is sampled at; small enough that a box per step hugs the curve. */
const LINE_STEP = 16;
const NO_LINES: Rect[] = [];

function lineBoxes(path: SVGPathElement): Rect[] {
  const length = path.getTotalLength();
  const steps = Math.max(1, Math.ceil(length / LINE_STEP));
  const points = Array.from({ length: steps + 1 }, (_, index) => path.getPointAtLength(length * index / steps));
  return points.slice(1).map((end, index) => ({
    left: Math.min(points[index].x, end.x), right: Math.max(points[index].x, end.x),
    top: Math.min(points[index].y, end.y), bottom: Math.max(points[index].y, end.y)
  }));
}

/** `overlays` are pane pixels; `lines` are flow coordinates, so they stay true while the camera moves. */
type Measurements = { widths: Record<string, number>; overlays: Rect[]; lines: Rect[]; branchTop: number };

export function LaneBands({ bands, markers, compact, guide }: { guide: GuideActions; bands: readonly LaneBand[]; markers: readonly DrawnExternalMarker[]; compact: boolean }) {
  const { x, y, zoom } = useViewport();
  const [zooming, setZooming] = useState(false);
  // During a flight, dozens of names can cross the pane. Lay them out at rest, but keep them live for pans and single zoom steps.
  useOnViewportChange(useMemo(() => {
    let start = 0, changed = false;
    return {
      onStart: ({ zoom }: Viewport) => { start = zoom; changed = false; },
      onChange: ({ zoom }: Viewport) => {
        if (zoom === start) return;
        if (changed) setZooming(true);
        changed = true;
      },
      onEnd: () => setZooming(false)
    };
  }, []));
  const nodes = useNodes<ReturnType<typeof toFlow>["nodes"][number]>();
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  const layerRef = useRef<HTMLDivElement>(null);
  const [measurements, setMeasurements] = useState<Measurements>({ widths: {}, overlays: [], lines: [], branchTop: Infinity });
  const drawn = useRef<{ paths: string; boxes: Rect[] }>({ paths: "", boxes: NO_LINES });
  // Only a movable name needs the drawn lines, and sampling every edge is not free.
  const movable = useNarrowWindow() && compact;
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const workspace = layer?.closest(".workspace");
    if (!layer || !workspace) return;
    const labels = [...layer.querySelectorAll<HTMLElement>("[data-lane-measure]")];
    const overlays = () => [...workspace.querySelectorAll<HTMLElement>(".react-flow__panel, .validation-fab, .validation-fab strong, .validation-drawer, .canvas-navigation-help, .canvas-notices, .actor-empty")];
    const update = () => {
      const origin = layer.getBoundingClientRect();
      const edges = movable ? [...workspace.querySelectorAll<SVGPathElement>(".react-flow__edge-path")] : [];
      const paths = edges.map((edge) => edge.getAttribute("d")).join("\n");
      if (paths !== drawn.current.paths) drawn.current = { paths, boxes: edges.flatMap(lineBoxes) };
      const next: Measurements = {
        branchTop: Math.min(...[...workspace.querySelectorAll<HTMLElement>(".scene-branch-label")].map((label) => Number(label.dataset.bottom) - label.offsetHeight)),
        lines: movable ? drawn.current.boxes : NO_LINES,
        widths: Object.fromEntries(labels.map((label) => [label.dataset.laneMeasure!, label.getBoundingClientRect().width])),
        overlays: overlays().map((element) => element.getBoundingClientRect()).filter((rect) => rect.width && rect.height).map((rect) => ({ left: rect.left - origin.left, right: rect.right - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top }))
      };
      setMeasurements((previous) => previous.lines === next.lines && previous.branchTop === next.branchTop && JSON.stringify([previous.widths, previous.overlays]) === JSON.stringify([next.widths, next.overlays]) ? previous : next);
    };
    update();
    const observer = new ResizeObserver(update);
    [layer, ...labels, ...overlays()].forEach((element) => observer.observe(element));
    const mutations = new MutationObserver((changes) => {
      if (changes.every((change) => layer.contains(change.target))) return;
      overlays().forEach((element) => observer.observe(element));
      update();
    });
    mutations.observe(workspace, { childList: true, subtree: true, attributes: true, attributeFilter: movable ? ["d", "data-bottom"] : ["data-bottom"] });
    return () => { mutations.disconnect(); observer.disconnect(); };
  }, [bands, paneWidth, paneHeight, movable]);
  // These elements move with the viewport or stay hidden for measurement; neither needs new props per frame.
  const background = useMemo(() => <ViewportPortal>
    {bands.map((band) => <div key={band.key} className={`lane-band lane-${band.tone}`} data-lane={band.laneId} style={{ transform: `translate(${band.x}px, ${band.y}px)`, width: band.width, height: band.height, borderLeftColor: band.color }} />)}
  </ViewportPortal>, [bands]);
  const measures = useMemo(() => bands.map((band) => <span key={`measure:${band.key}`} className="lane-label-measure" data-lane-measure={band.key} aria-hidden="true">{band.label}</span>), [bands]);
  const toPane = (rect: Rect) => ({ left: x + rect.left * zoom, right: x + rect.right * zoom, top: y + rect.top * zoom, bottom: y + rect.bottom * zoom });
  const bandRects = bands.map((band) => toPane({ left: band.x, right: band.x + band.width, top: band.y, bottom: band.y + band.height }));
  const covered = [...measurements.overlays, ...markers.map((marker) => toPane({ left: marker.x, right: marker.x + marker.width, top: marker.y, bottom: marker.y + marker.height })), ...nodes.filter((node) => !node.hidden && !["story", "slice"].includes(node.data.projectNode.type))
    .map((node) => toPane({ left: node.position.x, right: node.position.x + (node.measured?.width ?? node.initialWidth ?? 0), top: node.position.y, bottom: node.position.y + (node.measured?.height ?? node.initialHeight ?? 0) }))];
  const lines = measurements.lines.map(toPane);
  const labels: Rect[] = [];
  return <>
    {background}
    <div className="lane-labels" ref={layerRef}>
      {measures}
      {bands.map((band, index) => {
        const rect = bandRects[index];
        const visibleTop = Math.max(0, rect.top);
        if (Math.min(paneHeight, rect.bottom) - visibleTop < MIN_LABEL_HEIGHT) return null;
        const width = measurements.widths[band.key];
        if (!width) return null;
        const top = visibleTop + 3;
        const left = placeLaneLabel({ band: rect, covered, lines, movable, top, width, paneWidth, gutter: LANE_LABEL_GUTTER });
        if (left === null) return null;
        labels.push({ left, right: left + width, top, bottom: top + 20 });
        return <span key={band.key} className="lane-label" style={{ top, left, borderColor: band.color }}>{band.label}</span>;
      })}
      {!zooming && zoom < OVERVIEW_READABLE_ZOOM && <StoryGuide key={nodes.find((node) => node.data.selected)?.id} nodes={nodes} branchTop={y + measurements.branchTop * zoom} view={{ x, y, zoom }} pane={{ width: paneWidth, height: paneHeight }}
        obstacles={[...covered, ...labels]} actions={guide} />}
    </div>
  </>;
}
