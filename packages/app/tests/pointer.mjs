import assert from "node:assert/strict";

// Playwright's own click first scrolls clipped containers, which moves a hidden control into reach. A reader cannot do that.
export async function clickWhereShown(page, control) {
  const box = await control.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const reachable = await control.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), point);
  assert.ok(reachable, `the control at ${JSON.stringify(box)} is covered or off screen`);
  await page.mouse.click(point.x, point.y);
}
