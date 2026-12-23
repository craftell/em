import { useLayoutEffect, useRef, useState } from "react";
import { ViewportPortal, useNodes, useStore, useViewport } from "@xyflow/react";
import type { LaneBand } from "./rows";
import type { DrawnExternalMarker } from "./layout";

/** Screen pixels kept free left of the bands when the camera is fitted, so names do not cover cards. */
export const LANE_LABEL_GUTTER = 168;

type Rect = { left: number; right: number; top: number; bottom: number };
type Measurements = { widths: Record<string, number>; overlays: Rect[] };

export function LaneBands({ bands, markers }: { bands: readonly LaneBand[]; markers: readonly DrawnExternalMarker[] }) {
  const { x, y, zoom } = useViewport();
  const nodes = useNodes();
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  const layerRef = useRef<HTMLDivElement>(null);
  const [measurements, setMeasurements] = useState<Measurements>({ widths: {}, overlays: [] });
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const workspace = layer?.closest(".workspace");
    if (!layer || !workspace) return;
    const labels = [...layer.querySelectorAll<HTMLElement>("[data-lane-measure]")];
    const overlays = () => [...workspace.querySelectorAll<HTMLElement>(".react-flow__panel, .validation-fab, .validation-fab strong, .validation-drawer, .canvas-navigation-help, .canvas-notices, .actor-empty")];
    const update = () => {
      const origin = layer.getBoundingClientRect();
      const next: Measurements = {
        widths: Object.fromEntries(labels.map((label) => [label.dataset.laneMeasure!, label.getBoundingClientRect().width])),
        overlays: overlays().map((element) => element.getBoundingClientRect()).filter((rect) => rect.width && rect.height).map((rect) => ({ left: rect.left - origin.left, right: rect.right - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top }))
      };
      setMeasurements((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    update();
    const observer = new ResizeObserver(update);
    [layer, ...labels, ...overlays()].forEach((element) => observer.observe(element));
    const mutations = new MutationObserver(() => {
      overlays().forEach((element) => observer.observe(element));
      update();
    });
    mutations.observe(workspace, { childList: true, subtree: true });
    return () => { mutations.disconnect(); observer.disconnect(); };
  }, [bands, paneWidth, paneHeight]);
  if (!bands.length) return null;
  return <>
    <ViewportPortal>
      {bands.map((band) => <div key={band.key} className={`lane-band lane-${band.tone}`} data-lane={band.laneId} style={{ transform: `translate(${band.x}px, ${band.y}px)`, width: band.width, height: band.height, borderLeftColor: band.color }} />)}
    </ViewportPortal>
    <div className="lane-labels" ref={layerRef}>
      {bands.map((band) => <span key={`measure:${band.key}`} className="lane-label-measure" data-lane-measure={band.key} aria-hidden="true">{band.label}</span>)}
      {bands.map((band) => {
        const top = y + band.y * zoom;
        const height = band.height * zoom;
        const visibleTop = Math.max(0, top);
        if (Math.min(paneHeight, top + height) - visibleTop < 24) return null;
        const start = x + band.x * zoom;
        const end = start + band.width * zoom;
        const labelWidth = measurements.widths[band.key];
        if (!labelWidth) return null;
        let left = start >= LANE_LABEL_GUTTER ? Math.max(8, start - LANE_LABEL_GUTTER) : Math.max(8, start);
        const right = Math.min(paneWidth - 8, end);
        const labelTop = visibleTop + 3;
        const occupied = [...measurements.overlays, ...markers.map((marker) => ({ left: x + marker.x * zoom, right: x + (marker.x + marker.width) * zoom, top: y + marker.y * zoom, bottom: y + (marker.y + marker.height) * zoom })), ...nodes.filter((node) => !node.hidden && !["story", "slice"].includes((node.data.projectNode as { type?: string } | undefined)?.type ?? ""))
          .map((node) => ({ left: x + node.position.x * zoom, right: x + (node.position.x + (node.measured?.width ?? node.initialWidth ?? 0)) * zoom, top: y + node.position.y * zoom, bottom: y + (node.position.y + (node.measured?.height ?? node.initialHeight ?? 0)) * zoom }))]
          .filter((rect) => rect.top < labelTop + 20 && rect.bottom > labelTop)
          .sort((a, b) => a.left - b.left);
        for (const rect of occupied) {
          if (left + labelWidth <= rect.left - 4) break;
          if (left < rect.right + 4) left = rect.right + 4;
        }
        if (left + labelWidth > right) return null;
        return <span key={band.key} className="lane-label" style={{ top: labelTop, left, borderColor: band.color }}>{band.label}</span>;
      })}
    </div>
  </>;
}
