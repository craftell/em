import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createScreenMockFeedback } from './screen-mock-feedback.mjs';
import { memoryFiles } from './screen-mock-memory-files.mjs';

const tools = {
  ffmpeg: '/usr/bin/ffmpeg', python: '/usr/bin/python3', limitProcess: '/usr/bin/prlimit',
  svgPolicy: fileURLToPath(new URL('./screen-mock-svg.py', import.meta.url)),
};
const fixture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#264578"/></svg>');
const root = '/work/Checkout';
const sourceFile = join(root, 'event-model/features/cart.slice.yaml');
const source = (name, mockYaml) => `slice: Cart\nscreen: {type: user, name: ${name}, mock: ${mockYaml}}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n`;
const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const bundle = build({ entryPoints: [fileURLToPath(new URL('../src/feedback.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false, target: 'node20' });

async function setup({ modelDir = 'event-model', mock = "'cart.svg'", verify, close = async () => {}, remote, image = () => fixture } = {}) {
  const approvedDirectory = join(root, modelDir, 'mocks');
  const files = new Map([
    [join(root, '.event-modeling/config.yaml'), `paths: {event_model_dir: ${modelDir}, events_file: event-model/events.yaml, features_dir: event-model/features}\n`],
    [join(root, 'event-model/events.yaml'), 'events: {CartUpdated: {}}\n'],
    [sourceFile, source('Cart', mock)],
  ]);
  const fs = memoryFiles(root, files);
  const module = { exports: {} };
  const memoryRequire = name => name === 'node:fs' || name === 'fs' ? fs : name === 'node:child_process'
    ? { execFileSync() { throw new Error('No Git baseline in the model fixture'); } } : require(name);
  new Function('require', 'module', 'exports', (await bundle).outputFiles[0].text)(memoryRequire, module, module.exports);
  const { FeedbackSession, handleFeedback } = module.exports;
  const read = [], requested = [];
  const connection = await createScreenMockFeedback(FeedbackSession, {
    projectRoot: root, approvedDirectory, executable: '/tools/private-reader', handle: { fd: 17, close },
  }, tools, { platform: 'linux', verifyImage: verify, async transport(_binary, _fd, name) { read.push(name); return image(); }, remote });
  const { session, prepareCurrent } = connection;
  const get = async (view = 'current', token = session.token) => {
    const response = new EventEmitter();
    response.setHeader = () => {};
    let value;
    response.end = text => { value = JSON.parse(text); };
    const request = { method: 'GET', url: `/api/session?view=${view}`, headers: { 'x-emviz-token': token } };
    const recordPrepare = (...args) => { requested.push(args[1]); return prepareCurrent(...args); };
    assert.equal(await handleFeedback(request, response, session, () => {}, recordPrepare), true);
    return value;
  };
  return { ...connection, get, read, requested, edit: text => files.set(sourceFile, text) };
}

function screen(snapshot) {
  const node = snapshot.project.nodes.find(node => node.type === 'screen');
  assert.ok(node, 'the fixture Screen is discovered');
  return node;
}

// The existing Current gate may use a private provider, but comparisons and Agent context cannot expose its input.
test('real Feedback handler gives only fresh authorized Current the private table', { timeout: 10000 }, async () => {
  const privateLocator = join(root, 'event-model/mocks/cart.svg');
  const connection = await setup({ mock: `'${privateLocator}'` });
  const { session, get, read, requested, edit } = connection;
  try {
    const current = await get();
    assert.ok(current.mocks, 'fresh authorized Current has a prepared table');
    const entry = current.mocks.entries[current.mocks.bindings[screen(current).id]];
    assert.deepEqual(entry, { status: 'ready', mime: 'image/svg+xml', base64: fixture.toString('base64') });
    assert.equal(JSON.stringify(current).includes(privateLocator), false);
    assert.deepEqual(read, ['cart.svg']);
    session.submit({ clientRequestId: 'cart-review', nodeId: screen(current).id, revision: current.revision, message: 'Review Cart.' });
    const agent = await session.poll('cart-review-agent');
    assert.equal(agent.status, 'request');
    assert.equal(agent.request.yaml.includes(privateLocator), false);
    assert.equal(agent.request.context.includes(privateLocator), false);
    edit(source('Cart review', `'${privateLocator}'`));
    for (const [view, token] of [['session', session.token], ['turn', session.token], ['current', 'wrong-token']]) {
      const comparison = await get(view, token);
      assert.equal(comparison.mocks, undefined);
      assert.equal(JSON.stringify(comparison).includes(privateLocator), false);
    }
    edit(`screen: {mock: '${privateLocator}'\n`);
    const stale = await get();
    assert.equal(stale.stale, true);
    assert.equal(stale.mocks, undefined);
    assert.equal(JSON.stringify(stale).includes(privateLocator), false);
    assert.deepEqual(requested, [current.displayedRevision]);
    assert.deepEqual(read, ['cart.svg']);
  } finally {
    await connection.close();
  }
});

// Intent: docs/screen-mock-retrieval.md, Runtime and packages. A model with many images, or a slow computer, still gets them.
test('images still arrive when checking them takes a minute', { timeout: 10000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started, finish;
  const verification = new Promise(resolve => { started = resolve; });
  const release = new Promise(resolve => { finish = resolve; });
  const connection = await setup({ mock: 'cart.svg', async verify(_key, bytes) {
    started();
    await release;
    return { mime: 'image/svg+xml', bytes };
  } });
  try {
    const images = connection.get();
    await verification;
    t.mock.timers.tick(60_000);
    finish();
    const current = await images;
    assert.equal(current.mocks?.entries[current.mocks.bindings[screen(current).id]].status, 'ready');
  } finally {
    finish();
    await connection.close();
  }
});

// Intent: docs/screen-mock-retrieval.md, Remote access. The model does not wait for its images.
test('a poll that omits images reaches the edited model while the image provider is still held', { timeout: 10000 }, async () => {
  let started, finish;
  const verification = new Promise(resolve => { started = resolve; });
  const release = new Promise(resolve => { finish = resolve; });
  const connection = await setup({ mock: 'cart.svg', async verify(_key, bytes) {
    started();
    await release;
    return { mime: 'image/svg+xml', bytes };
  } });
  const images = connection.get();
  try {
    await verification;
    connection.edit(source('New Cart', 'cart.svg'));
    const polled = await connection.get('current&images=omit');
    assert.equal(screen(polled).label, 'New Cart');
    assert.equal(polled.mockImages, true);
    assert.equal(polled.mocks, undefined);
    assert.equal(connection.requested.length, 1, 'the poll asked the provider for nothing');
  } finally {
    finish();
    await images;
    await connection.close();
  }
});

// Intent: the same section. An image that changes on disk still reaches a viewer that already holds the table.
test('a request naming the images it holds gets their bytes again only after they change', { timeout: 10000 }, async () => {
  let bytes = fixture;
  const connection = await setup({ mock: 'cart.svg', image: () => bytes });
  try {
    const first = await connection.get();
    const held = `current&have=${first.mockRevision}`;
    const same = await connection.get(held);
    assert.equal(same.mockRevision, first.mockRevision);
    assert.equal(same.mocks, undefined);
    bytes = Buffer.from(fixture.toString().replace('#264578', '#578264'));
    const changed = await connection.get(held);
    assert.notEqual(changed.mockRevision, first.mockRevision);
    assert.equal(changed.mocks.entries[changed.mocks.bindings[screen(changed).id]].base64, bytes.toString('base64'));
  } finally {
    await connection.close();
  }
});

// Intent: the same section. A model without a Screen Mock starts no image download.
test('a poll of a model that declares no Mock offers no images', { timeout: 10000 }, async () => {
  const connection = await setup({ mock: 'cart.svg' });
  try {
    connection.edit('slice: Cart\nscreen: {type: user, name: Cart}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n');
    const polled = await connection.get('current&images=omit');
    assert.equal(screen(polled).label, 'Cart');
    assert.equal(polled.mockImages, undefined);
  } finally {
    await connection.close();
  }
});

// An invalid Mock is an L12 issue, not a reason for the Screen to disappear or stop updating.
test('invalid structured declarations preserve the fresh model at startup and after an edit', async () => {
  const connection = await setup({ mock: '[cart.jpg]' });
  try {
    const first = await connection.get();
    const locator = join(root, 'event-model/mocks/private-cart.svg');
    connection.edit(source('New Cart', `{file: '${locator}'}`));
    const next = await connection.get();
    assert.notEqual(next.revision, first.revision);
    for (const [snapshot, label] of [[first, 'Cart'], [next, 'New Cart']]) {
      assert.equal(snapshot.stale, false);
      assert.equal(screen(snapshot).label, label);
      assert.deepEqual(snapshot.validation.findings.filter(finding => finding.check === 'L12').map(finding => finding.path),
        ['event-model/features/cart.slice.yaml']);
      assert.equal(snapshot.mocks, undefined);
      assert.equal(JSON.stringify(snapshot).includes(locator), false);
    }
    assert.deepEqual(connection.read, []);
  } finally {
    await connection.close();
  }
});

// The configured model root is a relative base, not an expansion of the operator's grant.
test('project-root models can name images in the same approved folder', async () => {
  const connection = await setup({ modelDir: '.' });
  try {
    for (const mock of ['cart.svg', join(root, 'mocks/cart.svg')]) {
      connection.edit(source('Cart', `'${mock}'`));
      const current = await connection.get();
      assert.equal(current.project.config.paths.eventModelDir, '');
      assert.equal(current.mocks?.entries[current.mocks.bindings[screen(current).id]]?.status, 'ready');
    }
    connection.edit(source('Cart', `'${join(root, 'catalog/cart.svg')}'`));
    const denied = await connection.get();
    assert.deepEqual(denied.mocks?.entries[denied.mocks.bindings[screen(denied).id]], { status: 'unavailable', reason: 'unreadable' });
    assert.deepEqual(connection.read, ['cart.svg', 'cart.svg']);
  } finally {
    await connection.close();
  }
});

// Closing the session cancels verification even when the individual Current response is still open.
test('session close cancels pending verification and cannot publish its late image', { timeout: 1000 }, async () => {
  let started, finish;
  const verification = new Promise(resolve => { started = resolve; });
  const release = new Promise(resolve => { finish = resolve; });
  const order = [];
  const connection = await setup({ close: async () => { order.push('descriptor closed'); }, async verify(_key, bytes, signal) {
    started(signal);
    await release;
    order.push('verification finished');
    return { mime: 'image/svg+xml', bytes };
  } });
  const pending = connection.get();
  try {
    const signal = await Promise.race([verification, pending.then(() => null)]);
    assert.ok(signal, 'the Current request reached the provided image verifier');
    assert.deepEqual(connection.read, ['cart.svg']);
    const closing = connection.close().then(() => { order.push('session closed'); });
    await setImmediate();
    assert.equal(signal.aborted, true);
    assert.deepEqual(order, ['descriptor closed']);
    finish();
    await closing;
    const current = await pending;
    assert.equal(current.mocks, undefined);
    assert.equal(screen(current).label, 'Cart');
    assert.equal((await connection.get()).mocks, undefined);
    assert.deepEqual(connection.read, ['cart.svg']);
    assert.deepEqual(order, ['descriptor closed', 'verification finished', 'session closed']);
  } finally {
    finish();
    await connection.close();
    await pending;
  }
});

// Intent: a URL Mock reaches only the authorized Current view; comparisons never ask for a download.
test('only authorized Current downloads a URL Mock, and the URL stays out of the response', async () => {
  const url = 'https://images.example/cart.png?signature=private';
  const downloads = [];
  const remote = { read(target) { downloads.push(target); return fixture; }, retain() {}, close() {} };
  const connection = await setup({ mock: `'${url}'`, remote });
  const { session, get, edit } = connection;
  try {
    edit(source('Cart review', `'${url}'`));
    for (const [view, token] of [['session', session.token], ['turn', session.token], ['current', 'wrong-token']]) {
      const comparison = await get(view, token);
      assert.equal(comparison.mocks, undefined);
      assert.equal(JSON.stringify(comparison).includes('images.example'), false);
    }
    assert.deepEqual(downloads, []);
    const current = await get();
    assert.deepEqual(current.mocks.entries[current.mocks.bindings[screen(current).id]],
      { status: 'unverified', base64: fixture.toString('base64') });
    assert.deepEqual(downloads, [url]);
    assert.equal(JSON.stringify(current).includes('images.example'), false);
    assert.deepEqual(current.validation.findings.filter(finding => finding.check === 'L12'), []);
    assert.deepEqual(connection.read, []);
  } finally {
    await connection.close();
  }
});

test('a URL Mock without the URL flag shows why and reads nothing', async () => {
  const connection = await setup({ mock: "'https://images.example/cart.png'" });
  try {
    const current = await connection.get();
    assert.deepEqual(current.mocks.entries[current.mocks.bindings[screen(current).id]],
      { status: 'unavailable', reason: 'https-not-enabled' });
    assert.deepEqual(connection.read, []);
  } finally {
    await connection.close();
  }
});
