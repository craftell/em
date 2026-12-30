export type CanvasViewport = { x: number; y: number; zoom: number };
export type CanvasPoint = { x: number; y: number };
export type CanvasSize = { width: number; height: number };
export type CanvasWheel = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
};

export const CANVAS_MIN_ZOOM = 0.2;
export const CANVAS_MAX_ZOOM = 1.8;
export const FIT_MIN_ZOOM = 0.01;
const zoomStops = [FIT_MIN_ZOOM, 0.03, 0.07, 0.15, 0.3, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, CANVAS_MAX_ZOOM];
const descendingZoomStops = [...zoomStops].reverse();
const LINE_HEIGHT = 16;
const ZOOM_SPEED = 0.0025;

export function normalizeWheelDelta(wheel: CanvasWheel, size: CanvasSize): CanvasPoint {
  const xUnit = wheel.deltaMode === 1 ? LINE_HEIGHT : wheel.deltaMode === 2 ? size.width : 1;
  const yUnit = wheel.deltaMode === 1 ? LINE_HEIGHT : wheel.deltaMode === 2 ? size.height : 1;
  return { x: wheel.deltaX * xUnit, y: wheel.deltaY * yUnit };
}

// Viewport translations are screen pixels, so panning must not be divided by zoom.
export function panCanvasViewport(viewport: CanvasViewport, delta: CanvasPoint): CanvasViewport {
  return { ...viewport, x: viewport.x + delta.x, y: viewport.y + delta.y };
}

export function zoomCanvasViewport(viewport: CanvasViewport, anchor: CanvasPoint, requestedZoom: number, minZoom = CANVAS_MIN_ZOOM): CanvasViewport {
  if (Number.isNaN(requestedZoom) || viewport.zoom <= 0) return viewport;
  const zoom = Math.min(CANVAS_MAX_ZOOM, Math.max(minZoom, requestedZoom));
  const ratio = zoom / viewport.zoom;
  return {
    x: anchor.x - (anchor.x - viewport.x) * ratio,
    y: anchor.y - (anchor.y - viewport.y) * ratio,
    zoom
  };
}

export type TouchFrame = CanvasPoint & { distance: number };

export function touchCanvasViewport(view: CanvasViewport, start: TouchFrame, current: TouchFrame, minZoom = FIT_MIN_ZOOM): CanvasViewport {
  const scale = start.distance > 0 ? current.distance / start.distance : 1;
  const zoomed = zoomCanvasViewport(view, start, view.zoom * scale, minZoom);
  return panCanvasViewport(zoomed, { x: current.x - start.x, y: current.y - start.y });
}

export function wheelCanvasViewport(viewport: CanvasViewport, wheel: CanvasWheel, size: CanvasSize, anchor: CanvasPoint, minZoom = CANVAS_MIN_ZOOM): CanvasViewport {
  const delta = normalizeWheelDelta(wheel, size);
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return viewport;
  // Browsers also encode trackpad pinch as Ctrl+wheel on macOS.
  if (wheel.metaKey || wheel.ctrlKey) {
    const amount = Math.max(-1000, Math.min(1000, delta.y || delta.x));
    return zoomCanvasViewport(viewport, anchor, viewport.zoom * Math.exp(-amount * ZOOM_SPEED), minZoom);
  }
  // Some browsers already convert Shift+wheel to deltaX; don't convert it twice.
  const x = wheel.shiftKey ? delta.x || delta.y : delta.x;
  const y = wheel.shiftKey ? 0 : delta.y;
  return panCanvasViewport(viewport, { x: -x, y: -y });
}

/** A node or Slice in flow units. */
export type CanvasBox = CanvasPoint & CanvasSize;

export type ZoomAction = "in" | "out" | "reset";

