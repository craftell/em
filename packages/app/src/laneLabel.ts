/** Screen pixels. */
export type Rect = { left: number; right: number; top: number; bottom: number };

/** Rendered height of `.lane-label`, in screen pixels. */
const HEIGHT = 20;
export const MIN_LABEL_HEIGHT = HEIGHT + 4;
export const LANE_LABEL_GUTTER = 168;
const GAP = 4;
const PANE_MARGIN = 8;

type LaneLabel = {
  band: Rect;
  /** Cards and controls no name may cover. */
  covered: readonly Rect[];
  /** Drawn edges. Only a name moved beside its band has to clear them, so usual positions stay as they were. */
  lines: readonly Rect[];
  /** Whether a name with no room in its usual position may move beside its band. */
  movable: boolean;
  top: number;
  width: number;
  paneWidth: number;
  /** Space the fitted camera keeps left of the bands. */
  gutter: number;
};

/** The left edge for a lane's name, or null when no position it may take has room. */
export function placeLaneLabel({ band, covered, lines, movable, top, width, paneWidth, gutter }: LaneLabel): number | null {
  const inRow = (rect: Rect) => rect.top < top + HEIGHT && rect.bottom > top;
  const usualFrom = band.left >= gutter ? Math.max(PANE_MARGIN, band.left - gutter) : Math.max(PANE_MARGIN, band.left);
  const usual = firstFree(usualFrom, Math.min(paneWidth - PANE_MARGIN, band.right), width, covered.filter(inRow));
  if (usual !== null || !movable || band.left >= paneWidth) return usual;
  return firstFree(Math.max(PANE_MARGIN, band.left - gutter), Math.min(paneWidth - PANE_MARGIN, band.left - GAP), width, [...covered, ...lines].filter(inRow));
}

function firstFree(from: number, to: number, width: number, obstacles: Rect[]): number | null {
  let left = from;
  for (const rect of obstacles.sort((a, b) => a.left - b.left)) {
    if (left + width <= rect.left - GAP) break;
    if (left < rect.right + GAP) left = rect.right + GAP;
  }
  return left + width > to ? null : left;
}
