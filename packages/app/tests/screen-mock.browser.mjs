import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { build as buildViewer } from 'vite';
import { loadEventModelProjectFromFiles } from '@emviz/parser';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const output = process.env.EMVIZ_EVIDENCE_DIR;
const slicePath = 'event-model/features/cart/cart.slice.yaml';
const project = loadEventModelProjectFromFiles([
  { path: '.event-modeling/config.yaml', content: 'paths:\n  features_dir: event-model/features\n' },
  { path: 'event-model/events.yaml', content: 'events:\n  CartUpdated:\n    fields: "items: string[]"\n' },
  { path: slicePath, content: `slice: Cart
screen:
  type: user
  name: Cart
  url: https://example.com/figma/cart
  mock: cart.svg
  executes: [UpdateCart]
commands:
  - name: UpdateCart
    produces: [CartUpdated]
` },
  { path: 'event-model/features/cart/cart.feature.yaml', content: `kind: feature
id: cart
schema_version: 1
name: Cart
stories:
  - id: cart
    name: Cart
    slices: [${slicePath}]
timelines:
  - id: lifecycle
    name: Cart lifecycle
    steps:
      - id: add
        story: cart
        slice: ${slicePath}
        screen_state: { id: empty, name: Empty cart, values: { items: [] } }
      - id: remove
        story: cart
        slice: ${slicePath}
        after: [add]
        screen_state: { id: filled, name: Updated cart, values: { items: [Coffee beans] } }
` }
]);
const screen = project.nodes.find((node) => node.type === 'screen');
assert.ok(screen);
const base64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168" viewBox="0 0 320 168"><rect width="320" height="168" fill="#e0edff"/><rect x="12" y="12" width="296" height="144" rx="8" fill="white"/><text x="24" y="49" font-size="21" fill="#142949">Shopping cart</text><text x="24" y="81" font-size="15" fill="#34496a">Coffee beans × 1</text><rect x="24" y="110" width="272" height="30" rx="5" fill="#265bd7"/><text x="121" y="131" font-size="15" fill="white">Checkout</text></svg>').toString('base64');
const mocks = { bindings: { [screen.id]: 'cart.svg' }, entries: { 'cart.svg': { status: 'ready', mime: 'image/svg+xml', base64 } } };
const diff = {
  base: { label: 'before' }, target: { label: 'after' },
  previousNodes: { [screen.id]: { ...screen, label: 'Basket' } },
  nodeStatus: Object.fromEntries(project.nodes.map((node) => [node.id, node.id === screen.id ? 'changed' : 'unchanged'])),
  edgeStatus: {}, summary: { nodes: { added: 0, removed: 0, changed: 1, unchanged: project.nodes.length - 1 }, edges: { added: 0, removed: 0, changed: 0, unchanged: project.edges.length } }
};
async function assets(directory) {
  const html = await readFile(join(directory, 'index.html'), 'utf8');
  const files = new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+)"/g)].map((match) => match[1]));
  assert.ok(files.size > 0);
  return { directory, html, files };
}
const shipped = await assets(dist);
const labels = ['after-current', 'after-diff'];
const observations = [];
const attempts = [];
const errors = [];
const viewport = { width: 1440, height: 900 };
const origin = 'https://emviz-fixture.invalid';
async function capture(page, label) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, `${label}.png`) });
}
async function open(browser, payload, { app = shipped, api, token } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true, offline: true, serviceWorkers: 'block' });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: app.html });
    }
    if (url.origin === origin && app.files.has(url.pathname)) {
      return route.fulfill({ path: join(app.directory, url.pathname.slice(1)) });
    }
    if (url.origin === origin && url.pathname.startsWith('/api/') && api) return api(route, url);
    attempts.push(url.href);
    return route.abort('blockedbyclient');
  });
  if (payload) await context.addInitScript((data) => { window.__EMVIZ_EXPORT__ = data; }, payload);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(token ? `${origin}/#token=${token}` : origin);
  await page.locator('.react-flow__node:has(.em-node-screen)').first().waitFor();
  return { page, context };
}
async function select(page) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill('Cart');
  await page.locator('.search-results').getByRole('button', { name: /Cart screen/ }).first().click();
  await page.getByRole('complementary', { name: 'Node details' }).waitFor();
}
async function decoded(page, selector) {
  const images = page.locator(selector);
  for (const image of await images.all()) {
    await image.evaluate(async (el) => { await el.decode(); });
  }
  return images.count();
}
async function save(page, scratch, label) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Export/ }).click();
  const file = join(scratch, `${label}.html`);
  await (await pending).saveAs(file);
  const saved = await readFile(file, 'utf8');
  const json = saved.match(/<script>window\.__EMVIZ_EXPORT__ = (.*);<\/script>/)?.[1];
  assert.ok(json, 'actual download contains a Viewer payload');
  return { payload: JSON.parse(json), file, saved };
}
async function reopen(browser, file, label, amount) {
  const context = await browser.newContext({ viewport, offline: true, serviceWorkers: 'block' });
  const attempted = [];
  await context.route(/^https?:/, (route) => {
    attempted.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  try {
    await page.goto(pathToFileURL(file).href);
    await select(page);
    assert.equal(await decoded(page, '.screen-mock img'), amount);
    assert.deepEqual(attempted, []);
    await capture(page, label);
    observations.push({ label, decoded: amount, outgoingRequests: attempted.length });
  } finally { await context.close(); }
}
test('Current embeds each Screen Mock once and Diff exports no mock bytes', async (t) => {
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'mock-viewer-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [index, payload] of [
    { project, exportedAt: '2000-01-01T00:00:00.000Z', timelineId: project.timelines?.[0]?.id, mocks },
    { project, exportedAt: '2000-01-01T00:00:00.000Z', diff, mocks }
  ].entries()) {
    const label = labels[index];
    const { page, context } = await open(browser, payload);
    try {
      await select(page);
      if (index === 0) assert.equal(await page.locator('.em-node-screen').count(), 2, 'both Cart occurrences are present');
      const canvas = await decoded(page, '.react-flow__node .screen-mock img');
      const detail = await decoded(page, '#inspector-details .screen-mock img');
      assert.equal(await page.locator('#inspector-details').getByRole('link').first().getAttribute('href'), 'https://example.com/figma/cart');
      assert.equal(canvas, index ? 0 : 2);
      assert.equal(detail, index ? 0 : 1);
      const geometry = await page.locator('.screen-mock-frame').evaluateAll((frames) => frames.map((frame) => frame.offsetHeight));
      if (index === 0) {
        assert.deepEqual(geometry.sort((a, b) => a - b), [84, 84, 112]);
        const placement = await page.locator('.em-node-screen, .em-node-command').evaluateAll((nodes) => {
          const screens = nodes.filter((node) => node.classList.contains('em-node-screen'));
          const commands = nodes.filter((node) => node.classList.contains('em-node-command'));
          return screens.map((node, position) => ({
            width: node.offsetWidth,
            aboveCommand: node.getBoundingClientRect().bottom < commands[position].getBoundingClientRect().top
          }));
        });
        assert.deepEqual(placement, [{ width: 178, aboveCommand: true }, { width: 178, aboveCommand: true }]);
      }
      await capture(page, label);
      if (index !== 0) {
        await page.getByRole('button', { name: 'Old version', exact: true }).click();
        await page.getByRole('heading', { name: 'Basket', exact: true }).waitFor();
        assert.equal(await page.locator('.screen-mock').count(), 0);
      }
      const downloaded = await save(page, scratch, label);
      if (index === 0) {
        assert.deepEqual(downloaded.payload.mocks, mocks, 'Current exports the prepared image table');
        assert.equal(downloaded.saved.split(base64).length - 1, 1, 'Current embeds the same image bytes once');
      } else {
        assert.ok(!Object.hasOwn(downloaded.payload, 'mocks'));
        assert.ok(!downloaded.saved.includes(base64));
      }
      assert.deepEqual(downloaded.payload.project.nodes, JSON.parse(JSON.stringify(project.nodes)));
      assert.deepEqual(downloaded.payload.project.edges, JSON.parse(JSON.stringify(project.edges)));
      observations.push({ label, canvas, detail, geometry, embedded: index === 0 ? 1 : 0 });
      await reopen(browser, downloaded.file, `${label}-offline`, index ? 0 : 3);
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(attempts, []);
  if (output) await writeFile(join(output, 'viewer-after.json'), JSON.stringify(observations, null, 2) + '\n');
  console.log(JSON.stringify(observations));
});

function gate() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('choosing Session diff hides the same prepared Current image before the diff response, including from Export', { timeout: 45000 }, async (t) => {
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'mock-session-viewer-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const bundle = join(scratch, 'app');
  await buildViewer({
    root, logLevel: 'error', build: { outDir: bundle }
  });
  const browser = await chromium.launch({ args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const reply = gate();
  const token = 'a55d1c25-7d54-4b11-8fd0-48b7ad33e8a9';
  let stopped = false;
  const snapshot = {
    sessionId: 'checkout-session', revision: 'cart-v2', displayedRevision: 'cart-v2', mockRevision: 'cart-images',
    project, validation: { findings: [], errors: 0, warnings: 0 },
    currentNodeIds: Object.fromEntries(project.nodes.map(({ id }) => [id, id])),
    feedback: { status: 'idle', history: [], agent: { connected: true } },
    baseline: { kind: 'startup', label: 'Startup snapshot' }, stale: false
  };
  const { page, context } = await open(browser, undefined, {
    app: await assets(bundle), token,
    async api(route, url) {
      if (url.pathname === '/api/feedback/stop' && route.request().headers()['x-emviz-token'] === token) {
        stopped = true;
        return route.fulfill({ json: { status: 'stopped' } });
      }
      if (url.pathname === '/api/session') {
        if (route.request().headers()['x-emviz-token'] !== token) return route.fulfill({ status: 403 });
        if (url.searchParams.get('view') === 'session') {
          await reply.promise;
          return route.fulfill({ json: { ...snapshot, diff, feedback: { ...snapshot.feedback, status: stopped ? 'stopped' : 'idle' } } });
        }
        return route.fulfill({ json: url.searchParams.get('images') === 'omit' ? { ...snapshot, mockRevision: undefined, mockImages: true } : { ...snapshot, mocks } });
      }
      if (url.pathname === '/api/consultation' || url.pathname === '/api/consultation/example') {
        return route.fulfill({ json: { comparisonUnavailable: false } });
      }
      return route.abort('blockedbyclient');
    }
  });
  try {
    await select(page);
    await page.locator('#inspector-details .screen-mock img').waitFor({ timeout: 8000 });
    assert.equal(await decoded(page, '.react-flow__node .screen-mock img'), 1);
    assert.equal(await decoded(page, '#inspector-details .screen-mock img'), 1);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const requestedDiff = page.waitForRequest((request) => new URL(request.url()).searchParams.get('view') === 'session');
    await page.getByRole('button', { name: 'Session diff', exact: true }).click();
    await requestedDiff;
    await page.getByRole('tab', { name: 'Details', exact: true }).click();
    assert.equal(await page.locator('.diff-panel').count(), 0, 'the old model is still on screen');
    const pendingFrames = await page.locator('.screen-mock').count();
    const pending = await save(page, scratch, 'diff-pending');
    assert.deepEqual({
      frames: pendingFrames, table: Object.hasOwn(pending.payload, 'mocks'), bytes: pending.saved.includes(base64)
    }, { frames: 0, table: false, bytes: false }, 'Diff suppresses rendering and Export before its response');
    await capture(page, 'screen-mock-diff-pending');
    reply.resolve();
    await page.locator('.diff-panel').waitFor();
    await select(page);
    assert.equal(await page.locator('.screen-mock').count(), 0);
    const settled = await save(page, scratch, 'diff-loaded');
    assert.equal(Object.hasOwn(settled.payload, 'mocks'), false);
    assert.equal(settled.saved.includes(base64), false);
    await capture(page, 'screen-mock-diff-loaded');
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Stop session', exact: true }).click();
    await page.getByRole('button', { name: 'Resume session', exact: true }).waitFor({ timeout: 5000 });
    assert.deepEqual(attempts, []);
    assert.deepEqual(errors, []);
    const evidence = { current: { canvas: 1, details: 1 }, pending: { visibleMocks: 0, bundledMocks: 0 }, settled: { visibleMocks: 0, bundledMocks: 0 }, outboundAttempts: attempts.length };
    if (output) await writeFile(join(output, 'mock-view-switch.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify(evidence));
  } finally {
    reply.resolve();
    await context.close();
  }
});

// Intent: a model change stays live while images load (docs/screen-mock-retrieval.md, Remote access).
test('a model change reaches the screen while its images are still downloading', { timeout: 45000 }, async (t) => {
  const browser = await chromium.launch({ args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const download = gate(), askedAgain = gate(), arrive = gate();
  let prepared = 0;
  const token = 'a55d1c25-7d54-4b11-8fd0-48b7ad33e8a9';
  let snapshot = {
    sessionId: 'checkout-session', revision: 'cart-v1', displayedRevision: 'cart-v1', mockRevision: 'cart-images',
    project, validation: { findings: [], errors: 0, warnings: 0 },
    currentNodeIds: Object.fromEntries(project.nodes.map(({ id }) => [id, id])),
    feedback: { status: 'idle', history: [], agent: { connected: true } },
    baseline: { kind: 'startup', label: 'Startup snapshot' }, stale: false
  };
  const { page, context } = await open(browser, undefined, {
    token,
    async api(route, url) {
      if (url.pathname !== '/api/session') return route.fulfill({ json: { comparisonUnavailable: false } });
      if (url.searchParams.get('images') === 'omit') return route.fulfill({ json: { ...snapshot, mockRevision: undefined, mockImages: true } });
      // The first revision's download never answers until the test ends, as on a stalled link.
      if (snapshot.displayedRevision === 'cart-v1') await download.promise;
      // The server runs out of preparation time once, answering with neither a table nor its revision.
      else if (++prepared === 1) return route.fulfill({ json: { ...snapshot, mockRevision: undefined } });
      else { askedAgain.resolve(); await arrive.promise; }
      return route.fulfill({ json: { ...snapshot, mocks } }).catch(() => {});
    }
  });
  try {
    const loading = page.getByRole('status', { name: 'Loading images' });
    await loading.waitFor({ timeout: 8000 });
    assert.equal(await page.locator('.screen-mock').count(), 0);
    const [status, diagram] = [await loading.boundingBox(), await page.locator('.react-flow').boundingBox()];
    assert.ok(status.y + status.height <= diagram.y, 'the loading status covers none of the diagram');
    await capture(page, 'screen-mock-images-loading');
    const renamed = project.nodes.map((node) => node.id === screen.id ? { ...node, label: 'Basket' } : node);
    snapshot = { ...snapshot, revision: 'cart-v2', displayedRevision: 'cart-v2', project: { ...project, nodes: renamed } };
    await page.locator('.react-flow__node').getByText('Basket', { exact: true }).first().waitFor({ timeout: 8000 });
    await askedAgain.promise;
    assert.equal(await loading.count(), 1, 'images that were not prepared in time are still awaited');
    arrive.resolve();
    await page.locator('.react-flow__node .screen-mock img').waitFor({ timeout: 8000 });
    await loading.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(errors, []);
  } finally {
    download.resolve();
    arrive.resolve();
    await context.close();
  }
});
