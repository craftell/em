// Intent: the user's ask to see the businesses in time order with their branches on one map.
import { describe, expect, it } from "vitest";
import { businessMapLayout, CARD_WIDTH } from "./businessMapLayout";

const ids = ["a", "b", "c", "d", "e"];
const story = (id: string, index: number) => JSON.stringify([id, String(index)]);
const business = (id: string, after: string[], onMap = true) => ({
  id, name: id, onMap,
  // Different heights, so that a column is not a grid.
  storyIds: Array.from({ length: ids.indexOf(id) % 3 }, (_, index) => story(id, index)),
  after: after.map((feature) => ({ feature, ...(feature === "a" ? { condition: "when " + id } : {}) }))
});

describe("business map layout", () => {
  // Every order between five businesses: each of the ten pairs is unlinked, one way or the other, without a circle.
  it("stands each business right of all it follows, and lets no card or arrow cross another card", () => {
    const pairs = ids.flatMap((one, index) => ids.slice(index + 1).map((other) => [one, other]));
    let drawn = 0;
    for (let number = 0; number < 3 ** pairs.length; number += 1) {
      const after = new Map(ids.map((id) => [id, [] as string[]]));
      let rest = number;
      for (const [one, other] of pairs) {
        const way = rest % 3;
        rest = Math.floor(rest / 3);
        if (way === 1) after.get(other)!.push(one);
        if (way === 2) after.get(one)!.push(other);
      }
      const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
        after.get(to)!.some((previous) => previous === from || (!seen.has(previous) && reaches(from, previous, seen.add(previous))));
      if (ids.some((id) => reaches(id, id))) continue;
      drawn += 1;
      const layout = businessMapLayout({ path: "", businesses: ids.map((id) => business(id, after.get(id)!)) });
      const boxes = new Map(layout.cards.map((card) => [card.business.id, {
        left: card.x, right: card.x + CARD_WIDTH, top: card.y, bottom: card.y + card.cardTop + card.cardHeight
      }]));
      expect(boxes.size).toBe(5);
      for (const [one, other] of pairs) {
        const a = boxes.get(one)!, b = boxes.get(other)!;
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
      }
      for (const arrow of layout.arrows) {
        const from = boxes.get(arrow.from)!, to = boxes.get(arrow.to)!;
        expect(from.right).toBeLessThan(to.left);
        // One passing point in every column between the two, clear of that column's cards.
        const between = [...new Set([...boxes.values()].map((box) => box.left))].filter((left) => left > from.left && left < to.left);
        expect(arrow.through.map((point) => point.x)).toEqual(between.sort((a, b) => a - b));
        for (const point of arrow.through) {
          expect([...boxes.values()].filter((box) => box.left === point.x && point.y > box.top && point.y < box.bottom)).toEqual([]);
        }
      }
      expect(layout.arrows).toHaveLength([...after.values()].flat().length);
    }
    // The number of labelled directed acyclic graphs on five nodes.
    expect(drawn).toBe(29281);
  }, 120_000);

  it("names each condition above its business, with what it follows when there is more than one", () => {
    const layout = businessMapLayout({ path: "", businesses: [business("a", []), business("b", ["a"]), business("c", ["a", "b"])] });
    expect(layout.cards.map((card) => card.conditions)).toEqual([[], ["when b"], ["when c (after a)"]]);
  });

  // Intent: the review of this change, any feature id is valid and businesses that share a name are told apart.
  it("keeps an arrow clear of a feature whose id reads like a passing point", () => {
    const odd = JSON.stringify(["a", "c", 1]);
    const layout = businessMapLayout({ path: "", businesses: [business("a", []), business("b", ["a"]), business("c", ["a", "b"]), business(odd, ["a"])] });
    const top = (id: string) => layout.cards.find((card) => card.business.id === id)!;
    const [point] = layout.arrows.find((arrow) => arrow.from === "a" && arrow.to === "c")!.through;
    for (const card of [top("b"), top(odd)]) expect(point.y <= card.y || point.y >= card.y + card.cardTop + card.cardHeight).toBe(true);
  });

  it("adds ids to the names and conditions of businesses that share a name", () => {
    const layout = businessMapLayout({ path: "", businesses: [{ ...business("a", []), name: "Payment" }, { ...business("b", []), name: "Payment" }, business("c", ["a", "b"])] });
    expect(layout.cards.map((card) => card.label)).toEqual(["Payment (a)", "Payment (b)", "c"]);
    expect(layout.cards[2].conditions).toEqual(["when c (after Payment (a))"]);
  });

  it("sets the businesses the map leaves out below it", () => {
    const layout = businessMapLayout({ path: "", businesses: [business("c", []), business("d", [], false)] });
    const [mapped, other] = layout.cards;
    expect(other.y).toBeGreaterThan(mapped.y + mapped.cardHeight);
    expect(layout.unlisted!.y).toBeLessThan(other.y);
  });
});
