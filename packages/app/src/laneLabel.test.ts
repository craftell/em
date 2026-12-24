import { describe, expect, it } from "vitest";
import { placeLaneLabel, type Rect } from "./laneLabel";

// Intent: the approved request "show the lane name on a narrow view without covering cards or buttons,
// searching beside the band only when the usual position has no room; force no name where there is none",
// "only the narrow compact view moves names; keep both branch arrows".
// Fixture: rectangles in the shapes the 390px Ordering view draws (bands, cards, buttons, branch arrows).

const SEED = 20261224;
const CASES = 20000;

function generator(seed: number) {
  let state = seed;
  return (from: number, to: number) => {
    state = (state * 48271) % 2147483647;
    return from + (state % (to - from + 1));
  };
}

/** Every whole-pixel position, tried left to right: an answer that owes nothing to the placement code. */
function firstOpen(from: number, to: number, width: number, top: number, obstacles: Rect[]): number | null {
  for (let left = from; left + width <= to; left++) {
    const clear = obstacles.every((rect) => rect.bottom <= top || rect.top >= top + 20 || left + width <= rect.left - 4 || left >= rect.right + 4);
    if (clear) return left;
  }
  return null;
}

describe("lane name placement", () => {
  it("reads at the usual position, else beside the band where movable, never over a card, control or moved over a line", () => {
    const next = generator(SEED);
    const seen = { usual: 0, beside: 0, none: 0 };
    for (let index = 0; index < CASES; index++) {
      // Half the cases are the narrow view, with the band starting inside the fitted gutter.
      const narrow = next(0, 1) === 1;
      const paneWidth = narrow ? 390 : next(280, 1440);
      const top = next(3, 600);
      const rect = (): Rect => {
        const left = next(-200, paneWidth);
        const y = next(top - 60, top + 40);
        return { left, right: left + next(1, 160), top: y, bottom: y + next(1, 110) };
      };
      const list = () => Array.from({ length: next(0, 4) }, rect);
      const bandLeft = narrow ? next(90, 200) : next(-300, paneWidth + 100);
      const band = { left: bandLeft, right: bandLeft + next(20, 700), top: top - 3, bottom: top + next(21, 120) };
      const covered = list();
      // The Ordering view's case: a card inset in a narrow band, over the whole usual position.
      if (next(0, 1)) covered.push({ left: band.left + next(0, 10), right: band.right - next(0, 10), top: top - 3, bottom: top + next(12, 40) });
      // Branch arrows run as thin boxes down the left of the band.
      const lines = Array.from({ length: next(0, 2) }, (): Rect => {
        const left = band.left - next(-10, 120);
        return { left, right: left + next(0, 16), top: top - next(0, 16), bottom: top + next(0, 36) };
      });
      const movable = next(0, 3) > 0;
      const width = next(40, 160), gutter = 168;

      const usual = firstOpen(Math.max(8, band.left >= gutter ? band.left - gutter : band.left), Math.min(paneWidth - 8, band.right), width, top, covered);
      const moved = movable && band.left < paneWidth
        ? firstOpen(Math.max(8, band.left - gutter), Math.min(paneWidth - 8, band.left - 4), width, top, [...covered, ...lines])
        : null;
      seen[usual !== null ? "usual" : moved !== null ? "beside" : "none"]++;

      const actual = placeLaneLabel({ band, covered: [...covered], lines, movable, top, width, paneWidth, gutter });
      expect(actual, JSON.stringify({ index, band, covered, lines, movable, top, width, paneWidth })).toBe(usual ?? moved);
    }
    expect(Math.min(seen.usual, seen.beside, seen.none)).toBeGreaterThan(CASES / 20);
  });
});
