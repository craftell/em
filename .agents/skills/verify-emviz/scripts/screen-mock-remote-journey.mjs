// Observes `serve --host` with Screen Mocks on a real address. Linux only: it reads `ss` and `strace`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const { parse } = createRequire(new URL('../../../../packages/parser/package.json', import.meta.url))('yaml');

const [bin, model, mockDir, host, evidence] = process.argv.slice(2);
if (![bin, model, mockDir, host, evidence].every(Boolean) || process.platform !== 'linux') {
  throw new Error('Usage: screen-mock-remote-journey.mjs <cli dist/index.js> <project> <mock dir in project> <host IP> <evidence dir>');
}
const publicImage = process.env.PUBLIC_IMAGE_URL;
const scratch = await mkdtemp(join(tmpdir(), 'emviz-remote-'));
const observations = { host };
let cli;
let browser;

async function start(project, flags, trace) {
  const target = [resolve(bin), 'serve', project, ...flags];
  const [command, ...argv] = trace
    ? ['strace', '-D', '-f', '-q', '-y', '-s', '0', '-e', 'trace=open,openat,openat2,read,pread64,readv', '-o', trace, process.execPath, ...target]
    : [process.execPath, ...target];
  cli = spawn(command, argv, { cwd: project, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('CLI startup timed out.')), 15000);
    cli.once('close', () => fail(new Error('CLI exited before its startup URL.')));
    cli.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      const offered = /(?:Local|Remote):[ \t]+(\S+)\r?\n/.exec(output)?.[1];
      if (offered) { clearTimeout(timer); done(new URL(offered)); }
    });
  });
}

async function stop() {
  if (!cli) return;
  const closed = once(cli, 'close');
  if (cli.exitCode === null) { cli.kill('SIGTERM'); await closed; }
  cli = undefined;
}

const listening = port => execFileSync('ss', ['-Hltn', `sport = :${port}`], { encoding: 'utf8' })
  .trim().split('\n').map(line => line.trim().split(/\s+/)[3].replace(/:\d+$/, ''));
const tokenOf = url => new URLSearchParams(url.hash.slice(1)).get('token');

// Regular files only, so a symlink in the copy cannot lead a read or a write outside it.
async function slices(project) {
  const root = await realpath(project);
  const found = [];
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.slice.yaml')) continue;
    const file = await realpath(join(entry.parentPath, entry.name));
    if (file.startsWith(root + sep)) found.push({ file, path: relative(root, file) });
  }
  return found;
}

// What the files declare, read apart from the server, so that an image the server drops is missed.
async function declared(project) {
  const screens = [];
  for (const slice of await slices(project)) {
    const { screen } = parse(await readFile(slice.file, 'utf8')) ?? {};
    if (screen?.mock !== undefined && screen.type !== 'system') screens.push({ ...slice, name: screen.name });
  }
  return screens;
}

const allReady = screens => screens.length > 0 && screens.every(screen => screen.entry.status === 'ready');
// A downloaded image stays unverified on the server, because the browser is what checks it.
const allSent = count => screens => screens.length === count && screens.every(screen => screen.entry.base64);

// The server answers without a table, or with images not yet checked, when preparation outlasts one request.
// The viewer then asks again each second, so this waits the same way and returns the last answer at its deadline.
async function current(url, settled = allReady) {
  for (const deadline = Date.now() + 90000; ;) {
    const response = await fetch(`${url.origin}/api/session?view=current`, { headers: { 'X-Emviz-Token': tokenOf(url) } });
    assert.equal(response.status, 200);
    const text = await response.text();
    const { project, mocks } = JSON.parse(text);
    const screens = project.nodes.filter(node => node.type === 'screen' && mocks?.bindings[node.id])
      .map(node => ({ id: node.id, label: node.label, path: node.sourcePath, entry: mocks.entries[mocks.bindings[node.id]] }));
    if (settled(screens) || Date.now() > deadline) return { text, screens };
    await delay(1000);
  }
}

// Each declared screen has exactly one bound node with a ready image, and there is no other.
function matched(inventory, screens) {
  assert.equal(screens.length, inventory.length, 'bound screens differ from the declared ones');
  return inventory.map(({ path, name }) => {
    const found = screens.filter(screen => screen.path === path && screen.label === name);
    assert.equal(found.length, 1, `${path}: ${name}`);
    assert.equal(found[0].entry.status, 'ready', `${name}: ${found[0].entry.reason}`);
    return found[0];
  });
}

