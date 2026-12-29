import fc from "fast-check";
import { expect, it } from "vitest";
import { fitDiagram } from "./fitDiagram";
import { stepCanvasZoom } from "./canvasViewport";

it("fits both ends including branch bounds, even when the viewer needs less than 1%", () => {
  const size = (min: number, max: number) => fc.integer({ min: min * 4, max: max * 4 }).map((n) => n / 4);
  const pane = fc.record({ width: size(320, 1440), height: size(120, 900) });
  const diagram = fc.record({ x: size(-500, 180), y: size(-200, 80), width: size(300, 120000), height: size(390, 12000) });
  fc.assert(fc.property(pane, diagram, size(0, 780), size(0, 160), (area, bounds, laneHeight, labelWidth) => {
    const controls = { x: 15, y: area.height - 165, width: 44, height: 150 };
    const fit = fitDiagram(bounds, area, laneHeight, controls, labelWidth);
    const left = fit.x + bounds.x * fit.zoom;
    const top = fit.y + bounds.y * fit.zoom;
    expect(fit.zoom).toBeGreaterThan(0);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(left + bounds.width * fit.zoom).toBeLessThanOrEqual(area.width);
    expect(top + bounds.height * fit.zoom).toBeLessThanOrEqual(area.height);
    expect(left >= controls.x + controls.width || top + bounds.height * fit.zoom <= controls.y).toBe(true);
    let view = fit;
    for (let n = 0; n < 6 && view.zoom < 0.75; n++) view = stepCanvasZoom(view, "in", area);
    expect(view.zoom).toBeGreaterThanOrEqual(0.75);
  }), { seed: 5401, numRuns: 1000 });
});
