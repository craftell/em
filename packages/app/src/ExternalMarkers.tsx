import { ViewportPortal } from "@xyflow/react";
import type { DrawnExternalMarker } from "./layout";

function edge(center: [number, number], size: [number, number], toward: [number, number]): [number, number] {
  const dx = toward[0] - center[0];
  const dy = toward[1] - center[1];
  const scale = Math.min(dx ? size[0] / 2 / Math.abs(dx) : Infinity, dy ? size[1] / 2 / Math.abs(dy) : Infinity);
  return [center[0] + dx * scale, center[1] + dy * scale];
}

export function ExternalMarkers({ markers }: { markers: readonly DrawnExternalMarker[] }) {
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
        return <path key={JSON.stringify([marker.processorId, marker.direction, marker.system])} data-processor={marker.processorId} data-direction={marker.direction} d={`M ${start[0]} ${start[1]} L ${end[0]} ${end[1]}`} markerEnd="url(#external-arrow)" />;
      })}
    </svg>
    {markers.map((marker) => <div className="external-marker" key={JSON.stringify([marker.processorId, marker.direction, marker.system])}
      style={{ transform: `translate(${marker.x}px, ${marker.y}px)`, width: marker.width, height: marker.height }}
      title={`${marker.system}: ${marker.signals.join(", ")}`} aria-label={`${marker.direction === "in" ? "Input from" : "Output to"} ${marker.system}`}>
      <strong>{marker.direction === "in" ? "Input" : "Output"}</strong><span>{marker.system}</span>
    </div>)}
  </ViewportPortal>;
}
