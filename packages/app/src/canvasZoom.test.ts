import { expect, it } from "vitest";
import fc from "fast-check";
import { FIT_MIN_ZOOM, stepCanvasZoom, touchCanvasViewport, wheelCanvasViewport } from "./canvasViewport";

// The overview must be readable in six presses even when Fit View reaches its lower limit.
it("reaches reading size from every whole percentage below 75% without reversing direction", () => {
  for (let percent = FIT_MIN_ZOOM * 100; percent < 75; percent++) {
    let view = { x: 0, y: 0, zoom: percent / 100 };
    for (let i = 0; i < 6 && view.zoom < 0.75; i++) {
      const next = stepCanvasZoom(view, "in", { width: 320, height: 370 });
      expect(next.zoom).toBeGreaterThan(view.zoom);
      view = next;
    }
    expect(view.zoom).toBeGreaterThanOrEqual(0.75);
  }
});

const pixel = fc.integer({ min: 0, max: 1440 });
const origin = fc.integer({ min: -50000, max: 1440 });
const zoom = fc.integer({ min: 10, max: 1800 }).map((n) => n / 1000);
const view = fc.record({ x: origin, y: origin, zoom });
const pane = fc.constantFrom({ width: 1080, height: 820 }, { width: 390, height: 427 }, { width: 320, height: 370 });

// Canvas zoom must not push a visible selection off the edge, even if the whole card no longer fits.
it("keeps the selected point inside the pane as the diagram grows", () => {
  fc.assert(fc.property(view, pane, pixel, pixel, pixel, pixel, fc.boolean(), (start, size, x, y, width, height, heading) => {
    const left = x % size.width, top = y % size.height;
    const box = { heading, x: left, y: top, width: width % (size.width - left) + 1, height: height % (size.height - top) + 1 };
    const next = stepCanvasZoom(start, "in", size, box);
    for (const [axis, length] of [["x", "width"], ["y", "height"]] as const) {
      const middle = (box[axis] + box[length] / 2 - start[axis]) / start.zoom;
      const projected = next[axis] + middle * next.zoom;
      const half = Math.min(size[length], box[length] * next.zoom / start.zoom) / 2;
      expect(projected).toBeGreaterThanOrEqual(half - 1e-7);
      expect(projected).toBeLessThanOrEqual(size[length] - half + 1e-7);
    }
  }), { seed: 5309, numRuns: 1000 });
});

// A pinch changes both the distance and the midpoint. Returning both fingers to their start must restore the view.
it("tracks the moving midpoint even when the zoom reaches a limit", () => {
  const frame = fc.record({ x: pixel, y: pixel, distance: fc.integer({ min: 1, max: 480 }) });
  fc.assert(fc.property(view, frame, frame, (start, from, to) => {
    const next = touchCanvasViewport(start, from, to);
    for (const axis of ["x", "y"] as const) {
      const point = (from[axis] - start[axis]) / start.zoom;
      expect(point * next.zoom + next[axis]).toBeCloseTo(to[axis], 7);
    }
    expect(touchCanvasViewport(start, from, from)).toEqual(start);
  }), { seed: 5311, numRuns: 1000 });
});

// Trackpad pinch and modified wheel input must leave the diagram point under the cursor unchanged in both directions.
it("holds the cursor anchor on zoom and return, including at the limits", () => {
  fc.assert(fc.property(view, pane, pixel, pixel, fc.boolean(), fc.integer({ min: -300, max: 300 }), (start, size, x, y, ctrlKey, deltaY) => {
    const anchor = { x: x % size.width, y: y % size.height };
    const wheel = { deltaX: 0, deltaY, deltaMode: 0, ctrlKey, metaKey: !ctrlKey, shiftKey: false };
    const next = wheelCanvasViewport(start, wheel, size, anchor, FIT_MIN_ZOOM);
    const back = wheelCanvasViewport(next, { ...wheel, deltaY: -deltaY }, size, anchor, FIT_MIN_ZOOM);
    for (const axis of ["x", "y"] as const) {
      const point = (anchor[axis] - start[axis]) / start.zoom;
      for (const v of [next, back]) expect(point * v.zoom + v[axis]).toBeCloseTo(anchor[axis], 7);
    }
  }), { seed: 5310, numRuns: 1000 });
});
