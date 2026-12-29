import fc from "fast-check";
import { expect, it } from "vitest";
import { guideNames } from "./guideNames";

it("keeps the chosen name in the overview without covering another name or a Story", () => {
  const size = fc.integer({ min: 1, max: 500 });
  fc.assert(fc.property(fc.integer({ min: 320, max: 1440 }), fc.integer({ min: 24, max: 400 }),
    fc.array(size, { minLength: 1, maxLength: 50 }), fc.nat(), (width, top, spans, choice) => {
      const scale = width / spans.reduce((a, b) => a + b);
      let x = 0;
      const stories = spans.map((span, i) => {
        const left = x;
        x += span * scale;
        return { id: String(i), name: `Order ${i}`, nodeId: `story:${i}`, left, right: x, top, bottom: top + 120 };
      });
      const chosen = stories[choice % stories.length];
      const names = guideNames(stories, chosen, width, stories, top);
      expect(names[0]?.story).toBe(chosen);
      let end = 0;
      for (const { style } of names.sort((a, b) => a.style.left - b.style.left)) {
        expect(style.left).toBeGreaterThanOrEqual(end);
        end = style.left + style.width;
        expect(end).toBeLessThanOrEqual(width);
        expect(style.top).toBeGreaterThanOrEqual(0);
        expect(style.top + style.height).toBeLessThanOrEqual(top);
      }
    }), { seed: 5402, numRuns: 1000 });
});
