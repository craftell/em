import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createPrivateMockFeedback } from './screen-mock-feedback.mjs';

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

function memoryFiles(files) {
  const directories = new Set();
  for (const file of files.keys()) {
    for (let parent = dirname(file); !directories.has(parent); parent = dirname(parent)) {
      directories.add(parent);
      if (parent === root) break;
    }
  }
  const exists = path => directories.has(path) || files.has(path);
  const missing = () => Object.assign(new Error('No such model source'), { code: 'ENOENT' });
  const stat = path => {
    if (!exists(path)) throw missing();
    return { size: Buffer.byteLength(files.get(path) ?? ''), isDirectory: () => directories.has(path), isFile: () => files.has(path) };
  };
  return {
    existsSync: exists, statSync: stat, lstatSync: stat,
    realpathSync(path) { if (!exists(path)) throw missing(); return path; },
    readFileSync(path) { if (!files.has(path)) throw missing(); return files.get(path); },
    readdirSync(path) {
      return [...directories, ...files.keys()].filter(entry => dirname(entry) === path).map(entry => ({ name: basename(entry) }));
    },
  };
}

async function setup({ modelDir = 'event-model', mock = "'cart.svg'", verify, close = async () => {} } = {}) {
  const approvedDirectory = join(root, modelDir, 'mocks');
  const files = new Map([
    [join(root, '.event-modeling/config.yaml'), `paths: {event_model_dir: ${modelDir}, events_file: event-model/events.yaml, features_dir: event-model/features}\n`],
    [join(root, 'event-model/events.yaml'), 'events: {CartUpdated: {}}\n'],
    [sourceFile, source('Cart', mock)],
  ]);
  const fs = memoryFiles(files);
  const module = { exports: {} };
  const memoryRequire = name => name === 'node:fs' || name === 'fs' ? fs : name === 'node:child_process'
    ? { execFileSync() { throw new Error('No Git baseline in the model fixture'); } } : require(name);
  new Function('require', 'module', 'exports', (await bundle).outputFiles[0].text)(memoryRequire, module, module.exports);
  const { FeedbackSession, handleFeedback } = module.exports;
  const read = [], requested = [];
  const connection = await createPrivateMockFeedback(FeedbackSession, {
    projectRoot: root, approvedDirectory, executable: '/tools/private-reader', handle: { fd: 17, close },
  }, tools, { platform: 'linux', verifyImage: verify, async transport(_binary, _fd, name) { read.push(name); return fixture; } });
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