const routes = ['/api', '/api/', '/api/unknown', '/api/model', '/api/validation', '/api/diff', '/api/session',
  '/api/session?view=current', '/api/session?view=current&images=omit', '/api/session?view=session', '/api/session?view=turn',
  '/api/consultation', '/api/consultation/agent/current',
  ...['agent/fail', 'agent/poll', 'agent/reply', 'apply', 'discard', 'example', 'message', 'retarget', 'save', 'start']
    .map(name => `/api/consultation/${name}`),
  ...['poll', 'request', 'batch', 'reply', 'stop', 'start', 'close'].map(name => `/api/feedback/${name}`)];

async function refusesWithoutToken(url, screens) {
  const token = tokenOf(url);
  const sameLength = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  const images = screens.map(screen => screen.entry.base64.slice(0, 120));
  let refused = 0;
  for (const route of routes) for (const method of ['GET', 'POST']) for (const sent of [undefined, 'wrong', sameLength]) {
    const response = await fetch(url.origin + route, { method, headers: sent ? { 'X-Emviz-Token': sent } : {} });
    const body = await response.text();
    assert.equal(response.status, 403, `${method} ${route}`);
    assert.ok(!body.includes(token), `${method} ${route} returned the Token`);
    assert.ok(!images.some(bytes => body.includes(bytes)), `${method} ${route} returned an image`);
    refused++;
  }
  return refused;
}

async function decoded(picture, label) {
  await picture.first().waitFor({ state: 'attached' });
  assert.ok(await picture.first().evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }), label);
}

// By node id, because two screens may share a name.
async function shown(page, screens) {
  let loaded = 0;
  for (const { id, label } of screens) {
    const node = page.locator(`.react-flow__node[data-id=${JSON.stringify(id)}]`);
    await decoded(node.locator('.screen-mock img'), `Canvas: ${label}`);
    await node.dispatchEvent('click');
    const details = page.getByRole('complementary', { name: 'Node details' });
    await details.getByText(label, { exact: true }).first().waitFor();
    await decoded(details.locator('.screen-mock img'), `Details: ${label}`);
    loaded++;
  }
  return loaded;
}

async function open(url, held) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (held) await page.route(image => image.pathname === '/api/session' && image.searchParams.get('view') === 'current' &&
    !image.searchParams.has('images'), async route => { await held; await route.continue().catch(() => {}); });
  await page.goto(url.href);
  await page.locator('.react-flow__node').first().waitFor();
  return { page, errors };
}

async function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
}

// One screen per declared Mock, so each entry of the image table has a screen to show it.
function fixture(mocks) {
  const names = Object.keys(mocks);
  return {
    '.event-modeling/config.yaml': 'paths:\n  event_model_dir: event-model\n  features_dir: event-model/features\n',
    'event-model/events.yaml': `events:\n${names.map(name => `  ${name}Done: {}`).join('\n')}\n`,
    ...Object.fromEntries(names.map(name => [`event-model/features/${name.toLowerCase()}.slice.yaml`,
      `slice: ${name}\nscreen: {type: user, name: ${name}Screen, mock: ${JSON.stringify(mocks[name])}}\ncommands: [{name: Do${name}, produces: [${name}Done]}]\n`])),
  };
}

