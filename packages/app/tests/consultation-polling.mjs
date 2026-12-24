import assert from "node:assert/strict";

export async function holdFirstConsultationPoll(page, pathname) {
  let polls = 0;
  let seen;
  let release;
  let fulfilled;
  const firstSeen = new Promise((resolve) => { seen = resolve; });
  const released = new Promise((resolve) => { release = resolve; });
  const firstFulfilled = new Promise((resolve) => { fulfilled = resolve; });
  const pattern = `**${pathname}`;
  await page.route(pattern, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    polls++;
    if (polls !== 1) return route.continue();
    const response = await route.fetch();
    seen();
    await released;
    await route.fulfill({ response });
    fulfilled();
  });
  const done = async () => {
    release();
    await firstFulfilled;
    await page.unroute(pattern);
    await page.clock.resume();
  };
  try {
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1));
    await page.clock.runFor(300);
    await firstSeen;
    await page.clock.runFor(1000);
    assert.equal(polls, 1, "A slow consultation read must finish before another poll starts.");
  } catch (error) {
    await done();
    throw error;
  }
  return done;
}
