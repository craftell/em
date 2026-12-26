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

async function boot({ privateBuild = true, argv = ['serve', project], grant = approved, descriptor = approved, cloneInode = 52n,
  failListen = false, brokenModel = false } = {}) {
  const steps = [];
  let released;
  const closed = new Promise(resolve => { released = resolve; });
  const input = new Map([
    [`${project}/.event-modeling/config.yaml`, 'paths: {event_model_dir: event-model, features_dir: event-model/features}\n'],
    [`${project}/event-model/events.yaml`, 'events: {CartUpdated: {}}\n'],
    [`${project}/event-model/features/cart.slice.yaml`, brokenModel ? `screen: {mock: '${image}'\n` :
      `slice: Cart\nscreen: {type: user, name: Cart, mock: '${image}'}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n`],
  ]);
  const files = memoryFiles(project, input);
  const fs = {
    ...files, constants: require('node:fs').constants,
    readFileSync(...args) { steps.push(['model']); return files.readFileSync(...args); },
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
      method, url, headers: { host, 'x-emviz-token': token, 'content-type': 'application/json' },
    });
    const res = new EventEmitter();
    res.statusCode = 200;
    res.setHeader = () => {};
    res.end = text => { resolve({ status: res.statusCode, text }); };
    respond(req, res);
  });
  return { receipt, error, request, log, env: proc.env, steps, closed };
}

// The approved folder is transferred before parsing YAML, and only the authorized Current route can use it.
test('private CLI serve starts the projected Current with the launcher grant', { timeout: 5000 }, async () => {
  const { receipt, error, request, steps, log, env, closed } = await boot();
  assert.equal(error, undefined);
  assert.equal(new URL(receipt.viewerUrl).origin, 'http://127.0.0.1:5173');
  assert.equal(new URLSearchParams(new URL(receipt.viewerUrl).hash.slice(1)).get('token'), receipt.token);
  assert.deepEqual(env, {});
  assert.deepEqual(steps.slice(0, 3), [['pin', '/proc/self/fd/3'], ['close', 3], ['model']]);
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
    assert.equal(JSON.parse((await request('/api/session?view=current', { token: 'wrong' })).text).mocks, undefined);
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
    assert.equal(JSON.parse((await request('/api/feedback/close', { method: 'POST' })).text).status, 'closed');
    await closed;
  }
  assert.deepEqual(steps.filter(([step]) => step === 'close'), [['close', 3], ['close', 17]]);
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

test('standard CLI help ignores the private launch marker', { timeout: 5000 }, async () => {
  const { error, log, steps } = await boot({ privateBuild: false, argv: ['--help'] });
  assert.equal(error, undefined);
  assert.match(log[0], /^Usage: emviz \[project-dir\]/);
  assert.deepEqual(steps, []);
});
