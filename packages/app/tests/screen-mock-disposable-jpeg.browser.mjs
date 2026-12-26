import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';

const cli = fileURLToPath(new URL('../../cli/', import.meta.url));
const source = fileURLToPath(new URL('./fixtures/screen-mock-disposable-jpeg-source.mjs', import.meta.url));
const { build } = createRequire(join(cli, 'package.json'))('esbuild');
const evidence = process.env.EMVIZ_EVIDENCE_DIR;
const prepareOnly = process.env.EMVIZ_DISPOSABLE_JPEG_PREPARE === '1';
const slice = 'event-model/features/cart/cart.slice.yaml';
const viewport = { width: 1440, height: 900 };

async function generateJpeg(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 168;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#eef4ff';
      ctx.fillRect(0, 0, 320, 168);
      ctx.fillStyle = '#172845';
      ctx.font = '24px sans-serif';
      ctx.fillText('Shopping cart', 24, 49);
      ctx.font = '17px sans-serif';
      ctx.fillText('Coffee beans × 1', 24, 86);
      return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
    });
  } finally {
    await page.close();
  }
}

async function buildFixture(scratch, fixture) {
  execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror', '-O2', '-static', '-o', fixture.reader,
    join(cli, 'native/screen-mock-local.c')], { timeout: 10_000 });
  const entry = join(scratch, 'index.mjs');
  await build({
    entryPoints: [join(cli, 'src/index.ts')], outfile: entry, bundle: true, platform: 'node', format: 'esm', target: 'node20',
    define: { __EMVIZ_DISPOSABLE_JPEG__: JSON.stringify(fixture), __EMVIZ_SCREEN_MOCK_FIXTURE__: 'undefined' },
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    plugins: [{ name: 'disposable-jpeg-source', setup(builder) {
      builder.onResolve({ filter: /^\.\/screenMockSource\.js$/ }, () => ({ path: source }));
    }}],
  });
  await cp(join(cli, 'dist/app'), join(scratch, 'app'), { recursive: true });
  return entry;
}

async function seed(project) {
  for (const [name, text] of [
    ['.event-modeling/config.yaml', 'paths:\n  features_dir: event-model/features\n'],
    ['event-model/events.yaml', 'events:\n  CartUpdated:\n    fields: "items: string[]"\n'],
    ['event-model/stories/checkout.yaml', `name: Checkout\nslices: [${slice}]\n`],
    [slice, `slice: Update the shopping cart
screen:
  type: user
  name: Cart
  mock: cart.jpg
  executes: [UpdateCart]
commands:
  - name: UpdateCart
    fields: "items: string[]"
    produces: [CartUpdated]
`],
  ]) {
    const file = join(project, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

function serve(entry, project, scratch, home) {
  const child = spawn(process.execPath, [entry, 'serve', project, '--host', '127.0.0.1'], {
    cwd: project, env: { PATH: process.env.PATH, HOME: home, TMPDIR: scratch,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  let output = '';
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => {
      output += chunk;
      const url = output.match(/Local:[ \t]+(http:\/\/127\.0\.0\.1:\d+\/[^\s]+)\r?\n/)?.[1];
      if (url) resolve(url);
    });
    void closed.then(() => reject(new Error('The isolated CLI exited before printing its loopback URL')), reject);
    const deadline = AbortSignal.timeout(8000);
    deadline.addEventListener('abort', () => reject(deadline.reason), { once: true });
  });
  let stopped = false;
  return { ready, async close() {
    if (stopped) return;
    stopped = true;
    child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null], 'the owned CLI must exit before the download is reopened');
  } };
}

async function display(page, base64) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill('Cart');
  await page.getByRole('button', { name: 'Cart screen', exact: true }).click();
  const mock = '.screen-mock img';
  for (const region of [page.locator('.react-flow'), page.getByRole('complementary', { name: 'Node details' })]) {
    const image = region.locator(mock);
    await image.waitFor({ timeout: 5000 });
    assert.deepEqual(await image.evaluate(async node => {
      await node.decode();
      return [node.naturalWidth, node.naturalHeight];
    }), [320, 168]);
    assert.ok(await image.getAttribute('src') === `data:image/jpeg;base64,${base64}`, 'the visible image matches the generated JPEG');
  }
  assert.equal(await page.locator(mock).count(), 2);
}

