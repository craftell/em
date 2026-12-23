import { ViewportPortal } from "@xyflow/react";
import type { DrawnExternalMarker } from "./layout";

export function ExternalMarkers({ markers }: { markers: readonly DrawnExternalMarker[] }) {
  if (!markers.length) return null;
  return <ViewportPortal>
    <svg className="external-connections" aria-hidden="true">
      <defs><marker id="external-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" /></marker></defs>
      {markers.map((marker) => {
        const x1 = marker.x + marker.width / 2;
        const y1 = marker.y + marker.height / 2;
        const x2 = marker.processorX + 89;
        const y2 = marker.processorY + 46;
        const start = marker.direction === "in" ? [x1, y1] : [x2, y2];
        const end = marker.direction === "in" ? [x2, y2] : [x1, y1];
        return <path key={JSON.stringify([marker.processorId, marker.direction, marker.system])} d={`M ${start[0]} ${start[1]} L ${end[0]} ${end[1]}`} markerEnd="url(#external-arrow)" />;
      })}
    </svg>
    {markers.map((marker) => <div className="external-marker" key={JSON.stringify([marker.processorId, marker.direction, marker.system])}
      style={{ transform: `translate(${marker.x}px, ${marker.y}px)`, width: marker.width, height: marker.height }}
      title={`${marker.system}: ${marker.signals.join(", ")}`} aria-label={`${marker.direction === "in" ? "Input from" : "Output to"} ${marker.system}`}>
      <strong>{marker.direction === "in" ? "Input" : "Output"}</strong><span>{marker.system}</span>
    </div>)}
  </ViewportPortal>;
}
