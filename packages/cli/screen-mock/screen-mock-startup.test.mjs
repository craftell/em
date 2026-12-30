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
const bundle = build({
  entryPoints: [file('../src/index.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, target: 'node20',
  define: { 'import.meta.url': JSON.stringify('file:///emviz/dist/index.js') },
}).then(result => result.outputFiles[0].text.replace(/^#![^\n]*\n/u, ''));

async function canvasCode() {
  const code = await build({ entryPoints: [file('../../app/src/canvasState.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

async function boot({ mock = true, selected = project, bind = '127.0.0.1', argv = mock ? ['--internal-screen-mock-serve', selected, bind] : ['serve', selected],
  grant = mock ? approved : undefined, descriptor = approved, platform = 'linux', arch = 'x64', missingExecutables = [],
  cloneInode = 52n, projectInode = 103n, modelPresent = true, failListen = false, brokenModel = false, cartSource, before = undefined } = {}) {
  const steps = [];
  let released;
  const closed = new Promise(resolve => { released = resolve; });
  const configFile = path => `${path}/.event-modeling/config.yaml`;
  const cartFile = path => `${path}/event-model/features/cart.slice.yaml`;
  const cart = name => `slice: Cart\nscreen: {type: user, name: ${name}, mock: '${image}'}\ncommands: [{name: UpdateCart, produces: [CartUpdated]}]\n`;
  const identity = { dev: 10n, ino: projectInode, birthtimeNs: 1710000000000000000n };
  const model = (path, screen = 'Cart') => [
    [configFile(path), 'paths: {event_model_dir: event-model, features_dir: event-model/features}\n'],
    [`${path}/event-model/events.yaml`, 'events: {CartUpdated: {}}\n'],
    [cartFile(path), brokenModel ? `screen: {mock: '${image}'\n` : cartSource ?? cart(screen)],
  ];
  const input = new Map([...model(project), [`${selected}/README.md`, 'Checkout review notes']]);
  if (modelPresent) for (const [path, content] of model(selected)) input.set(path, content);
  if (before) for (const [path, content] of model(before, 'Basket')) input.set(path, content);
  if (!mock) input.set(`${project}/.event-modeling/graph.json`, '{"model":{"id":"checkout"},"nodes":{}}');
  const files = memoryFiles(project, input);
  const fs = {
    ...files, constants: require('node:fs').constants,
    existsSync(path) { return path === `${selected}/.event-modeling` ? input.has(configFile(selected)) : files.existsSync(path); },
    lstatSync(path) {
      const entry = files.lstatSync(path);
      return path === selected ? { ...entry, ...identity } : entry;
    },
    readFileSync(path, ...args) { steps.push(['model', path]); return files.readFileSync(path, ...args); },
    accessSync(path) {
      if (missingExecutables.includes(path)) throw new Error('Tool not installed');
    },
    statfsSync(path) { assert.equal(path, '/proc/self/fd'); return { type: 0x9fa0 }; },
    readlinkSync(path) { assert.equal(path, '/proc/self/fd/3'); return descriptor; },
    fstatSync(fd) { assert.ok(fd === 3 || fd === 17); return { dev: 10n, ino: fd === 3 ? 52n : cloneInode, isDirectory: () => true }; },
    openSync(path, flags) {
      if (typeof flags === 'string') return files.openSync(path, flags);
      steps.push(['pin', path]); assert.equal(path, '/proc/self/fd/3'); return 17;
    },
    closeSync(fd) { if (fd >= 1000) return files.closeSync(fd); steps.push(['close', fd]); if (fd === 17) released(); },
  };
  let respond;
  const address = { port: 5173 };
  const http = { createServer(handler) {
    respond = handler;
    const server = new EventEmitter();
    Object.assign(server, {
      listen(port, host, ready) {
        steps.push(['listen', port, host]);
        if (failListen) server.emit('error', Object.assign(new Error(failListen === 'listen' ? `listen EADDRNOTAVAIL: ${host}` : image), { code: 'EACCES', ...(failListen === 'listen' ? { syscall: 'listen' } : {}) }));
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
      if (program === '/emviz/dist/screen-mock-local') {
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
    platform: { value: platform }, arch: { value: arch },
    argv: { value: ['/tools/node', '/emviz/dist/index.js', ...argv] },
    env: { value: grant ? { EMVIZ_SCREEN_MOCK_GRANT: grant } : {} },
    send: { value: receipt => started({ receipt }) }, once: { value: (...args) => signals.once(...args) },
    exitCode: { writable: true, value: 0 },
  });
  const log = [];
  const console = {
    log: line => { log.push(line); if (!mock) started({}); },
    warn: line => { log.push(line); },
    error: error => started({ error }),
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'console', await bundle)(
    memoryRequire, module, module.exports, proc, console);
  const { receipt, error } = await ready;
  const request = (url, { token = receipt?.token, host = '127.0.0.1:5173', method = 'GET', body = {} } = {}) => new Promise(resolve => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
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
    write: (name, text) => input.set(`${selected}/${name}`, text),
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
test('packaged CLI serve starts the projected Current with the launcher grant', { timeout: 5000 }, async () => {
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
      assert.equal(text.includes(receipt.token), false);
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

// Intent: a key is always required, also when --host opens the Screen Mock server to another computer.
// Bounded check: every host below, the routes listed, both methods, and each way below to hold no valid Token.
test('the listed Screen Mock API routes require the exact launch Token on loopback and other addresses before loading a model or Mock', { timeout: 20000 }, async () => {
  for (const [bind, authority] of [
    ['127.0.0.1', '127.0.0.1:5173'], ['::1', '[::1]:5173'],
    ['100.64.0.7', '100.64.0.7:5173'], ['fd7a:115c:a1e0::7', '[fd7a:115c:a1e0::7]:5173'],
  ]) {
    const cli = await boot({ bind });
    try {
      assert.deepEqual(cli.steps.filter(([step]) => step === 'listen'), [['listen', 5173, bind]]);
      const viewer = new URL(cli.receipt.viewerUrl);
      assert.equal(viewer.host, authority);
      const viewerToken = new URLSearchParams(viewer.hash.slice(1)).get('token');
      assert.ok(viewerToken, 'The private startup URL must include a Token');
      const observedFrom = cli.steps.length;
      for (const route of [
        '/api', '/api/', '/api/unknown', '/api/model', '/api/validation', '/api/consultation', '/api/consultation/agent/current',
        '/api/session', '/api/session?view=current', '/api/session?view=session', '/api/session?view=turn',
        ...['poll', 'request', 'batch', 'reply', 'stop', 'start', 'close'].map(name => `/api/feedback/${name}`),
      ]) {
        for (const method of ['GET', 'POST']) {
          const sameLength = viewerToken.slice(0, -1) + (viewerToken.endsWith('0') ? '1' : '0');
          for (const token of [null, '', 'wrong', sameLength, viewerToken.slice(0, -1), `${viewerToken}0`]) {
            const { status, text, headers } = await cli.request(route, { token, method, host: authority });
            assert.equal(status, 403, `${bind} ${method} ${route}`);
            assert.equal(text.includes(viewerToken), false, 'An unauthorized response cannot contain the Token');
            assert.equal(text.includes(bytes.toString('base64')), false);
            assert.equal([...headers.values()].some(value => value.includes(viewerToken)), false);
            assert.deepEqual(Object.keys(JSON.parse(text)), ['error']);
          }
        }
      }
      assert.deepEqual(cli.steps.slice(observedFrom), []);
      const { status, text } = await cli.request('/api/session?view=current', { token: viewerToken, host: authority });
      assert.equal(status, 200);
      const current = JSON.parse(text);
      assert.equal(current.stale, false);
      assert.equal(current.project.nodes.find(node => node.type === 'screen')?.label, 'Cart');
      assert.equal(Object.values(current.mocks.entries)[0].status, 'ready');
    } finally {
      assert.equal(JSON.parse((await cli.request('/api/feedback/close', { method: 'POST', host: authority })).text).status, 'closed');
      await cli.closed;
    }
  }
});

// A missing or mismatched capability cannot become a normal or remote server with unprojected YAML.
test('Screen Mock startup rejects an ungranted launch before reading a model or listening', { timeout: 5000 }, async () => {
  for (const options of [{ grant: null }, { descriptor: '/work/Design/Different mocks' }, { cloneInode: 53n },
    { argv: ['diff', 'HEAD', '--screen-mock-dir', approved] }]) {
    const { receipt, error, steps } = await boot(options);
    assert.equal(receipt, undefined);
    assert.match(error, /could not start|supported only by emviz serve/);
    assert.deepEqual(steps.filter(([kind]) => kind === 'model' || kind === 'listen' || kind === 'read'), []);
    const expected = options.cloneInode ? [['close', 3], ['close', 17]] : options.descriptor ? [['close', 3]] : [];
    assert.deepEqual(steps.filter(([kind]) => kind === 'close'), expected);
  }
});

test('the Screen Mock CLI releases the grant when projection or listening fails', { timeout: 5000 }, async () => {
  for (const [options, reason] of [
    [{ brokenModel: true }, /^event-model\/features\/cart\.slice\.yaml: /],
    [{ failListen: true }, /^The Screen Mock server could not start\. Use an event-modeling project directory and --screen-mock-dir\.$/],
    // Without --host the message stays the general one.
    [{ failListen: 'listen' }, /^The Screen Mock server could not start\. Use an event-modeling project directory and --screen-mock-dir\.$/],
    // With --host, an address this computer does not have is the likely failure, so it is named.
    [{ failListen: 'listen', bind: '100.64.0.7' }, /^listen EADDRNOTAVAIL: 100\.64\.0\.7$/],
  ]) {
    const { receipt, error, steps } = await boot(options);
    assert.equal(receipt, undefined);
    assert.match(error, reason);
    assert.equal(error.includes(image), false);
    assert.deepEqual(steps.filter(([step]) => step === 'close'), [['close', 3], ['close', 17]]);
    assert.deepEqual(steps.filter(([step]) => step === 'read'), []);
  }
});

// emviz 0.20.8 named the file, line, and cause of a YAML mistake. 0.21.0 lost them when it began to withhold Mock locators.
const cartPath = 'event-model/features/cart.slice.yaml';
const misindented = `slice: Cart\nscreen:\n  type: user\n name: Cart\n  mock: '${image}'\n`;
const mistake = `${cartPath}: All mapping items must start at the same column at line 4, column 1`;

for (const [command, mock] of [['serve', false], ['serve --screen-mock-dir', true]]) {
  test(`${command} names the file, line, and cause of a YAML mistake at startup`, { timeout: 5000 }, async () => {
    const { receipt, error } = await boot({ mock, cartSource: misindented });
    assert.equal(receipt, undefined);
    assert.equal(error, mistake);
  });

  test(`${command} names the file, line, and cause of a YAML mistake made after startup`, { timeout: 5000 }, async () => {
    const cli = await boot({ mock });
    try {
      cli.write(cartPath, misindented);
      const { text } = await cli.request('/api/session?view=current');
      const session = JSON.parse(text);
      assert.equal(session.stale, true);
      assert.equal(session.error, mistake);
      assert.deepEqual(session.errorSource, { path: cartPath, line: 4, column: 1 });
      assert.equal(text.includes(image), false);
      cli.updateCart('Cart');
      assert.equal(JSON.parse((await cli.request('/api/session?view=current')).text).error, undefined);
    } finally { await cli.request('/api/feedback/close', { method: 'POST' }); }
  });
}

test('Screen Mock serve names a YAML mistake in the configuration without publishing other failures', { timeout: 5000 }, async () => {
  const cli = await boot();
  const failure = async () => JSON.parse((await cli.request('/api/session?view=current')).text).error;
  try {
    cli.write('.event-modeling/config.yaml', `paths:\n  event_model_dir: event-model\n features_dir: '${project}'\n`);
    assert.equal(await failure(), '.event-modeling/config.yaml: All mapping items must start at the same column at line 3, column 1');
    cli.removeConfig();
    assert.equal(await failure(), 'The model could not be projected safely.');
  } finally { await closeCli(cli); }
});

// The launcher selects the project, not the nearest ancestor with a configuration.
test('Screen Mock startup and refresh do not switch to a parent project', { timeout: 5000 }, async () => {
  const selected = `${project}/Return review`;
  const missing = await boot({ selected, modelPresent: false });
  if (missing.receipt) await closeCli(missing);
  assert.equal(missing.receipt, undefined);
  assert.equal(missing.error, 'The Screen Mock server could not start. Use an event-modeling project directory and --screen-mock-dir.');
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
test('Screen Mock refresh reads normal edits but not a replacement project at the same path', { timeout: 5000 }, async () => {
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
test('Screen Mock project identity preserves Canvas settings across restarts without sharing them', { timeout: 5000 }, async () => {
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
  assert.equal(readLaneView(separate[1], storage), 'expanded');
});

test('normal serve still discovers a parent project from a subdirectory', { timeout: 5000 }, async () => {
  const cli = await boot({ mock: false, selected: `${project}/Return review`, modelPresent: false });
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

// DOTF-353: a model declaration does not grant access, even on ordinary serve or its Agent routes.
test('ordinary serve withholds absolute Mock locators without changing feedback auth or the canonical root', { timeout: 5000 }, async () => {
  const cli = await boot({ mock: false });
  assert.equal(cli.error, undefined);
  const post = (action, body, token) => cli.request(`/api/feedback/${action}`, { method: 'POST', body, token });
  const read = async (route, token = null) => {
    const { status, text } = await cli.request(route, { token });
    assert.equal(status, 200, route);
    assert.ok(!text.includes(image), route);
    return JSON.parse(text);
  };
  try {
    const startup = await read('/api/session?view=current');
    const cart = startup.project.nodes.find(node => node.label === 'Cart' && node.type === 'screen');
    assert.equal(startup.token, cli.receipt.token);
    assert.ok(startup.validation.findings.some(finding => finding.check === 'L12'));
    assert.equal(startup.mocks, undefined);
    assert.equal((await post('request', {}, null)).status, 403);
    const item = { id: 'cart-item', nodeId: cart.id, revision: startup.revision, reference: `em://checkout/${cart.id}`, message: 'Check the cart wording.' };
    assert.equal((await post('request', { clientRequestId: 'cart-review', ...item })).status, 200);
    const single = await read('/api/feedback/poll?agent=checkout-review', startup.token);
    assert.equal(single.status, 'request');
    assert.equal(single.request.canonicalRoot, project);
    assert.match(single.request.yaml, /name: Cart/);
    assert.equal(JSON.parse(single.request.context).node.label, 'Cart');
    cli.updateCart('Shopping cart');
    assert.equal((await post('reply', { id: single.request.id, agent: 'checkout-review', reply: 'Updated the cart wording.' })).status, 200);
    for (const view of ['session', 'turn']) {
      const comparison = await read(`/api/session?view=${view}`);
      assert.ok(comparison.diff);
      assert.equal(comparison.mocks, undefined);
      assert.equal(comparison.token, startup.token);
      assert.ok(Object.values(comparison.diff.previousNodes).some(node => node.label === 'Cart'));
    }
    const after = await read('/api/session?view=current');
    const updated = after.project.nodes.find(node => node.label === 'Shopping cart');
    assert.ok((await read('/api/model')).nodes.some(node => node.label === updated.label));
    assert.equal((await post('batch', { clientBatchId: 'checkout-batch', items: [
      { ...item, revision: after.revision, nodeId: updated.id, reference: `em://checkout/${updated.id}` },
    ] })).status, 200);
    const batch = await read('/api/feedback/poll?agent=checkout-review', startup.token);
    assert.equal(batch.request.canonicalRoot, project);
    assert.match(batch.request.items[0].yaml, /name: Shopping cart/);
    assert.equal(JSON.parse(batch.request.items[0].context).node.label, 'Shopping cart');
    assert.deepEqual(cli.steps.filter(([step]) => ['pin','read','verify'].includes(step)), []);
  } finally { assert.equal(JSON.parse((await post('close', {})).text).status, 'closed'); }
});

// DOTF-353: ordinary serve should keep models that the existing YAML reader opens with warnings.
test('ordinary serve opens warning-only YAML without publishing a tagged Mock locator', { timeout: 5000 }, async () => {
  for (const mockDeclaration of ['', `  mock: !asset '${image}'\n`]) {
    const cli = await boot({ mock: false, cartSource: `slice: Review order\nscreen:\n  type: user\n  name: !translation Cart\n${mockDeclaration}commands: [{name: UpdateCart, produces: [CartUpdated]}]\n` });
    assert.equal(cli.error, undefined);
    try {
      const { status, text } = await cli.request('/api/session?view=current');
      assert.equal(status, 200);
      const session = JSON.parse(text);
      assert.ok(session.project.nodes.some(node => node.type === 'screen' && node.label === 'Cart'));
      assert.equal(session.validation.findings.some(finding => finding.check === 'L12'), Boolean(mockDeclaration));
      assert.ok(!text.includes(image));
      assert.equal(session.mocks, undefined);
      assert.deepEqual(cli.steps.filter(([step]) => ['pin','read','verify'].includes(step)), []);
    } finally { await cli.request('/api/feedback/close', { method: 'POST' }); }
  }
});

test('an ambiguous operator folder is rejected before authorizing a directory', { timeout: 5000 }, async () => {
  const cli = await boot({ argv: ['serve', project, '--screen-mock-dir', '/work/Design/Linked archive/../Checkout mocks'] });
  assert.equal(cli.receipt, undefined);
  assert.match(cli.error, /must not contain parent components/);
  assert.deepEqual(cli.steps, []);
});

test('standard CLI help does not activate an inherited marker without the launcher command', { timeout: 5000 }, async () => {
  const { error, log, steps } = await boot({ mock: false, grant: approved, argv: ['--help'] });
  assert.equal(error, undefined);
  assert.match(log[0], /^Usage: emviz \[project-dir\]/);
  assert.deepEqual(steps, []);
});

// DOTF-337 requires a reason without image I/O when the operator's runtime cannot enforce the read boundary.
test('unsupported Screen Mock runtimes serve the model without spawning a reader', { timeout: 5000 }, async () => {
  for (const [platform, arch, missingExecutables] of [
    ['freebsd', 'x64', []], ['linux', 'arm64', []],
    ['linux', 'x64', ['/emviz/dist/screen-mock-launch']],
    ['linux', 'x64', ['/emviz/dist/screen-mock-local']],
  ]) {
    const cli = await boot({ platform, arch, missingExecutables, argv: ['serve', project, '--screen-mock-dir', approved] });
    assert.equal(cli.error, undefined);
    assert.ok(cli.receipt, "the model must start without spawning the launcher");
    try {
      const response = await cli.request('/api/session?view=current');
      assert.equal(response.status, 200);
      const current = JSON.parse(response.text);
      assert.equal(current.project.nodes.find(node => node.type === 'screen')?.label, 'Cart');
      assert.deepEqual(Object.values(current.mocks.entries), [{ status: 'unavailable', reason: 'reader-unavailable' }]);
      assert.ok(!response.text.includes(approved));
      assert.deepEqual(cli.steps.filter(([step]) => ['read', 'verify', 'pin'].includes(step)), []);
    } finally {
      const response = await cli.request('/api/feedback/close', { method: 'POST' });
      assert.equal(JSON.parse(response.text).status, 'closed');
    }
  }
});

test('an unavailable SVG validator never opens the approved image', { timeout: 5000 }, async () => {
  for (const tool of ['/usr/bin/python3', '/usr/bin/prlimit', '/emviz/dist/screen-mock-svg.py']) {
    const cli = await boot({ missingExecutables: [tool] });
    try {
      const { text } = await cli.request('/api/session?view=current');
      assert.deepEqual(Object.values(JSON.parse(text).mocks.entries), [{ status: 'unavailable', reason: 'decoder-unavailable' }]);
      assert.deepEqual(cli.steps.filter(([step]) => ['read', 'verify'].includes(step)), []);
    } finally { await closeCli(cli); }
  }
});

// DOTF-337 excludes protected locators from public comparisons, including both sides of the CLI Diff.
test('ordinary Diff projects the old and new Screen source before publishing it', { timeout: 5000 }, async () => {
  const before = `${project}/Previous checkout`;
  const cli = await boot({ mock: false, before, argv: ['diff', '--from', before, '--to', project] });
  assert.equal(cli.error, undefined);
  const current = await cli.request('/api/model');
  const comparison = await cli.request('/api/diff');
  const newScreen = JSON.parse(current.text).nodes.find(node => node.type === 'screen');
  const oldScreen = Object.values(JSON.parse(comparison.text).previousNodes).find(node => node.type === 'screen');
  assert.equal(newScreen.label, 'Cart');
  assert.equal(oldScreen.label, 'Basket');
  for (const response of [current, comparison]) {
    assert.equal(response.status, 200);
    assert.ok(!response.text.includes(image));
    assert.ok(!Object.hasOwn(JSON.parse(response.text), 'mocks'));
  }
  assert.deepEqual(cli.steps.filter(([step]) => ['read', 'pin', 'verify'].includes(step)), []);
});
