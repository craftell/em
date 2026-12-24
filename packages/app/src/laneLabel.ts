/** Screen pixels. */
export type Rect = { left: number; right: number; top: number; bottom: number };

/** Rendered height of `.lane-label`, in screen pixels. */
const HEIGHT = 20;
const GAP = 4;
const PANE_MARGIN = 8;

type LaneLabel = {
  band: Rect;
  /** Other lane bands. A name never jumps across one, or it would read as that lane's name. */
  others: readonly Rect[];
  /** Cards and controls no name may cover. */
  covered: readonly Rect[];
  top: number;
  width: number;
  paneWidth: number;
  /** Space the fitted camera keeps left of the bands. */
  gutter: number;
};

/** The left edge for a lane's name, or null when neither its usual position nor the space beside the band has room. */
export function placeLaneLabel({ band, others, covered, top, width, paneWidth, gutter }: LaneLabel): number | null {
  const inRow = (rect: Rect) => rect.top < top + HEIGHT && rect.bottom > top;
  const usualFrom = band.left >= gutter ? Math.max(PANE_MARGIN, band.left - gutter) : Math.max(PANE_MARGIN, band.left);
  const usual = firstFree(usualFrom, Math.min(paneWidth - PANE_MARGIN, band.right), width, covered.filter(inRow));
  if (usual !== null || band.left >= paneWidth) return usual;
  const neighbours = others.filter((other) => inRow(other) && other.left < band.left);
  const from = Math.max(PANE_MARGIN, band.left - gutter, ...neighbours.map((other) => other.right + GAP));
  return firstFree(from, Math.min(paneWidth - PANE_MARGIN, band.left - GAP), width, covered.filter(inRow));
}

function firstFree(from: number, to: number, width: number, obstacles: Rect[]): number | null {
  let left = from;
  for (const rect of obstacles.sort((a, b) => a.left - b.left)) {
    if (left + width <= rect.left - GAP) break;
    if (left < rect.right + GAP) left = rect.right + GAP;
  }
  return left + width > to ? null : left;
}
