import assert from "node:assert/strict";

// Playwright's own click first scrolls clipped containers, which moves a hidden control into reach. A reader cannot do that.
export async function clickWhereShown(page, control) {
  const box = await control.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const reachable = await control.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), point);
  assert.ok(reachable, `the control at ${JSON.stringify(box)} is covered or off screen`);
  await page.mouse.click(point.x, point.y);
}

// The characters a reader can see: nothing covers them, and no panel cuts them off.
export function shownText(element) {
  return element.evaluate((shown) => {
    const texts = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let seen = "";
    while (texts.nextNode()) seen += [...texts.currentNode.data].filter((character, index) => {
      range.setStart(texts.currentNode, index);
      range.setEnd(texts.currentNode, index + 1);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      // At a line break the browser gives a space height but no width, so neither side is a valid hit target.
      if (character === " " && left === right && bottom > top) return true;
      return [left + 1, right - 1].every((x) => shown.contains(document.elementFromPoint(x, (top + bottom) / 2)));
    }).join("");
    return seen;
  });
}

export async function clickStoryAction(page, name) {
  const action = page.getByRole("button", { name, exact: true });
  if (!(await action.isVisible())) await clickWhereShown(page, page.getByRole("button", { name: "Open menu" }));
  await clickWhereShown(page, action);
}
