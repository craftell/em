import assert from "node:assert/strict";

async function within(promise, description) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out waiting for ${description}`)), 5000); })]);
  } finally {
    clearTimeout(timer);
  }
}

export async function holdFirstConsultationPoll(page, pathname) {
  let polls = 0;
  let seen;
  let release;
  let fulfilled;
  let routeError;
  const firstSeen = new Promise((resolve) => { seen = resolve; });
  const released = new Promise((resolve) => { release = resolve; });
  const firstFulfilled = new Promise((resolve) => { fulfilled = resolve; });
  const pattern = `**${pathname}`;
  await page.evaluate((target) => {
    const probe = { original: window.fetch, count: 0, wrapped: null };
    probe.wrapped = function (input, init) {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (url.pathname === target && method.toUpperCase() === "GET") probe.count++;
      return probe.original.apply(this, arguments);
    };
    window.__consultationPollProbe = probe;
    window.fetch = probe.wrapped;
  }, pathname);
  await page.route(pattern, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    polls++;
    if (polls !== 1) return route.continue();
    try {
      const response = await route.fetch();
      seen();
      await released;
      await route.fulfill({ response });
    } catch (error) {
      routeError = error;
      seen();
    } finally {
      fulfilled();
    }
  });
  const done = async () => {
    release();
    try {
      await within(firstFulfilled, "the held consultation response");
      if (routeError) throw routeError;
    } finally {
      try { await within(page.unroute(pattern), "the route cleanup"); }
      finally {
        try {
          await page.evaluate(() => {
            const probe = window.__consultationPollProbe;
            if (probe && window.fetch === probe.wrapped) window.fetch = probe.original;
            delete window.__consultationPollProbe;
          });
        } finally { await within(page.clock.resume(), "the browser clock"); }
      }
    }
  };
  try {
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1));
    await page.clock.runFor(300);
    await within(firstSeen, "the first consultation poll");
    await page.clock.runFor(1000);
    const requested = await page.evaluate(() => window.__consultationPollProbe.count);
    assert.equal(requested, 1, "A slow consultation read must finish before another poll starts.");
  } catch (error) {
    await done();
    throw error;
  }
  return done;
}
