import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
async function open(browser, payload, { app = shipped, api, preparedMocks } = {}) {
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
  if (preparedMocks) await context.addInitScript((data) => { window.__EMVIZ_FIXTURE_SCREEN_MOCKS__ = data; }, preparedMocks);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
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

test('approved simulated CLI HTTPS contract supplies validated images only to Current', async (t) => {
  const cliRequire = createRequire(new URL('../../cli/package.json', import.meta.url));
  const { build } = cliRequire('esbuild');
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../../cli/src/screenMockHttps.ts', import.meta.url))],
    format: 'esm', platform: 'node', bundle: true, write: false
  });
  const { prepareCliViewerMocks } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'mock-https-viewer-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const browser = await chromium.launch({ args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const decoder = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const decoderPage = await decoder.newPage();
  const hosts = ['cart-assets.invalid', 'catalog-images.invalid'];
  const fixtureImages = await decoderPage.evaluate(() => ['Coffee beans × 1', 'Coffee beans × 2'].map((label) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 168;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#edf4ff';
    ctx.fillRect(0, 0, 320, 168);
    ctx.fillStyle = '#122d56';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('Shopping cart', 24, 46);
    ctx.font = '18px sans-serif';
    ctx.fillText(label, 24, 82);
    ctx.fillStyle = '#265bd7';
    ctx.fillRect(24, 106, 272, 38);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Checkout', 122, 131);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  const fixtures = new Map(hosts.map((host, index) => [host, Buffer.from(fixtureImages[index], 'base64')]));
  const lifecycle = [];
  const dependencies = {
    transport: {
      async selectPublicEndpoint(hostname) {
        lifecycle.push({ step: 'select', hostname });
        assert.ok(fixtures.has(hostname));
        return `simulated-peer-for-${hostname}`;
      },
      async request(connection) {
        lifecycle.push({ step: 'request', ...connection });
        const body = fixtures.get(new URL(connection.url).hostname);
        assert.ok(body);
        return { status: 200, body: (async function* () { yield body.subarray(0, 128); yield body.subarray(128); })() };
      }
    },
    async verifyImage(bytes) {
      const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      if (!signature.every((value, index) => bytes[index] === value)) return;
      const dimensions = await decoderPage.evaluate(async (base64) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + base64;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, Buffer.from(bytes).toString('base64'));
      assert.deepEqual(dimensions, [320, 168]);
      lifecycle.push({ step: 'verified', mime: 'image/png', dimensions });
      return 'image/png';
    }
  };
  const run = new AbortController();
  const phases = [];
  try {
    for (const [index, host] of hosts.entries()) {
      const source = `https://${host}/cart.png`;
      const table = await prepareCliViewerMocks({ kind: 'current', managed: true, screens: [{ screenId: screen.id, reference: source }, { screenId: 'checkout-review', reference: source }] }, dependencies, run.signal);
      assert.deepEqual(lifecycle.slice(index * 3), [
        { step: 'select', hostname: host },
        { step: 'request', url: source, publicEndpoint: `simulated-peer-for-${host}`, tlsServerName: host, rejectUnauthorized: true, method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' },
        { step: 'verified', mime: 'image/png', dimensions: [320, 168] }
      ]);
      assert.deepEqual(table, { bindings: { [screen.id]: 'Image 1', 'checkout-review': 'Image 1' }, entries: { 'Image 1': { status: 'ready', mime: 'image/png', base64: fixtureImages[index] } } });
      const { page, context } = await open(browser, { project, exportedAt: '2000-01-01T00:00:00.000Z', timelineId: project.timelines?.[0]?.id, mocks: table });
      const beforeSave = lifecycle.length;
      try {
        await select(page);
        assert.equal(await decoded(page, '.react-flow__node .screen-mock img'), 2);
        assert.equal(await decoded(page, '#inspector-details .screen-mock img'), 1);
        const label = `mock-https-current-${index + 1}`;
        const downloaded = await save(page, scratch, label);
        assert.deepEqual(downloaded.payload.mocks, table);
        assert.equal(downloaded.saved.split(fixtureImages[index]).length - 1, 1);
        assert.equal(downloaded.saved.includes(source), false);
        await reopen(browser, downloaded.file, `${label}-offline`, 3);
        assert.equal(lifecycle.length, beforeSave, 'exporting and reopening did not invoke the transport');
        phases.push({ host, canvas: 2, details: 1, saved: 1, newAcquisitionSteps: lifecycle.length - beforeSave });
      } finally { await context.close(); }
    }
    const beforeDiff = lifecycle.length;
    const table = await prepareCliViewerMocks({
      kind: 'diff', managed: true, screens: [{ screenId: screen.id, reference: `https://${hosts[0]}/cart.png` }]
    }, dependencies, run.signal);
    assert.equal(table, undefined);
    assert.equal(lifecycle.length, beforeDiff, 'Diff did not invoke the transport');
    phases.push({ view: 'diff', newAcquisitionSteps: lifecycle.length - beforeDiff });
    assert.deepEqual(attempts, []);
    assert.deepEqual(errors, []);
    const evidence = { lifecycle, phases, outboundAttempts: attempts.length, offline: observations.filter(({ label }) => label.startsWith('mock-https-')) };
    if (output) await writeFile(join(output, 'mock-cli-https.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify(evidence));
  } finally { await decoder.close(); }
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
  const currentTable = 'project === savedView?.project ? savedView?.mocks : undefined';
  let injected = false;
  // A test-only prepared table exercises the unmodified session controls and guards without adding a production reader.
  await buildViewer({
    root, logLevel: 'error', build: { outDir: bundle }, plugins: [{
      name: 'fixture-prepared-screen-mock', enforce: 'pre',
      transform(code, id) {
        if (id !== join(root, 'src/main.tsx')) return;
        assert.equal(code.split(currentTable).length, 2, 'inject only the prepared table, not the view guard');
        injected = true;
        return code.replace(currentTable, `(${currentTable}) ?? window.__EMVIZ_FIXTURE_SCREEN_MOCKS__`);
      }
    }]
  });
  assert.ok(injected);
  const browser = await chromium.launch({ args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const reply = gate();
  const snapshot = {
    sessionId: 'checkout-session', token: 'checkout-test-token', revision: 'cart-v2', displayedRevision: 'cart-v2',
    project, validation: { findings: [], errors: 0, warnings: 0 },
    currentNodeIds: Object.fromEntries(project.nodes.map(({ id }) => [id, id])),
    feedback: { status: 'idle', history: [], agent: { connected: true } },
    baseline: { kind: 'startup', label: 'Startup snapshot' }, stale: false
  };
  const { page, context } = await open(browser, undefined, {
    app: await assets(bundle), preparedMocks: mocks,
    async api(route, url) {
      if (url.pathname === '/api/session') {
        if (url.searchParams.get('view') === 'session') {
          await reply.promise;
          return route.fulfill({ json: { ...snapshot, diff } });
        }
        return route.fulfill({ json: snapshot });
      }
      if (url.pathname === '/api/consultation' || url.pathname === '/api/consultation/example') {
        return route.fulfill({ json: { comparisonUnavailable: false } });
      }
      return route.abort('blockedbyclient');
    }
  });
  try {
    await select(page);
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
