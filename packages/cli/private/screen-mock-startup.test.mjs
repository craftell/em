import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from 'esbuild';
import { memoryFiles } from './screen-mock-memory-files.mjs';

const require = createRequire(import.meta.url);
const project = '/work/Checkout';
const approved = '/work/Design/Checkout mocks';
const image = `${approved}/cart.svg`;
const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64"/></svg>');
const file = name => fileURLToPath(new URL(name, import.meta.url));
const bundle = async privateBuild => (await build({
  entryPoints: [file('../src/index.ts')], inject: privateBuild ? [file('./screen-mock-startup.mjs')] : [],
  bundle: true, platform: 'node', format: 'cjs', write: false, target: 'node20',
  define: { 'import.meta.url': JSON.stringify('file:///private-cli/index.mjs'), __EMVIZ_SCREEN_MOCK_FIXTURE__: 'undefined',
    ...(privateBuild ? {} : { __EMVIZ_PRIVATE_MOCK_STARTUP__: 'undefined' }) },
})).outputFiles[0].text.replace(/^#![^\n]*\n/u, '');
const privateBundle = bundle(true);

async function canvasCode() {
  const code = await build({ entryPoints: [file('../../app/src/canvasState.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

async function boot({ privateBuild = true, selected = project, argv = ['serve', selected], grant = approved, descriptor = approved,
  cloneInode = 52n, projectInode = 103n, modelPresent = true, failListen = false, brokenModel = false } = {}) {
  const steps = [];
  let released;
  const closed = new Promise(resolve => { released = resolve; });
  const configFile = path => `${path}/.event-modeling/config.yaml`;
  const cartFile = path => `${path}/event-model/features/cart.slice.yaml`;
  const cart = name => `slice: Cart\nscreen: {type: user, name: ${name}, mock: '${image}'}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n`;
  const identity = { dev: 10n, ino: projectInode, birthtimeNs: 1710000000000000000n };
  const model = path => [
    [configFile(path), 'paths: {event_model_dir: event-model, features_dir: event-model/features}\n'],
    [`${path}/event-model/events.yaml`, 'events: {CartUpdated: {}}\n'],
    [cartFile(path), brokenModel ? `screen: {mock: '${image}'\n` : cart('Cart')],
  ];
  const input = new Map([...model(project), [`${selected}/README.md`, 'Checkout review notes']]);
  if (modelPresent) for (const [path, content] of model(selected)) input.set(path, content);
  if (!privateBuild) input.set(`${project}/.event-modeling/graph.json`, '{"model":{"id":"checkout"},"nodes":{}}');
  const files = memoryFiles(project, input);
  const fs = {
    ...files, constants: require('node:fs').constants,
    existsSync(path) { return path === `${selected}/.event-modeling` ? input.has(configFile(selected)) : files.existsSync(path); },
    lstatSync(path) {
      const entry = files.lstatSync(path);
      return path === selected ? { ...entry, ...identity } : entry;
    },
    readFileSync(path, ...args) { steps.push(['model', path]); return files.readFileSync(path, ...args); },
    statfsSync(path) { assert.equal(path, '/proc/self/fd'); return { type: 0x9fa0 }; },
    readlinkSync(path) { assert.equal(path, '/proc/self/fd/3'); return descriptor; },
    fstatSync(fd) { assert.ok(fd === 3 || fd === 17); return { dev: 10n, ino: fd === 3 ? 52n : cloneInode, isDirectory: () => true }; },
    openSync(path) { steps.push(['pin', path]); assert.equal(path, '/proc/self/fd/3'); return 17; },
    closeSync(fd) { steps.push(['close', fd]); if (fd === 17) released(); },
  };
  let respond;
  const address = { port: 5173 };
  const http = { createServer(handler) {
    respond = handler;
    const server = new EventEmitter();
    Object.assign(server, {
      listen(port, host, ready) {
        steps.push(['listen', port, host]);
        if (failListen) server.emit('error', Object.assign(new Error(image), { code: 'EACCES' }));
        else ready();
      },
      address: () => address,
      close() { steps.push(['stop listening']); }, closeIdleConnections() {}, closeAllConnections() {},
    });
    return server;
  } };
  const childProcess = {
    execFileSync() { throw new Error('No Git baseline in the model fixture'); },
    spawn(program, args, options) {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      if (program === '/private-cli/screen-mock-local') {
        steps.push(['read', options.stdio[3], ...args]);
        queueMicrotask(() => { child.stdout.end(bytes); child.emit('close', 0, null); });
      } else {
        assert.equal(program, '/usr/bin/prlimit');
        steps.push(['verify']);
        child.stdin.resume();
        child.stdin.once('end', () => { child.emit('close', 0, null); });
      }
      return child;
    },
  };
  const imports = { 'node:http': http, 'node:fs': fs, fs, 'node:child_process': childProcess };
  const memoryRequire = name => Object.hasOwn(imports, name) ? imports[name] : require(name);
  const signals = new EventEmitter();
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const proc = Object.create(process, {
    argv: { value: ['/tools/node', '/private-cli/index.mjs', ...argv] },
    env: { value: grant ? { EMVIZ_PRIVATE_MOCK_FOLDER: grant } : {} },
    send: { value: receipt => started({ receipt }) }, once: { value: (...args) => signals.once(...args) },
    exitCode: { writable: true, value: 0 },
  });
  const log = [];
  const console = {
    log: line => { log.push(line); if (!privateBuild) started({}); },
    warn: line => { log.push(line); },
    error: error => started({ error }),
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'console', await (privateBuild ? privateBundle : bundle(false)))(
    memoryRequire, module, module.exports, proc, console);
  const { receipt, error } = await ready;
  const request = (url, { token = receipt?.token, host = '127.0.0.1:5173', method = 'GET' } = {}) => new Promise(resolve => {
    const req = Object.assign(Readable.from([Buffer.from('{}')]), {
      method, url, headers: { host, ...(token == null ? {} : { 'x-emviz-token': token }), 'content-type': 'application/json' },
    });
    const res = new EventEmitter();
    const headers = new Headers();
    res.statusCode = 200;
    res.setHeader = (name, value) => { headers.set(name, value); };
    res.end = text => { resolve({ status: res.statusCode, text, headers }); };
    respond(req, res);
  });
  return {
    receipt, error, request, log, env: proc.env, steps, closed,
    removeConfig: () => input.delete(configFile(selected)),
    updateCart(name, directoryChanges) {
      input.set(cartFile(selected), cart(name));
      Object.assign(identity, directoryChanges);
    },
  };
}

async function closeCli({ request, closed }) {
  assert.equal(JSON.parse((await request('/api/feedback/close', { method: 'POST' })).text).status, 'closed');
  await closed;
}

// The approved folder is transferred before parsing YAML, and only the authorized Current route can use it.
test('private CLI serve starts the projected Current with the launcher grant', { timeout: 5000 }, async () => {
  const cli = await boot();
  const { receipt, error, request, steps, log, env } = cli;
  assert.equal(error, undefined);
  assert.equal(new URL(receipt.viewerUrl).origin, 'http://127.0.0.1:5173');
  assert.equal(new URLSearchParams(new URL(receipt.viewerUrl).hash.slice(1)).get('token'), receipt.token);
  assert.deepEqual(env, {});
  assert.deepEqual(steps.slice(0, 3), [['pin', '/proc/self/fd/3'], ['close', 3], ['model', `${project}/.event-modeling/config.yaml`]]);
  assert.ok(!JSON.stringify(log).includes(approved));
  try {
    for (const route of ['/api/model', '/api/validation', '/api/session?view=session', '/api/session?view=turn']) {
      const { status, text } = await request(route);
      assert.equal(status, 200);
      assert.equal(text.includes(image), false);
      assert.equal(text.includes(project), false);
      assert.equal(JSON.parse(text).mocks, undefined);
    }
    assert.equal((await request('/api/session?view=current', { host: 'invalid.example' })).status, 403);
    assert.deepEqual(steps.filter(([step]) => step === 'read'), []);

    const current = JSON.parse((await request('/api/session?view=current')).text);
    const screen = current.project.nodes.find(node => node.type === 'screen');
    assert.equal(screen.label, 'Cart');
    assert.deepEqual(current.mocks.entries[current.mocks.bindings[screen.id]], {
      status: 'ready', mime: 'image/svg+xml', base64: bytes.toString('base64'),
    });
    assert.deepEqual(steps.filter(([step]) => step === 'read' || step === 'verify'), [['read', 17, 'cart.svg'], ['verify']]);
    assert.equal(JSON.stringify(current).includes(image), false);
    assert.equal((await request('/api/consultation')).status, 404);
  } finally {
    await closeCli(cli);
  }
  assert.deepEqual(steps.filter(([step]) => step === 'close'), [['close', 3], ['close', 17]]);
});

test('private API requires the launch Token before loading a model or Mock', { timeout: 5000 }, async () => {
  const cli = await boot();
  try {
    const viewerToken = new URLSearchParams(new URL(cli.receipt.viewerUrl).hash.slice(1)).get('token');
    assert.ok(viewerToken, 'The private startup URL must include a Token');
    const observedFrom = cli.steps.length;
    for (const [route, method] of [
      ['/api/session?view=current', 'GET'], ['/api/session?view=session', 'GET'],
      ['/api/session?view=turn', 'GET'], ['/api/model', 'GET'], ['/api/validation', 'GET'],
      ['/api/feedback/close', 'POST'],
    ]) {
      for (const token of [null, 'wrong']) {
        const { status, text, headers } = await cli.request(route, { token, method });
        assert.equal(status, 403, route);
        assert.equal(text.includes(viewerToken), false, 'An unauthorized response cannot contain the Token');
        assert.equal([...headers.values()].some(value => value.includes(viewerToken)), false);
        assert.deepEqual(Object.keys(JSON.parse(text)), ['error']);
      }
    }
    assert.deepEqual(cli.steps.slice(observedFrom), []);
    const { status, text } = await cli.request('/api/session?view=current', { token: viewerToken });
    assert.equal(status, 200);
    const current = JSON.parse(text);
    assert.equal(current.stale, false);
    assert.equal(current.project.nodes.find(node => node.type === 'screen')?.label, 'Cart');
    assert.equal(Object.values(current.mocks.entries)[0].status, 'ready');
  } finally { await closeCli(cli); }
});

// A missing or mismatched capability cannot become a normal or remote server with unprojected YAML.
test('private startup rejects an ungranted launch before reading a model or listening', { timeout: 5000 }, async () => {
  for (const options of [{ grant: null }, { descriptor: '/work/Design/Different mocks' }, { cloneInode: 53n },
    { argv: ['serve', project, '--host', '192.0.2.1'] }, { argv: ['diff', 'HEAD'] }]) {
    const { receipt, error, steps } = await boot(options);
    assert.equal(receipt, undefined);
    assert.match(error, /Linux launcher|could not start/);
    assert.deepEqual(steps.filter(([kind]) => kind === 'model' || kind === 'listen' || kind === 'read'), []);
    const expected = options.cloneInode ? [['close', 3], ['close', 17]] : options.descriptor ? [['close', 3]] : [];
    assert.deepEqual(steps.filter(([kind]) => kind === 'close'), expected);
  }
});

test('the private CLI releases the grant when projection or listening fails', { timeout: 5000 }, async () => {
  for (const options of [{ brokenModel: true }, { failListen: true }]) {
    const { receipt, error, steps } = await boot(options);
    assert.equal(receipt, undefined);
    assert.equal(error, 'The private Screen Mock server could not start.');
    assert.deepEqual(steps.filter(([step]) => step === 'close'), [['close', 3], ['close', 17]]);
    assert.deepEqual(steps.filter(([step]) => step === 'read'), []);
  }
});

// The launcher selects the project, not the nearest ancestor with a configuration.
test('private startup and refresh do not switch to a parent project', { timeout: 5000 }, async () => {
  const selected = `${project}/Return review`;
  const missing = await boot({ selected, modelPresent: false });
  if (missing.receipt) await closeCli(missing);
  assert.equal(missing.receipt, undefined);
  assert.equal(missing.error, 'The private Screen Mock server could not start.');
  assert.equal(missing.steps.some(([, path]) => path === `${project}/.event-modeling/config.yaml`), false);

  const cli = await boot({ selected });
  try {
    const model = () => cli.request('/api/model');
    assert.equal((await model()).status, 200);
    cli.removeConfig();
    assert.equal((await model()).status, 422);
    assert.equal(cli.steps.some(([, path]) => path === `${project}/.event-modeling/config.yaml`), false);
    assert.deepEqual(cli.steps.filter(([kind]) => kind === 'read'), []);
  } finally { await closeCli(cli); }
});

// The Session baseline and Mock grant belong to the project directory selected at launch.
test('private refresh reads normal edits but not a replacement project at the same path', { timeout: 5000 }, async () => {
  const fields = [['dev', 11n], ['ino', 104n], ['birthtimeNs', 1711000000000000000n]];
  for (let mask = 0; mask < 2 ** fields.length; mask++) {
    const changes = Object.fromEntries(fields.filter((_, bit) => mask & (1 << bit)));
    const cli = await boot();
    try {
      const snapshot = async view => JSON.parse((await cli.request(`/api/session?view=${view}`)).text);
      const screenName = model => model.nodes.find(node => node.type === 'screen')?.label;
      const original = await snapshot('current');
      assert.equal(screenName(original.project), 'Cart');
      const observedFrom = cli.steps.length;
      cli.updateCart('Review cart', changes);
      const current = await snapshot('current');
      if (mask === 0) {
        assert.equal(current.stale, false);
        assert.notEqual(current.revision, original.revision);
        assert.equal(screenName(current.project), 'Review cart');
        assert.deepEqual(cli.steps.slice(observedFrom).filter(([kind]) => kind === 'read'), [['read', 17, 'cart.svg']]);
      } else {
        for (const response of [current, await snapshot('session'), await snapshot('turn')]) {
          assert.equal(response.stale, true, Object.keys(changes).join(', '));
          assert.equal(response.revision, original.revision);
          assert.deepEqual(response.baseline, original.baseline);
          assert.equal(screenName(response.project), 'Cart');
          assert.equal(response.mocks, undefined);
        }
        const model = await cli.request('/api/model');
        assert.equal(model.status, 422);
        assert.equal(screenName(JSON.parse(model.text)), 'Cart');
        assert.equal((await cli.request('/api/validation')).status, 422);
        assert.deepEqual(cli.steps.slice(observedFrom), []);
      }
    } finally { await closeCli(cli); }
  }
});

// Collapsed stories and lane display are owned by the project, even for identical models.
test('private Project identity preserves Canvas settings across restarts without sharing them', { timeout: 5000 }, async () => {
  const { canvasStorageKey, readCollapsedStories, writeCollapsedStories, readLaneView, writeLaneView } = await canvasCode();
  const keys = async options => {
    const cli = await boot(options);
    try {
      const { text } = await cli.request('/api/model');
      assert.equal(text.includes(project), false);
      const model = JSON.parse(text);
      return [canvasStorageKey(model), canvasStorageKey(model, undefined, 'lane-view')];
    } finally { await closeCli(cli); }
  };
  const initial = await keys({});
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  assert.equal(writeCollapsedStories(initial[0], new Set(['Place order']), storage), true);
  assert.equal(writeLaneView(initial[1], 'compact', storage), true);
  const restarted = await keys({});
  const separate = await keys({ selected: `${project}/Returns`, projectInode: 104n });
  assert.deepEqual([...readCollapsedStories(restarted[0], undefined, storage)], ['Place order']);
  assert.equal(readLaneView(restarted[1], storage), 'compact');
  assert.deepEqual([...readCollapsedStories(separate[0], undefined, storage)], []);
  assert.equal(readLaneView(separate[1], storage), 'off');
});

test('normal serve still discovers a parent project from a subdirectory', { timeout: 5000 }, async () => {
  const cli = await boot({ privateBuild: false, selected: `${project}/Return review`, modelPresent: false });
  assert.equal(cli.error, undefined);
  try {
    const { status, text } = await cli.request('/api/model');
    assert.equal(status, 200);
    assert.equal(JSON.parse(text).root, project);
    const session = await cli.request('/api/session?view=current', { token: null });
    assert.equal(session.status, 200);
    assert.equal(JSON.parse(session.text).project.root, project);
    assert.deepEqual(cli.steps.filter(([kind]) => kind === 'pin' || kind === 'read'), []);
  } finally {
    assert.equal(JSON.parse((await cli.request('/api/feedback/close', { method: 'POST' })).text).status, 'closed');
  }
});

test('standard CLI help ignores the private launch marker', { timeout: 5000 }, async () => {
  const { error, log, steps } = await boot({ privateBuild: false, argv: ['--help'] });
  assert.equal(error, undefined);
  assert.match(log[0], /^Usage: emviz \[project-dir\]/);
  assert.deepEqual(steps, []);
});
