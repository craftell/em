import { ViewportPortal, useNodes, useStore, useViewport } from "@xyflow/react";
import type { LaneBand } from "./rows";

/** Screen pixels kept free left of the bands when the camera is fitted, so names do not cover cards. */
export const LANE_LABEL_GUTTER = 168;

export function LaneBands({ bands }: { bands: readonly LaneBand[] }) {
  const { x, y, zoom } = useViewport();
  const nodes = useNodes();
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  if (!bands.length) return null;
  return <>
    <ViewportPortal>
      {bands.map((band) => <div key={band.key} className={`lane-band lane-${band.tone}`} data-lane={band.laneId} style={{ transform: `translate(${band.x}px, ${band.y}px)`, width: band.width, height: band.height, borderLeftColor: band.color }} />)}
    </ViewportPortal>
    <div className="lane-labels">
      {bands.map((band) => {
        const top = y + band.y * zoom;
        const height = band.height * zoom;
        const visibleTop = Math.max(0, top);
        if (Math.min(paneHeight, top + height) - visibleTop < 24) return null;
        const start = x + band.x * zoom;
        const end = start + band.width * zoom;
        const labelWidth = Math.min(160, [...band.label].length * 11 + 14);
        let left = start >= LANE_LABEL_GUTTER ? Math.max(8, start - LANE_LABEL_GUTTER) : Math.max(8, start);
        const right = Math.min(paneWidth - 8, end);
        const labelTop = visibleTop + 3;
        const occupied = nodes.filter((node) => !node.hidden && !["story", "slice"].includes((node.data.projectNode as { type?: string } | undefined)?.type ?? ""))
          .map((node) => ({ left: x + node.position.x * zoom, right: x + (node.position.x + (node.measured?.width ?? node.initialWidth ?? 0)) * zoom, top: y + node.position.y * zoom, bottom: y + (node.position.y + (node.measured?.height ?? node.initialHeight ?? 0)) * zoom }))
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
