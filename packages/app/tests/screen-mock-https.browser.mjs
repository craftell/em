// Intent: a Screen Mock may name a public HTTPS image, shown in Current and kept in the saved HTML,
// without ever reaching an internal address. The journey runs in its own network namespace, so a
// public address can be served locally and nothing leaves this computer.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const isolated = 'EMVIZ_ISOLATED_NETWORK';
const unshare = ['--user', '--map-root-user', '--net', '--mount'];

if (!process.env[isolated]) {
  const unavailable = process.platform !== 'linux' || spawnSync('unshare', [...unshare, 'true']).status !== 0;
  test('public HTTPS Screen Mock journey', { skip: unavailable && 'needs Linux user and network namespaces' }, () => {
    const run = spawnSync('unshare', [...unshare, process.execPath, '--test', fileURLToPath(import.meta.url)],
      { env: { ...process.env, [isolated]: '1', NODE_TEST_CONTEXT: undefined }, stdio: 'inherit' });
    assert.equal(run.status, 0);
  });
} else {
  journey();
}

function journey() {
  const cli = fileURLToPath(new URL('../../cli/dist/index.js', import.meta.url));
  const output = process.env.EMVIZ_EVIDENCE_DIR;
  const publicAddress = '8.8.8.8';
  const internalAddress = '10.0.0.5';
  const host = 'images.example.test';
  const internalHost = 'internal.example.test';
  const viewport = { width: 1440, height: 900 };
  const svg = body => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168" viewBox="0 0 320 168">${body}</svg>`);
  const card = svg('<rect width="320" height="168" fill="#e0edff"/><rect x="12" y="12" width="296" height="144" rx="8" fill="white"/>' +
    '<text x="24" y="52" font-size="22" fill="#142949">Payment</text><rect x="24" y="108" width="272" height="32" rx="5" fill="#265bd7"/>' +
    '<text x="140" y="130" font-size="16" fill="white">Pay</text>');
  // Screen name, URL, and the reason Details must give when there is no image.
  const screens = [
    ['Cart', `https://${host}/cart.png?signature=private-signature`],
    ['Shipping', `https://${host}/shipping.jpg`],
    ['Payment', `https://${host}/payment.svg`],
    ['Intranet', `https://${internalHost}/wiki.png`, 'The URL does not lead to a public address'],
    ['Metadata', 'https://169.254.169.254/latest.png', 'The URL does not lead to a public address'],
    ['Moved', `https://${host}/moved.png`, 'The URL redirects. Use the final image URL'],
    ['Script', `https://${host}/script.svg`, 'Invalid image'],
    ['Missing', `https://${host}/missing.png`, 'The image could not be downloaded']
  ];
  // A folder image beside the downloads, so that both flags are used in one model.
  screens.push(['Receipt', 'receipt.svg']);
  const receipt = svg('<rect width="320" height="168" fill="#e8f5ef"/><text x="24" y="52" font-size="22" fill="#143531">Receipt</text>');
  const shown = screens.filter(([, , reason]) => !reason);

  // Chromium encodes the raster fixtures, so the viewer decodes real PNG and JPEG files.
  async function raster(page, type, title, color) {
    const url = await page.evaluate(([type, title, color]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 168 });
      const paint = canvas.getContext('2d');
      paint.fillStyle = color;
      paint.fillRect(0, 0, 320, 168);
      paint.fillStyle = 'white';
      paint.fillRect(12, 12, 296, 144);
      paint.fillStyle = '#142949';
      paint.font = '22px sans-serif';
      paint.fillText(title, 24, 52);
      paint.fillStyle = color;
      paint.fillRect(24, 108, 272, 32);
      return canvas.toDataURL(type, 0.9);
    }, [type, title, color]);
    return Buffer.from(url.split(',')[1], 'base64');
  }

  async function project(root) {
    const files = {
      '.event-modeling/config.yaml': 'paths:\n  features_dir: event-model/features\n',
      'event-model/events.yaml': `events:\n${screens.map(([name]) => `  ${name}Saved: {}\n`).join('')}`
    };
    for (const [name, url] of screens) {
      files[`event-model/features/${name.toLowerCase()}.slice.yaml`] = `slice: ${name}\nscreen:\n  type: user\n  name: ${name}\n` +
        `  mock: ${url}\n  executes: [Save${name}]\ncommands:\n  - name: Save${name}\n    produces: [${name}Saved]\n`;
    }
    // One story keeps the slices side by side on the canvas.
    files['event-model/features/shop.feature.yaml'] = 'kind: feature\nid: shop\nschema_version: 1\nname: Shop\nstories:\n' +
      `  - id: checkout\n    name: Checkout\n    slices: [${screens.map(([name]) => `event-model/features/${name.toLowerCase()}.slice.yaml`).join(', ')}]\n`;
    files['event-model/mocks/receipt.svg'] = receipt;
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), content);
    }
  }

  async function serve(projectRoot, certificate, flags) {
    const child = spawn(process.execPath, [cli, 'serve', projectRoot, ...flags],
      { env: { PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: certificate }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let log = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk; });
    const exited = once(child, 'exit');
    const [ready] = await Promise.race([once(child, 'message'),
      exited.then(() => { throw new Error(`emviz serve exited: ${log}`); })]);
    return { ready, async stop() { child.kill('SIGTERM'); await exited; } };
  }

  async function view(browser, url, outside) {
    const context = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers: 'block' });
    await context.route(/^https?:/, route => {
      if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
      outside.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    await page.goto(url);
    await page.locator('.react-flow__node:has(.em-node-screen)').first().waitFor();
    return { page, context };
  }

  async function select(page, name) {
    await page.getByRole('textbox', { name: 'Search event model' }).fill(name);
    await page.locator('.search-results').getByRole('button', { name: new RegExp(`${name} screen`) }).first().click();
    await page.getByRole('complementary', { name: 'Node details' }).getByRole('heading', { name, exact: true }).waitFor();
  }

  async function decoded(page, selector) {
    const images = await page.locator(selector).all();
    for (const image of images) await image.evaluate(element => element.decode());
    return images.length;
  }

  const capture = async (page, name) => { if (output) await page.screenshot({ path: join(output, `${name}.png`) }); };
  const focus = async page => {
    await page.getByRole('button', { name: 'Focus selected node' }).click();
    // The canvas eases to the node; a picture taken during the move is blurred.
    await page.waitForTimeout(800);
  };
  const reference = page => page.locator('#inspector-details .screen-mock-reference');

  test('public HTTPS Screen Mocks are shown, saved and refused as declared', { timeout: 90_000 }, async t => {
    const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'mock-https-'));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    if (output) await mkdir(output, { recursive: true });

    execFileSync('ip', ['link', 'set', 'lo', 'up']);
    for (const address of [publicAddress, internalAddress]) execFileSync('ip', ['addr', 'add', `${address}/32`, 'dev', 'lo']);
    const hosts = join(scratch, 'hosts');
    await writeFile(hosts, `127.0.0.1 localhost\n${publicAddress} ${host}\n${internalAddress} ${internalHost}\n`);
    execFileSync('mount', ['--bind', hosts, '/etc/hosts']);

    const key = join(scratch, 'key.pem'), certificate = join(scratch, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${host}`,
      '-addext', `subjectAltName=DNS:${host},DNS:${internalHost}`, '-keyout', key, '-out', certificate], { stdio: 'ignore' });

    const browser = await chromium.launch();
    t.after(() => browser.close());
    const painter = await browser.newPage();
    const images = {
      '/cart.png?signature=private-signature': ['image/png', await raster(painter, 'image/png', 'Cart', '#1f7a5a')],
      '/shipping.jpg': ['image/jpeg', await raster(painter, 'image/jpeg', 'Shipping', '#9a4d00')],
      '/payment.svg': ['image/svg+xml', card],
      '/script.svg': ['image/svg+xml', svg('<script>alert(1)</script>')]
    };
    await painter.close();

    const requested = [], internal = [];
    const tls = { key: await readFile(key), cert: await readFile(certificate) };
    const listen = async (address, record, respond) => {
      const server = createServer(tls, respond);
      server.on('connection', () => record.push(address));
      server.listen(443, address);
      await once(server, 'listening');
      t.after(() => { server.closeAllConnections(); server.close(); });
    };
    const connections = [];
    await listen(publicAddress, connections, (request, response) => {
      requested.push(request.url);
      const image = images[request.url];
      if (image) response.writeHead(200, { 'content-type': image[0] }).end(image[1]);
      else if (request.url === '/moved.png') response.writeHead(302, { location: `https://${host}/cart.png` }).end();
      else response.writeHead(404).end();
    });
    await listen(internalAddress, internal, (request, response) => response.writeHead(200).end(images['/shipping.jpg'][1]));

    const root = join(scratch, 'shop');
    await project(root);
    const outside = [];
    const observations = {};

    await t.test('without the flag nothing is downloaded', async () => {
      const server = await serve(root, certificate, []);
      const { page, context } = await view(browser, server.ready.viewerUrl, outside);
      try {
        await select(page, 'Cart');
        assert.equal(await page.locator('.screen-mock').count(), 0);
        await capture(page, 'https-without-flag');
        assert.deepEqual(requested, []);
      } finally { await context.close(); await server.stop(); }
    });

    await t.test('with the flag Current shows, saves and explains each declaration', async () => {
      const server = await serve(root, certificate, ['--screen-mock-https', '--screen-mock-dir', join(root, 'event-model', 'mocks')]);
      const { page, context } = await view(browser, server.ready.viewerUrl, outside);
      try {
        await page.locator('.react-flow__node .screen-mock img').nth(shown.length - 1).waitFor();
        await select(page, 'Cart');
        for (const [name, , reason] of screens) {
          await select(page, name);
          const panel = page.locator('#inspector-details .screen-mock');
          if (reason) await reference(page).getByText(reason).waitFor();
          else await panel.locator('img').waitFor();
          assert.equal(await panel.locator('img').count(), reason ? 0 : 1, name);
          if (name === 'Intranet' && output) {
            await focus(page);
            await capture(page, 'https-refused-internal');
          }
        }
        assert.equal(await decoded(page, '.react-flow__node .screen-mock img'), shown.length);
        await select(page, 'Shipping');
        assert.equal(await decoded(page, '#inspector-details .screen-mock img'), 1);
        if (output) await focus(page);
        await capture(page, 'https-current');

        for (const url of ['/api/model', `/api/session?view=current`]) {
          const body = await page.evaluate(async ([url, token]) => (await fetch(url, { headers: { 'x-emviz-token': token } })).text(),
            [url, server.ready.token]);
          assert.ok(!body.includes(host) && !body.includes('private-signature'), `${url} withholds the image URL`);
        }

        await page.getByRole('button', { name: 'Open menu', exact: true }).click();
        const download = page.waitForEvent('download');
        await page.getByRole('menuitem', { name: /Export/ }).click();
        const file = join(scratch, 'export.html');
        await (await download).saveAs(file);
        const saved = await readFile(file, 'utf8');
        for (const [path, [, bytes]] of Object.entries(images)) {
          assert.equal(saved.includes(bytes.toString('base64')), path !== '/script.svg', `saved HTML and ${path}`);
        }
        assert.ok(saved.includes(receipt.toString('base64')), 'saved HTML and the folder image');
        assert.ok(!saved.includes(host) && !saved.includes('private-signature'), 'saved HTML withholds the image URL');
        assert.ok(!saved.includes(root), 'saved HTML withholds the folder path');

        const offline = await browser.newContext({ viewport, offline: true, serviceWorkers: 'block' });
        try {
          await offline.route(/^https?:/, route => { outside.push(route.request().url()); return route.abort('blockedbyclient'); });
          const reopened = await offline.newPage();
          await reopened.goto(pathToFileURL(file).href);
          await select(reopened, 'Cart');
          assert.equal(await decoded(reopened, '.react-flow__node .screen-mock img'), shown.length);
          await capture(reopened, 'https-saved-offline');
        } finally { await offline.close(); }

        const before = requested.length;
        await page.getByRole('tab', { name: 'Agent', exact: true }).click();
        await page.getByRole('button', { name: 'Session diff', exact: true }).click();
        await page.locator('.diff-panel').waitFor();
        await page.getByRole('tab', { name: 'Details', exact: true }).click();
        await select(page, 'Cart');
        assert.equal(await page.locator('.screen-mock').count(), 0, 'Session diff shows no mock');
        assert.equal(requested.length, before);
        observations.requests = [...requested].sort();
      } finally { await context.close(); await server.stop(); }
    });

    // Each image once; the redirect target and the missing image are asked for once within the retry wait.
    assert.deepEqual(observations.requests, ['/cart.png?signature=private-signature', '/missing.png', '/moved.png',
      '/payment.svg', '/script.svg', '/shipping.jpg']);
    assert.deepEqual(internal, [], 'the internal server received no connection');
    assert.deepEqual(outside, [], 'the browser requested nothing but the local server');
    if (output) await writeFile(join(output, 'screen-mock-https.json'), JSON.stringify({ ...observations, internalConnections: internal.length, browserOutside: outside.length }, null, 2) + '\n');
  });
}