try {
  await mkdir(evidence, { recursive: true });
  browser = await chromium.launch();

  const project = join(scratch, 'model');
  await cp(model, project, { recursive: true });
  const folder = join(project, mockDir);

  const remote = await start(project, ['--screen-mock-dir', folder, '--host', host]);
  assert.equal(remote.hostname, host);
  assert.deepEqual(listening(remote.port), [host.includes(':') ? `[${host}]` : host]);
  const inventory = await declared(project);
  assert.ok(inventory.length > 0, 'the model declares no Screen Mock');
  let screens = matched(inventory, (await current(remote)).screens);
  observations.refusedWithoutToken = await refusesWithoutToken(remote, screens);

  // The image download is held back while the model shows and then changes.
  let release;
  const { page, errors } = await open(remote, new Promise(done => { release = done; }));
  await page.getByRole('status', { name: 'Loading images' }).waitFor();
  assert.equal(await page.locator('.screen-mock img').count(), 0);
  const edited = inventory[0];
  const text = await readFile(edited.file, 'utf8');
  const renamed = text.replace(`name: ${edited.name}`, `name: ${edited.name} reloaded`);
  assert.notEqual(renamed, text, `${edited.path} does not name ${edited.name} as expected`);
  await writeFile(edited.file, renamed);
  edited.name = `${edited.name} reloaded`;
  await page.getByText(edited.name, { exact: true }).first().waitFor({ timeout: 20000 });
  observations.slowImages = 'the model showed and reloaded while the image download was held';
  await page.screenshot({ path: join(evidence, 'remote-loading.png'), animations: 'disabled' });
  release();
  await page.getByRole('status', { name: 'Loading images' }).waitFor({ state: 'detached' });
  screens = matched(inventory, (await current(remote)).screens);
  observations.images = { declared: inventory.length, loaded: await shown(page, screens), pageErrors: errors };
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(evidence, 'remote.png'), animations: 'disabled' });
  await page.close();
  await stop();

  const local = await start(project, ['--screen-mock-dir', folder]);
  assert.equal(local.hostname, '127.0.0.1');
  assert.deepEqual(listening(local.port), ['127.0.0.1']);
  const localScreens = matched(inventory, (await current(local)).screens);
  const localView = await open(local);
  observations.withoutHost = { listening: listening(local.port), refused: await refusesWithoutToken(local, localScreens),
    loaded: await shown(localView.page, localScreens), pageErrors: localView.errors };
  assert.deepEqual(localView.errors, []);
  await localView.page.close();
  await stop();

  const image = Buffer.from((await (async () => {
    const painter = await browser.newPage();
    const data = await painter.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 32;
      canvas.getContext('2d').fillRect(0, 0, 32, 32);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await painter.close();
    return data;
  })()), 'base64');
  // The bytes after the PNG end chunk tell an outside file from the inside one.
  const outsideBytes = Buffer.concat([image, Buffer.from('outside-the-folder')]);
  const guarded = join(scratch, 'guarded');
  const outside = join(scratch, 'outside');
  await write(guarded, fixture({ Inside: 'inside.png', Parent: '../parent-secret.png',
    Absolute: join(outside, 'absolute-secret.png'), Link: 'link.png' }));
  await write(guarded, { 'event-model/mocks/inside.png': image, 'event-model/parent-secret.png': outsideBytes });
  await write(outside, { 'absolute-secret.png': outsideBytes, 'linked-secret.png': outsideBytes });
  await symlink(join(outside, 'linked-secret.png'), join(guarded, 'event-model/mocks/link.png'));
  const trace = join(scratch, 'guarded.trace');
  const fenced = await start(guarded, ['--screen-mock-dir', join(guarded, 'event-model/mocks'), '--host', host], trace);
  const answer = await current(fenced, screens => screens.some(screen => screen.label === 'InsideScreen' && screen.entry.status === 'ready'));
  observations.outside = Object.fromEntries(answer.screens.map(screen => [screen.label, screen.entry.status]));
  // A parent path is not accepted as a declaration, so its screen has no entry at all.
  assert.deepEqual(observations.outside, { InsideScreen: 'ready', AbsoluteScreen: 'unavailable', LinkScreen: 'unavailable' });
  assert.equal(answer.text.includes(outsideBytes.toString('base64')), false);
  await stop();
  const calls = await readFile(trace, 'utf8');
  assert.match(calls, /read\w*\(\d+<[^>]*\/inside\.png>/, 'the trace must see the inside file being read');
  assert.doesNotMatch(calls, /read\w*\(\d+<[^>]*-secret\.png>/);
  observations.outsideReadsInTrace = 0;

  if (publicImage) {
    const web = join(scratch, 'web');
    await write(web, { ...fixture({ Web: publicImage }) });
    const httpsOnly = await start(web, ['--screen-mock-https', '--host', host]);
    observations.https = { alone: await (async () => {
      const { screens } = await current(httpsOnly, allSent(1));
      const view = await open(httpsOnly);
      await view.page.getByRole('status', { name: 'Loading images' }).waitFor({ state: 'detached' });
      const loaded = await shown(view.page, screens);
      await view.page.close();
      return loaded;
    })() };
    await stop();
    await write(web, { ...fixture({ Web: publicImage, File: 'file.png' }), 'event-model/mocks/file.png': image });
    const both = await start(web, ['--screen-mock-https', '--screen-mock-dir', join(web, 'event-model/mocks'), '--host', host]);
    const { screens } = await current(both, allSent(2));
    const view = await open(both);
    observations.https.withFolder = await shown(view.page, screens);
    await view.page.screenshot({ path: join(evidence, 'remote-https.png'), animations: 'disabled' });
    await view.page.close();
    await stop();
    assert.deepEqual(observations.https, { alone: 1, withFolder: 2 });
  } else {
    observations.https = 'not run: PUBLIC_IMAGE_URL is not set';
  }
  observations.result = 'passed';
  console.log(JSON.stringify(observations));
} catch (error) {
  // A failed navigation names the launch URL, whose fragment holds the Token.
  observations.result = 'failed';
  console.error(String(error?.stack).replace(/https?:\/\/\S+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, '[redacted]'));
  process.exitCode = 1;
} finally {
  await stop();
  await browser?.close();
  await writeFile(join(evidence, 'observation.json'), `${JSON.stringify(observations, null, 2)}\n`);
  await rm(scratch, { recursive: true, force: true });
}
