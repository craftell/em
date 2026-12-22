import { ViewportPortal, useStore, useViewport } from "@xyflow/react";
import type { LaneBand } from "./rows";

/** Screen pixels kept free left of the bands when the camera is fitted, so names do not cover cards. */
export const LANE_LABEL_GUTTER = 168;

export function LaneBands({ bands }: { bands: readonly LaneBand[] }) {
  const { x, y, zoom } = useViewport();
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
        if (height < 24 || top < 0 || top + height > paneHeight || x + band.x * zoom < LANE_LABEL_GUTTER) return null;
        return <span key={band.key} className="lane-label" style={{ top: Math.max(top, 0) + 3, left: Math.max(8, x + band.x * zoom - LANE_LABEL_GUTTER), borderColor: band.color }}>{band.label}</span>;
      })}
    </div>
  </>;
}