/** The selection is the visible text or card in pane pixels, not the full height of its Slice. */
export function stepCanvasZoom(view: CanvasViewport, action: ZoomAction, pane: CanvasSize, selection?: CanvasBox & { heading?: boolean }, minZoom = FIT_MIN_ZOOM): CanvasViewport {
  // A fractional wheel zoom can already display the next stop's percentage.
  const displayed = Math.max(FIT_MIN_ZOOM, Math.round(view.zoom * 100) / 100);
  const zoom = action === "reset" ? 1 : action === "in"
    ? zoomStops.find((level) => level > displayed) ?? CANVAS_MAX_ZOOM
    : descendingZoomStops.find((level) => level < displayed) ?? minZoom;
  if (zoom === view.zoom) return view;
  const center = { x: pane.width / 2, y: pane.height / 2 };
  if (!selection || selection.x >= pane.width || selection.y >= pane.height ||
    selection.x + selection.width <= 0 || selection.y + selection.height <= 0) {
    return zoomCanvasViewport(view, center, zoom, minZoom);
  }
  const anchor = { x: selection.x + selection.width / 2, y: selection.y + selection.height / 2 };
  const next = zoomCanvasViewport(view, anchor, zoom, minZoom);
  // Bring the selection in from the edge while zooming out of the overview. Leave space below a heading for its cards.
  const approach = zoom > view.zoom && view.zoom < 0.75 ? 1 - view.zoom / zoom : 0;
  const shift = (point: number, length: number, available: number, target: number) => {
    const margin = Math.min(available / 2, length * zoom / view.zoom / 2 + 12);
    const position = point + approach * (target - point);
    return Math.max(margin, Math.min(position, available - margin)) - point;
  };
  return panCanvasViewport(next, {
    x: shift(anchor.x, selection.width, pane.width, center.x),
    y: shift(anchor.y, selection.height, pane.height, selection.heading ? 24 : center.y)
  });
}

/**
 * The camera a diff opens with: its leftmost change, with that change's Slice starting `gutter` pixels in, where the lane names end.
 * `viewport` shows the start of the diagram and `right` is where the diagram ends. A change that already shows leaves that axis alone.
 */
export function openAtFirstChange(viewport: CanvasViewport, changes: readonly CanvasBox[], slices: readonly CanvasBox[], pane: CanvasSize, right: number, gutter: number): CanvasViewport {
  const [first] = [...changes].sort((a, b) => a.x - b.x || a.y - b.y);
  if (!first) return viewport;
  const { zoom } = viewport;
  const slice = slices.find((item) => item.x <= first.x && first.x < item.x + item.width);
  const x = viewport.x + right * zoom <= pane.width ? viewport.x : Math.min(viewport.x, gutter - (slice ?? first).x * zoom);
  // A change taller than the window keeps its top in view rather than its bottom.
  const y = Math.min(viewport.y, Math.max(pane.height - 24 - (first.y + first.height) * zoom, 24 - first.y * zoom));
  return { x, y, zoom };
}

/** Pane coordinates exclude the toolbar and the open inspector. */
export function sliceViewport(pane: CanvasBox, slice: CanvasBox, card?: CanvasBox): CanvasViewport {
  const margin = 12;
  const width = pane.width - 2 * margin;
  const height = pane.height - 2 * margin;
  if (!card) return { x: pane.x + margin - slice.x, y: pane.y + margin - slice.y, zoom: 1 };
  const right = card.x + card.width;
  const bottom = card.y + card.height;
  const together = Math.min(width / (right - slice.x), height / (bottom - slice.y));
  // Below this scale the card's text is hard to read. Details keeps the name when the header is too far away.
  const showHeader = together >= 0.9;
  const zoom = Math.max(0.9, Math.min(1.25, showHeader ? together : Math.min(width / card.width, height / card.height)));
  const center = (start: number, size: number) => pane.x + pane.width / 2 - (start + size / 2) * zoom;
  const x = showHeader
    ? Math.min(pane.x + pane.width - margin - right * zoom, Math.max(pane.x + margin - slice.x * zoom, center(slice.x, slice.width)))
    : center(card.x, card.width);
  const y = showHeader ? pane.y + margin - slice.y * zoom : pane.y + Math.max(margin, (pane.height - card.height * zoom) / 2) - card.y * zoom;
  return { x, y, zoom };
}
