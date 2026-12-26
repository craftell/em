import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createPrivateMockFeedback } from './screen-mock-feedback.mjs';

const tools = {
  ffmpeg: '/usr/bin/ffmpeg', python: '/usr/bin/python3', limitProcess: '/usr/bin/prlimit',
  svgPolicy: fileURLToPath(new URL('./screen-mock-svg.py', import.meta.url)),
};
const fixture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#264578"/></svg>');

async function feedbackCode() {
  const require = createRequire(import.meta.url);
  const { build } = require('esbuild');
  const bundled = await build({ entryPoints: [fileURLToPath(new URL('../src/feedback.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', write: false, target: 'node20' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

async function snapshot(handleFeedback, session, prepareCurrent, view, token) {
  const response = new EventEmitter();
  response.setHeader = () => {};
  let value;
  response.end = text => { value = JSON.parse(text); };
  const request = { method: 'GET', url: `/api/session?view=${view}`, headers: { 'x-emviz-token': token } };
  assert.equal(await handleFeedback(request, response, session, () => {}, prepareCurrent), true);
  return value;
}

// The existing Current gate may use a private provider, but comparisons and Agent context cannot expose its input.
test('real Feedback handler gives only fresh authorized Current the private table', { timeout: 10000 }, async () => {
  const { FeedbackSession, handleFeedback } = await feedbackCode();
  const root = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-private-handler-'));
  const approvedDirectory = join(root, 'event-model/mocks');
  const privateLocator = join(approvedDirectory, 'cart.svg');
  const sourceFile = join(root, 'event-model/features/cart.slice.yaml');
  const source = (name) => `slice: Cart\nscreen: {type: user, name: ${name}, mock: '${privateLocator}'}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n`;
  const read = [];
  let connection;
  try {
    await mkdir(join(root, '.event-modeling'));
    await mkdir(join(root, 'event-model/features'), { recursive: true });
    await writeFile(join(root, '.event-modeling/config.yaml'), 'paths: {event_model_dir: event-model, features_dir: event-model/features}\n');
    await writeFile(join(root, 'event-model/events.yaml'), 'events: {CartUpdated: {}}\n');
    await writeFile(sourceFile, source('Cart'));
    connection = await createPrivateMockFeedback(FeedbackSession, {
      projectRoot: root, approvedDirectory, executable: '/tools/private-reader', handle: { fd: 17, close: async () => {} },
    }, tools, { platform: 'linux', async transport(_binary, _fd, name) { read.push(name); return fixture; } });
    const { session, prepareCurrent } = connection;
    const requested = [];
    const recordPrepare = (...args) => { requested.push(args[1]); return prepareCurrent(...args); };
    const get = (view, token = session.token) => snapshot(handleFeedback, session, recordPrepare, view, token);
    const current = await get('current');
    const screen = current.project.nodes.find(node => node.type === 'screen');
    assert.ok(screen, 'the fixture Screen is discovered');
    assert.ok(current.mocks, 'fresh authorized Current has a prepared table');
    const entry = current.mocks.entries[current.mocks.bindings[screen.id]];
    assert.deepEqual(entry, { status: 'ready', mime: 'image/svg+xml', base64: fixture.toString('base64') });
    assert.equal(JSON.stringify(current).includes(privateLocator), false);
    assert.deepEqual(read, ['cart.svg']);
    session.submit({ clientRequestId: 'cart-review', nodeId: screen.id, revision: current.revision, message: 'Review Cart.' });
    const agent = await session.poll('cart-review-agent');
    assert.equal(agent.status, 'request');
    assert.equal(agent.request.yaml.includes(privateLocator), false);
    assert.equal(agent.request.context.includes(privateLocator), false);
    await writeFile(sourceFile, source('Cart review'));
    for (const [view, token] of [['session', session.token], ['turn', session.token], ['current', 'wrong-token']]) {
      const comparison = await get(view, token);
      assert.equal(comparison.mocks, undefined);
      assert.equal(JSON.stringify(comparison).includes(privateLocator), false);
    }
    await writeFile(sourceFile, `screen: {mock: '${privateLocator}'\n`);
    const stale = await get('current');
    assert.equal(stale.stale, true);
    assert.equal(stale.mocks, undefined);
    assert.equal(JSON.stringify(stale).includes(privateLocator), false);
    assert.deepEqual(requested, [current.displayedRevision]);
    assert.deepEqual(read, ['cart.svg']);
  } finally {
    try { await connection?.close(); }
    finally { await rm(root, { recursive: true }); }
  }
});
