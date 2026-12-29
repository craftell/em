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
