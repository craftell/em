import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { build as buildViewer } from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const cliRoot = join(repo, 'packages/cli');
const appRoot = join(repo, 'packages/app');
const { build } = createRequire(join(cliRoot, 'package.json'))('esbuild');
const viewport = { width: 1440, height: 900 };
const reference = 'cart.svg';
const slice = 'event-model/features/cart/cart.slice.yaml';
const image = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="280" height="90"><rect width="280" height="90" fill="#eef4ff"/><text x="16" y="34" font-size="20">Shopping cart</text><text x="16" y="64" font-size="14">Coffee beans × 1</text></svg>\n`);
const fixtureBase64 = image.toString('base64');
const model = `slice: Update the shopping cart
screen:
  type: user
  name: Cart
  mock: ${reference}
  executes: [UpdateCart]
commands:
  - name: UpdateCart
    fields: "items: string[]"
    produces: [CartUpdated]
`;
const evidence = process.env.EMVIZ_EVIDENCE_DIR;

async function seed(project) {
  for (const [name, content] of [
    ['.event-modeling/config.yaml', 'paths:\n  features_dir: event-model/features\n'],
    ['event-model/events.yaml', 'events:\n  CartUpdated:\n    fields: "items: string[]"\n'],
    ['event-model/stories/checkout.yaml', `name: Checkout\nslices: [${slice}]\n`],
    [slice, model],
    [`event-model/mocks/${reference}`, image],
  ]) {
    const path = join(project, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

async function buildFixture(scratch, fixture) {
  const binary = join(scratch, 'reader');
  execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror', '-O2', '-static', '-o', binary, join(cliRoot, 'native/screen-mock-local.c')]);
  await writeFile(fixture.reader, '#!/bin/sh\nexec strace -qq -y -a 1 -o "${0%/*}/reader.trace" -A -e trace=openat2 "${0%/*}/reader" "$@"\n', { mode: 0o700 });
  const app = join(scratch, 'app');
  await buildViewer({
    root: appRoot, configFile: join(appRoot, 'vite.config.ts'), logLevel: 'error',
    define: { __EMVIZ_SCREEN_MOCK_FIXTURE__: 'true' },
    build: { outDir: app, emptyOutDir: true }
  });
  const cli = join(scratch, 'index.mjs');
  await build({ entryPoints: [join(cliRoot, 'src/index.ts')], outfile: cli, bundle: true, platform: 'node', target: 'node20', format: 'esm',
    define: { __EMVIZ_SCREEN_MOCK_FIXTURE__: JSON.stringify(fixture) },
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' }
  });
  await cp(join(cliRoot, 'src/consultation-sandbox.py'), join(scratch, 'consultation-sandbox.py'));
  return cli;
}

function launch(cli, args, cwd, env, trace) {
  const command = [process.execPath, cli, ...args, '--host', '127.0.0.1'];
  if (trace) command.unshift('strace', '-D', '-f', '-qq', '-y', '-P', trace.file,
    '-e', 'trace=open,openat,openat2,creat,open_by_handle_at', '-e', 'signal=none', '-o', trace.log);
  const child = spawn(command[0], command.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const closed = once(child, 'close');
  let stdout = '';
  let stderr = '';
  const ready = new Promise((resolve, reject) => {
    child.on('message', resolve);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const url = stdout.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
      if (args[0] === 'diff' && url) resolve({ url });
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    void closed.then(([code]) => reject(new Error(`${args[0]} closed before ready (${code}): ${stderr}`)), reject);
    AbortSignal.timeout(10_000).addEventListener('abort', () => reject(new Error(`${args[0]} did not become ready`)));
  });
  let stopped = false;
  return { ready, async close() {
    if (stopped) return;
    stopped = true;
    child.kill('SIGTERM');
    const [code, signal] = await closed;
    assert.equal(signal, null, `${args[0]} did not close cleanly`);
    assert.equal(code, 0, `${args[0]} did not close cleanly`);
  } };
}

async function json(session, pathname, { body, sendSessionToken = true } = {}) {
  const headers = { ...(sendSessionToken && session.token ? { 'X-Emviz-Token': session.token } : {}),
    ...(body ? { 'content-type': 'application/json' } : {}) };
  const res = await fetch(new URL(pathname, session.url), { headers, signal: AbortSignal.timeout(5000),
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  assert.equal(res.status, 200, `${pathname} did not return a valid response`);
  return res.json();
}

async function selectCart(page) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill('Cart');
  await page.locator('.search-results').getByRole('button', { name: 'Cart screen', exact: true }).click();
  if (await page.getByRole('tab', { name: 'Details', exact: true }).count()) {
    await page.getByRole('tab', { name: 'Details', exact: true }).click();
  }
  await page.getByRole('complementary', { name: 'Node details' }).waitFor();
}

async function capture(page, label) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, `${label}.png`) });
  await writeFile(join(evidence, `${label}.aria.txt`), await page.locator('body').ariaSnapshot());
}

async function save(page, scratch, label) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Export/ }).click();
  const file = join(scratch, `${label}.html`);
  await (await pending).saveAs(file);
  const html = await readFile(file, 'utf8');
  const data = html.match(/<script>window\.__EMVIZ_EXPORT__ = (.*);<\/script>/)?.[1];
  assert.ok(data, 'the actual download contains a Viewer payload');
  assert.equal(html.includes(scratch), false, `${label} download exposed the disposable project path`);
  return { file, payload: JSON.parse(data), imageCopies: html.split(fixtureBase64).length - 1 };
}

async function images(page) {
  const frame = page.locator('.screen-mock img');
  const observed = await frame.evaluateAll(async (items) => Promise.all(items.map(async (item) => {
    await item.decode();
    return item.getAttribute('src');
  })));
  for (const src of observed) assert.equal(src, `data:image/svg+xml;base64,${fixtureBase64}`);
  return observed.length;
}

async function changeView(page, label, view) {
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  const response = page.waitForResponse((res) => new URL(res.url()).searchParams.get('view') === view && res.ok());
  await page.getByRole('group', { name: 'Model view' }).getByRole('button', { name: label, exact: true }).click();
  return (await response).json();
}

async function checkDiff(page, scratch, label) {
  await page.locator('.diff-panel').waitFor();
  await selectCart(page);
  assert.equal(await page.locator('.screen-mock').count(), 0, `${label} rendered an image frame`);
  const { payload, imageCopies } = await save(page, scratch, label);
  assert.ok(payload.diff, `${label} download was not a diff`);
  assert.equal(Object.hasOwn(payload, 'mocks'), false, `${label} download embedded mock images`);
  assert.equal(imageCopies, 0, `${label} download embedded image bytes`);
  await capture(page, label);
}

const knownReads = async (log) => (await readFile(log, 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return '';
  throw error;
})).split('\n').filter((line) => line.includes(`"${reference}"`));

test('the isolated regular CLI reads Screen Mocks in Current only and exports them offline', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-mock-cli-'));
  const project = join(scratch, 'project');
  const home = join(scratch, 'home');
  const gitTrace = join(scratch, 'git.trace');
  const readTrace = join(scratch, 'reader.trace');
  const standardTrace = join(scratch, 'standard.trace');
  const directory = join(project, 'event-model/mocks');
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !name.startsWith('GIT_') || /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL)$/.test(name)));
  const env = { ...inherited, HOME: home, TMPDIR: scratch, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TRACE: gitTrace };
  const outgoing = [];
  const observed = [];
  const servers = [];
  let browser;
  const serve = (cli, args, trace) => { const server = launch(cli, args, project, env, trace); servers.push(server); return server; };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: project, env, stdio: 'pipe' }).toString().trim();
  async function pageFor(session, offline = false) {
    const context = await browser.newContext({ viewport, acceptDownloads: true, offline, serviceWorkers: 'block' });
    await context.route(/^https?:/, (route) => {
      if (!offline && new URL(route.request().url()).origin === new URL(session.url).origin) return route.continue();
      outgoing.push(new URL(route.request().url()).origin);
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    const url = session.token ? `${session.url}#token=${session.token}` : session.url;
    await page.goto(url).catch(() => assert.fail('the isolated Viewer did not open'));
    return { page, context };
  }
  try {
    await mkdir(home);
    await seed(project);
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'Add the cart Screen and its mock');
    const base = git('rev-parse', 'HEAD');
    browser = await chromium.launch();
    const ordinary = serve(join(cliRoot, 'dist/index.js'), ['serve', project], { file: join(directory, reference), log: standardTrace });
    const disabled = await ordinary.ready;
    const before = await pageFor(disabled);
    await selectCart(before.page);
    assert.equal(Object.hasOwn(await json(disabled, '/api/session?view=current'), 'mocks'), false);
    assert.equal(await before.page.locator('.screen-mock').count(), 0);
    await capture(before.page, 'standard-current');
    await before.context.close();
    await ordinary.close();
    const standardOpens = (await readFile(standardTrace, 'utf8')).trim().split('\n').filter(Boolean);
    assert.deepEqual(standardOpens, [], 'the standard CLI did not open the declared fixture image');
    observed.push({ view: 'standard CLI Current', frames: 0, imageOpens: standardOpens.length });

    const cli = await buildFixture(scratch, { project, directory, reader: join(scratch, 'trace-reader'),
      digests: { [reference]: createHash('sha256').update(image).digest('hex') } });
    const current = serve(cli, ['serve', project]);
    const session = await current.ready;
    assert.equal(Object.hasOwn(await json(session, '/api/session?view=current', { sendSessionToken: false }), 'mocks'), false);
    assert.deepEqual(await knownReads(readTrace), [], 'a Current request without the Session Token header did not start the reader');
    const { page, context } = await pageFor(session);
    await selectCart(page);
    await page.getByRole('complementary', { name: 'Node details' }).locator('.screen-mock img').waitFor();
    assert.equal(await images(page), 2, 'the same image decodes in Canvas and Details');
    const firstReads = await knownReads(readTrace);
    assert.equal(firstReads.length, 1, 'the approved reader opened the fixture');
    for (const flag of ['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV']) assert.ok(firstReads[0].includes(flag));
    const saved = await save(page, scratch, 'current');
    assert.ok(saved.payload.mocks, 'Current download retained the prepared image table');
    assert.deepEqual(Object.keys(saved.payload.mocks.entries), [reference], 'the table binds the expected image');
    assert.equal(saved.imageCopies, 1, 'the whole exported HTML contains exactly one copy of the fixed image');
    assert.ok(Buffer.from(saved.payload.mocks.entries[reference].base64, 'base64').equals(image));
    assert.equal(JSON.stringify(saved.payload.project).includes(fixtureBase64), false, 'the graph has no image bytes');
    assert.equal(Object.hasOwn(await json(session, '/api/model'), 'mocks'), false, 'the model endpoint does not carry images');
    await capture(page, 'isolated-current');
    observed.push({ view: 'isolated Current', frames: 2, readerOpens: firstReads.length, embedded: saved.imageCopies });

    const snapshot = await json(session, '/api/session?view=current');
    assert.ok(snapshot.mocks, 'the comparison starts from a Current with a prepared image');
    const currentSession = (stale) => page.waitForResponse(async (res) => new URL(res.url()).searchParams.get('view') === 'current' &&
      res.ok() && (await res.json()).stale === stale);
    const staleResponse = currentSession(true);
    await writeFile(join(project, slice), 'slice: Update the shopping cart\nscreen: [\n');
    const stale = await (await staleResponse).json();
    assert.equal(stale.revision, snapshot.revision, 'the failed reload keeps the model revision');
    assert.deepEqual(stale.project.nodes, snapshot.project.nodes);
    assert.equal(Object.hasOwn(stale, 'mocks'), false, 'the stale Session response has no image table');
    await page.getByRole('alert', { name: 'Model reload failed' }).waitFor();
    await page.getByRole('complementary', { name: 'Node details' }).getByRole('heading', { name: 'Cart', exact: true }).waitFor();
    await capture(page, 'stale-current');
    assert.equal(await page.locator('.screen-mock').count(), 0, 'stale Current keeps the model but hides the prior mock');
    const staleFile = await save(page, scratch, 'stale-current');
    assert.equal(staleFile.imageCopies, 0, 'stale Current exports no prior image bytes');
    assert.equal(Object.hasOwn(staleFile.payload, 'mocks'), false);
    const freshResponse = currentSession(false);
    await writeFile(join(project, slice), model);
    assert.equal((await (await freshResponse).json()).revision, snapshot.revision, 'the restored model has the same revision');
    await page.getByRole('alert', { name: 'Model reload failed' }).waitFor({ state: 'detached' });
    await page.getByRole('complementary', { name: 'Node details' }).locator('.screen-mock img').waitFor();
    assert.equal(await images(page), 2, 'restoring the model restores the isolated image');
    observed.push({ view: 'stale Current', revisionUnchanged: true, modelRetained: true, frames: 0, embedded: staleFile.imageCopies, recoveredFrames: 2 });
    const readsBeforeDiff = await knownReads(readTrace);
    const firstDiff = await changeView(page, 'Session diff', 'session');
    assert.equal(Object.hasOwn(firstDiff, 'mocks'), false, 'Session diff response supplied an image table');
    await page.locator('.diff-panel').waitFor();
    const command = snapshot.project.nodes.find((node) => node.type === 'command' && node.label === 'UpdateCart');
    assert.ok(command);
    const request = await json(session, '/api/feedback/request', { body: {
      clientRequestId: randomUUID(), nodeId: command.id, revision: snapshot.revision, message: 'Add a cart identifier to UpdateCart.'
    } });
    const agent = 'mock-reader-verifier';
    const poll = await json(session, `/api/feedback/poll?agent=${agent}`);
    assert.equal(poll.request.id, request.id);
    assert.equal(JSON.stringify(poll).includes(fixtureBase64), false, 'agent context has no image bytes');
    const editedSession = page.waitForResponse(async (res) => new URL(res.url()).searchParams.get('view') === 'session' &&
      res.ok() && (await res.json()).diff?.nodeStatus[command.id] === 'changed');
    await writeFile(join(project, slice), model.replace('items: string[]', 'cartId: uuid, items: string[]'));
    await json(session, '/api/feedback/reply', { body: { id: request.id, agent, reply: 'Added a cart identifier.' } });

    for (const [label, view, response] of [
      ['Session diff', 'session', async () => (await editedSession).json()],
      ['Turn diff', 'turn', () => changeView(page, 'Turn diff', 'turn')]
    ]) {
      const diff = await response();
      assert.equal(diff.diff.nodeStatus[command.id], 'changed', `${label} must use the real edited model`);
      assert.equal(Object.hasOwn(diff, 'mocks'), false, `${label} session response supplied an image table`);
      await checkDiff(page, scratch, view);
      assert.deepEqual(await knownReads(readTrace), readsBeforeDiff, `${label} must not read a mock after the model changed`);
      observed.push({ view: label, readerOpens: 0, frames: 0, embedded: 0 });
    }
    await context.close();
    await current.close();
    git('add', slice);
    git('commit', '-qm', 'Add a cart identifier');
    const gitDiff = serve(cli, ['diff', base, 'HEAD']);
    const historical = await gitDiff.ready;
    const { page: diffPage, context: diffContext } = await pageFor(historical);
    await checkDiff(diffPage, scratch, 'git-ref');
    assert.equal((await json(historical, '/api/diff')).nodeStatus[command.id], 'changed');
    const gitReads = (await readFile(gitTrace, 'utf8')).split('\n').flatMap((line) => line.match(/built-in: git show (.*)$/)?.[1] ?? []);
    assert.ok(gitReads.some((command) => command.endsWith(`:${slice}`)), 'Git read the comparison model document');
    assert.equal(gitReads.some((command) => command.endsWith(`:event-model/mocks/${reference}`)), false, 'Git-ref Diff did not open the image blob');
    assert.deepEqual(await knownReads(readTrace), readsBeforeDiff, 'Git-ref Diff did not start a reader');
    observed.push({ view: 'Git-ref Diff', imageBlobs: 0, readerOpens: 0, frames: 0, embedded: 0 });
    await diffContext.close();
    await gitDiff.close();

    await rename(directory, join(scratch, 'former-mocks'));
    const { page: offline, context: offlineContext } = await pageFor({ url: pathToFileURL(saved.file).href }, true);
    await selectCart(offline);
    await offline.getByRole('complementary', { name: 'Node details' }).locator('.screen-mock img').waitFor();
    assert.equal(await images(offline), 2);
    assert.deepEqual(outgoing, [], 'no external HTTP request was attempted by the journey');
    assert.deepEqual(await knownReads(readTrace), readsBeforeDiff, 'offline reopen did not start the reader');
    observed.push({ view: 'offline Current', decoded: 2, readerOpens: 0, outbound: 0, serverStopped: true, originalLocationRemoved: true });
    await capture(offline, 'offline-current');
    await offlineContext.close();
    if (evidence) {
      const trace = await readFile(readTrace, 'utf8');
      await writeFile(join(evidence, 'observation.json'), JSON.stringify({ observed, standardOpens, gitReads, opens: trace.trim().replaceAll(scratch, '[fixture]').split('\n') }, null, 2));
    }
  } finally {
    const results = await Promise.allSettled([browser?.close(), ...servers.map((server) => server.close())]);
    await rm(scratch, { recursive: true, force: true });
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
});
