// Observes `serve --host` with Screen Mocks on a real address. Linux only: it reads `ss` and `strace`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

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

async function current(url) {
  const response = await fetch(`${url.origin}/api/session?view=current`, { headers: { 'X-Emviz-Token': tokenOf(url) } });
  assert.equal(response.status, 200);
  const text = await response.text();
  const { project, mocks } = JSON.parse(text);
  const screens = project.nodes.filter(node => node.type === 'screen' && mocks.bindings[node.id])
    .map(node => ({ label: node.label, entry: mocks.entries[mocks.bindings[node.id]] }));
  return { text, screens };
}

async function refusesWithoutToken(url) {
  const token = tokenOf(url);
  const sameLength = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  const routes = ['/api', '/api/model', '/api/validation', '/api/session?view=current', '/api/session?view=session',
    '/api/session?view=turn', '/api/consultation', '/api/feedback/poll', '/api/feedback/close'];
  let refused = 0;
  for (const route of routes) for (const method of ['GET', 'POST']) for (const sent of [undefined, 'wrong', sameLength]) {
    const response = await fetch(url.origin + route, { method, headers: sent ? { 'X-Emviz-Token': sent } : {} });
    assert.equal(response.status, 403, `${method} ${route}`);
    assert.deepEqual(Object.keys(await response.json()), ['error']);
    refused++;
  }
  return refused;
}

async function shown(page, screens) {
  let loaded = 0;
  for (const { label } of screens) {
    await page.getByRole('textbox', { name: 'Search event model' }).fill(label);
    await page.getByRole('button', { name: `${label} screen`, exact: true }).first().click();
    const picture = page.getByRole('complementary', { name: 'Node details' }).locator('.screen-mock img');
    await picture.waitFor({ state: 'visible' });
    assert.ok(await picture.evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }), label);
    loaded++;
  }
  await page.getByRole('textbox', { name: 'Search event model' }).fill('');
  return loaded;
}

async function open(url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.locator('.react-flow__node').first().waitFor();
  return { page, errors };
}

async function yamlFiles(dir) {
  return (await readdir(dir, { recursive: true })).filter(name => name.endsWith('.yaml')).map(name => join(dir, name));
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
  const table = await current(remote);
  assert.ok(table.screens.length > 0, 'the model declares no Screen Mock');
  assert.deepEqual(table.screens.filter(screen => screen.entry.status !== 'ready').map(screen => screen.label), []);
  observations.refusedWithoutToken = await refusesWithoutToken(remote);
  const { page, errors } = await open(remote);
  observations.images = { declared: table.screens.length, loaded: await shown(page, table.screens), pageErrors: errors };
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(evidence, 'remote.png'), animations: 'disabled' });

  const { label } = table.screens[0];
  let edited;
  for (const file of await yamlFiles(join(project, 'event-model'))) {
    const text = await readFile(file, 'utf8');
    const next = text.replace(`name: ${label}`, `name: ${label} reloaded`);
    if (next !== text) { await writeFile(file, next); edited = file; break; }
  }
  assert.ok(edited, `no YAML file names ${label}`);
  await page.getByText(`${label} reloaded`, { exact: true }).first().waitFor({ timeout: 20000 });
  observations.reload = 'the open page showed the edited name';
  await page.screenshot({ path: join(evidence, 'remote-reloaded.png'), animations: 'disabled' });
  await page.close();
  await stop();

  const local = await start(project, ['--screen-mock-dir', folder]);
  assert.equal(local.hostname, '127.0.0.1');
  assert.deepEqual(listening(local.port), ['127.0.0.1']);
  observations.withoutHost = { listening: listening(local.port), refused: await refusesWithoutToken(local),
    ready: (await current(local)).screens.filter(screen => screen.entry.status === 'ready').length };
  assert.equal(observations.withoutHost.ready, table.screens.length);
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
  const answer = await current(fenced);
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
      const { screens } = await current(httpsOnly);
      const view = await open(httpsOnly);
      const loaded = await shown(view.page, screens);
      await view.page.close();
      return loaded;
    })() };
    await stop();
    await write(web, { ...fixture({ Web: publicImage, File: 'file.png' }), 'event-model/mocks/file.png': image });
    const both = await start(web, ['--screen-mock-https', '--screen-mock-dir', join(web, 'event-model/mocks'), '--host', host]);
    const { screens } = await current(both);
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
} finally {
  await stop();
  await browser?.close();
  await writeFile(join(evidence, 'observation.json'), `${JSON.stringify(observations, null, 2)}\n`);
  await rm(scratch, { recursive: true, force: true });
}