async function inspectOpens(fixture, scratch) {
  const opens = (await readFile(fixture.trace, 'utf8')).trim().split('\n');
  assert.ok(opens.length >= 3 && opens.length % 3 === 0, 'the reader must open only the fixture and its procfs descriptor directory');
  const opened = line => /\) = (\d+)<([^>]+)>$/.exec(line);
  for (let i = 0; i < opens.length; i += 3) {
    const [lookup, dir, reopen] = opens.slice(i, i + 3);
    assert.ok(lookup.startsWith(`openat2(3<${fixture.mocks}>, "cart.jpg", `),
      'the reader selects the fixture through the approved directory descriptor');
    assert.ok(/flags=([^,}]+)/.exec(lookup)?.[1].split('|').includes('O_PATH'), 'select an inode without reading it');
    assert.deepEqual(new Set(/resolve=([^,}]+)/.exec(lookup)?.[1].split('|')),
      new Set(['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV']));
    const selected = opened(lookup);
    assert.equal(selected?.[2], join(fixture.mocks, 'cart.jpg'));
    assert.match(dir, /^(?:open\(|openat\(AT_FDCWD(?:<[^>]+>)?, )"\/proc\/self\/fd", /);
    const proc = opened(dir);
    assert.match(proc?.[2] ?? '', /^\/proc\/\d+\/fd$/);
    assert.ok(reopen.startsWith(`openat(${proc[1]}<${proc[2]}>, "${selected[1]}", `), 'only reopen the selected inode');
    assert.equal(opened(reopen)?.[2], selected[2]);
  }
  return opens.map(line => line.replaceAll(scratch, '[fixture]').replace(/\/proc\/\d+\/fd/g, '/proc/[reader]/fd'));
}

test(prepareOnly ? 'prepare the isolated JPEG CLI without writing or reading an image file' :
  'the isolated CLI opens its single generated JPEG and restores it from the saved Current view', { timeout: 45_000 }, async () => {
  assert.equal(process.platform, 'linux');
  const scratch = await mkdtemp(join(await realpath(process.env.EMVIZ_TEMP_DIR ?? tmpdir()), 'emviz-disposable-jpeg-'));
  const project = join(scratch, 'Checkout');
  const mocks = join(project, 'event-model/mocks');
  const file = join(mocks, 'cart.jpg');
  const home = join(scratch, 'home');
  let browser;
  let server;
  try {
    browser = await chromium.launch();
    const base64 = await generateJpeg(browser);
    const bytes = Buffer.from(base64, 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const fixture = { project, mocks, sha256, reader: join(scratch, 'reader'), trace: join(scratch, 'reader.trace') };
    const entry = await buildFixture(scratch, fixture);
    if (prepareOnly) return;

    if (evidence) await mkdir(evidence, { recursive: true });
    await mkdir(home);
    await seed(project);
    await mkdir(mocks);
    await writeFile(file, bytes, { flag: 'wx' });
    server = serve(entry, project, scratch, home);
    const url = new URL(await server.ready);
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    assert.ok(token, 'use the private CLI URL exactly as printed');
    const outbound = [];
    async function openPage(href, offline) {
      const page = await browser.newPage({ viewport, colorScheme: 'light', acceptDownloads: true, offline, serviceWorkers: 'block' });
      await page.route(/^https?:/, route => {
        const origin = new URL(route.request().url()).origin;
        if (!offline && origin === url.origin) return route.continue();
        outbound.push(origin);
        return route.abort('blockedbyclient');
      });
      await page.goto(href);
      await display(page, base64);
      return page;
    }

    const current = await openPage(url.href, false);
    if (evidence) await current.screenshot({ path: join(evidence, 'current.png'), animations: 'disabled' });
    await current.getByRole('button', { name: 'Open menu', exact: true }).click();
    const download = current.waitForEvent('download');
    await current.getByRole('menuitem', { name: /Export/ }).click();
    const saved = join(scratch, 'current.html');
    await (await download).saveAs(saved);
    const html = await readFile(saved, 'utf8');
    const copies = html.split(base64).length - 1;
    assert.equal(copies, 1, 'the entire HTML contains one copy of the JPEG');
    assert.ok(!html.includes(scratch) && !html.includes(token), 'the export must not contain the host path or token');
    await current.context().close();
    await server.close();
    const opens = await inspectOpens(fixture, scratch);
    await rm(file);
    await assert.rejects(stat(file), { code: 'ENOENT' });
    const offline = await openPage(pathToFileURL(saved).href, true);
    if (evidence) await offline.screenshot({ path: join(evidence, 'offline.png'), animations: 'disabled' });
    await offline.context().close();
    assert.deepEqual(outbound, []);
    if (evidence) await writeFile(join(evidence, 'observation.json'), JSON.stringify({
      image: 'Checkout/event-model/mocks/cart.jpg', bytes: bytes.length, sha256, opens, currentFrames: 2,
      copies, serverStopped: true, sourceRemoved: true, offlineFrames: 2, outbound,
    }, null, 2) + '\n');
  } finally {
    try { await server?.close(); }
    finally {
      try { await browser?.close(); }
      finally { await rm(scratch, { recursive: true }); }
    }
  }
});
