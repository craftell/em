import { ViewportPortal } from "@xyflow/react";
import type { DrawnExternalMarker } from "./layout";

function edge(center: [number, number], size: [number, number], toward: [number, number]): [number, number] {
  const dx = toward[0] - center[0];
  const dy = toward[1] - center[1];
  const scale = Math.min(dx ? size[0] / 2 / Math.abs(dx) : Infinity, dy ? size[1] / 2 / Math.abs(dy) : Infinity);
  return [center[0] + dx * scale, center[1] + dy * scale];
}

function crossesMarker(start: [number, number], end: [number, number], marker: DrawnExternalMarker): boolean {
  let lower = 0;
  let upper = 1;
  for (const [origin, delta, min, max] of [
    [start[0], end[0] - start[0], marker.x, marker.x + marker.width],
    [start[1], end[1] - start[1], marker.y, marker.y + marker.height]
  ]) {
    if (delta === 0) {
      if (origin <= min || origin >= max) return false;
      continue;
    }
    const first = (min - origin) / delta;
    const second = (max - origin) / delta;
    lower = Math.max(lower, Math.min(first, second));
    upper = Math.min(upper, Math.max(first, second));
    if (lower >= upper) return false;
  }
  return true;
}

export function ExternalMarkers({ markers, dimmedNodeIds }: { markers: readonly DrawnExternalMarker[]; dimmedNodeIds: ReadonlySet<string> }) {
  if (!markers.length) return null;
  return <ViewportPortal>
    <svg className="external-connections" aria-hidden="true">
      <defs><marker id="external-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" /></marker></defs>
      {markers.map((marker) => {
        const external: [number, number] = [marker.x + marker.width / 2, marker.y + marker.height / 2];
        const processor: [number, number] = [marker.processorX + marker.processorWidth / 2, marker.processorY + marker.processorHeight / 2];
        const externalEdge = edge(external, [marker.width, marker.height], processor);
        const processorEdge = edge(processor, [marker.processorWidth, marker.processorHeight], external);
        const start = marker.direction === "in" ? externalEdge : processorEdge;
        const end = marker.direction === "in" ? processorEdge : externalEdge;
        const siblings = markers.filter((other) => other !== marker && other.processorId === marker.processorId && other.direction === marker.direction);
        let d = `M ${start[0]} ${start[1]} L ${end[0]} ${end[1]}`;
        if (siblings.some((other) => crossesMarker(start, end, other))) {
          const input = marker.direction === "in";
          const sideX = input
            ? Math.min(marker.x, ...siblings.map((other) => other.x), marker.processorX) - 12
            : Math.max(marker.x + marker.width, ...siblings.map((other) => other.x + other.width), marker.processorX + marker.processorWidth) + 12;
          const externalSide: [number, number] = [input ? marker.x : marker.x + marker.width, external[1]];
          const processorSide: [number, number] = [input ? marker.processorX : marker.processorX + marker.processorWidth, processor[1]];
          const from = input ? externalSide : processorSide;
          const to = input ? processorSide : externalSide;
          d = `M ${from[0]} ${from[1]} L ${sideX} ${from[1]} L ${sideX} ${to[1]} L ${to[0]} ${to[1]}`;
        }
        return <path key={JSON.stringify([marker.processorId, marker.direction, marker.system])} className={dimmedNodeIds.has(marker.processorId) ? "status-dimmed" : undefined} data-processor={marker.processorId} data-direction={marker.direction} d={d} markerEnd="url(#external-arrow)" />;
      })}
    </svg>
    {markers.map((marker) => <div className={`external-marker ${dimmedNodeIds.has(marker.processorId) ? "status-dimmed" : ""}`} key={JSON.stringify([marker.processorId, marker.direction, marker.system])}
      style={{ transform: `translate(${marker.x}px, ${marker.y}px)`, width: marker.width, height: marker.height }}
      title={`${marker.system}: ${marker.signals.join(", ")}`} aria-label={`${marker.direction === "in" ? "Input from" : "Output to"} ${marker.system}`}>
      <strong>{marker.direction === "in" ? "Input" : "Output"}</strong><span>{marker.system}</span>
    </div>)}
  </ViewportPortal>;
}
