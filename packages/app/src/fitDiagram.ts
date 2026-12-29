import { getViewportForBounds } from "@xyflow/react";
import { CANVAS_MAX_ZOOM, type CanvasBox, type CanvasSize, type CanvasViewport } from "./canvasViewport";
import { LANE_LABEL_GUTTER, MIN_LABEL_HEIGHT } from "./laneLabel";

export const FIT_OPTIONS = { padding: { left: `${LANE_LABEL_GUTTER + 8}px` as const, right: "24px" as const, y: "24px" as const } };

export function fitDiagram(bounds: CanvasBox, pane: CanvasSize, tallestLane: number, controls?: CanvasBox, labelWidth = 0): CanvasViewport {
  const padded = (left: number) => getViewportForBounds(bounds, pane.width, pane.height, 0, CANVAS_MAX_ZOOM, {
    ...FIT_OPTIONS.padding, left: `${left}px`
  });
  const gutter = LANE_LABEL_GUTTER + 8;
  let withNames = padded(gutter);
  if (controls && withNames.y + (bounds.y + bounds.height) * withNames.zoom > controls.y) {
    const besideControls = controls.x + controls.width + labelWidth + 8;
    if (besideControls > gutter) withNames = padded(besideControls);
  }
  if (withNames.zoom * tallestLane >= MIN_LABEL_HEIGHT) return withNames;

  const margin = Math.min(16, pane.width / 4, pane.height / 4);
  const fit = (left: number, bottom: number) => {
    const verticalMargin = Math.min(24, pane.height / 4);
    const zoom = Math.min((pane.width - left - 2 * margin) / bounds.width, (bottom - 2 * verticalMargin) / bounds.height, CANVAS_MAX_ZOOM);
    return {
      x: (pane.width + left - bounds.width * zoom) / 2 - bounds.x * zoom,
      y: (bottom - bounds.height * zoom) / 2 - bounds.y * zoom,
      zoom
    };
  };
  const full = fit(0, pane.height);
  if (!controls || full.y + (bounds.y + bounds.height) * full.zoom <= controls.y - margin ||
    full.x + bounds.x * full.zoom >= controls.x + controls.width + margin) return full;
  const above = fit(0, controls.y);
  const beside = fit(controls.x + controls.width, pane.height);
  if (above.zoom <= 0 && beside.zoom <= 0) return full;
  return above.zoom >= beside.zoom ? above : beside;
}
