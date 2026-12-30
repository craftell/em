// Intent: a folder opened in Chromium shows its own Screen Mocks and keeps them in the saved HTML; other
// browsers show a reason. The saved HTML holds no Mock URL or absolute Mock path, as in one saved from serve.
// The browser accepts the same SVG files as the CLI.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';

const app = resolve(import.meta.dirname, '..');
const policy = resolve(app, '../cli/screen-mock/screen-mock-svg.py');
const evidence = process.env.EMVIZ_EVIDENCE_DIR;
const viewport = { width: 1440, height: 900 };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168" viewBox="0 0 320 168"><rect width="320" height="168" fill="#e0edff"/><text x="24" y="49" font-size="21" fill="#142949">Shopping cart</text></svg>';
const rejected = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const signedUrl = 'https://design.example/cart.png?signature=made-up';
const absolutePath = '/srv/design/cart.png';

const sliceYaml = (name, mock) => `# Agreed with design\nslice: ${name}\nscreen:\n  type: user\n  name: ${name}\n  mock: ${mock}\n`;

async function writeProject(root, browser) {
  const mocks = join(root, 'event-model/mocks');
  await mkdir(mocks, { recursive: true });
  await mkdir(join(root, 'event-model/features'), { recursive: true });
  await mkdir(join(root, 'event-model/stories'));
  await writeFile(join(root, 'event-model/events.yaml'), 'events: {}\n');
  const slices = [['Register', 'register.png'], ['Cart', 'cart.svg'], ['Confirm', 'confirm.jpg'],
    ['Script', 'script.svg'], ['Broken', 'broken.png'], ['Receipt', 'receipt.png'],
    ['Signed', signedUrl], ['Absolute', absolutePath]];
  await writeFile(join(root, 'event-model/stories/shop.yaml'),
    `name: Shop\nslices:\n${slices.map(([name]) => `  - event-model/features/${name.toLowerCase()}.slice.yaml\n`).join('')}`);
  for (const [name, mock] of slices) {
    await writeFile(join(root, `event-model/features/${name.toLowerCase()}.slice.yaml`),
      sliceYaml(name, mock));
  }
  const page = await browser.newPage({ viewport: { width: 320, height: 168 } });
  for (const [type, name, title] of [['png', 'register.png', 'Create account'], ['jpeg', 'confirm.jpg', 'Confirm order']]) {
    await page.setContent(`<body style="font:16px sans-serif;background:#e8eefc"><b>${title}</b>`);
    await page.screenshot({ path: join(mocks, name), type });
  }
  await page.close();
  await writeFile(join(mocks, 'cart.svg'), svg);
  await writeFile(join(mocks, 'script.svg'), rejected);
  // A PNG signature and trailer around bytes no decoder accepts.
  await writeFile(join(mocks, 'broken.png'), Buffer.from('89504e470d0a1a0a00000000000000000000000049454e44ae426082', 'hex'));
}

async function importProject(browser, url, project, { userAgent, prepare } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: 'light', acceptDownloads: true, userAgent });
  const page = await context.newPage();
  await prepare?.(page);
  await page.goto(url);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 5000 }),
    page.getByText('Import folder', { exact: true }).click()
  ]);
  await chooser.setFiles(project);
  await page.getByRole('textbox', { name: 'Search event model' }).waitFor({ timeout: 10000 });
  return { context, page };
}

async function openScreen(page, name) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill(name);
  await page.locator('.search-results').getByRole('button', { name: `${name} screen`, exact: true }).click();
  await page.getByRole('heading', { name, exact: true }).waitFor();
}

async function reasons(page) {
  const seen = {};
  for (const name of ['Register', 'Cart', 'Confirm', 'Script', 'Broken', 'Receipt', 'Signed']) {
    await openScreen(page, name);
    const block = page.locator('#inspector-details .screen-mock');
    const image = block.locator('img');
    if (await image.count()) {
      await image.evaluate((element) => element.decode());
      seen[name] = 'shown';
    } else seen[name] = (await block.locator('.screen-mock-reference span').innerText()).replace(/^\s*·\s*/, '');
    if (evidence && ['Cart', 'Receipt'].includes(name)) await page.screenshot({ path: join(evidence, `folder-${name.toLowerCase()}.png`) });
  }
  return seen;
}

async function save(page, scratch, label) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Export/ }).click();
  const file = join(scratch, `${label}.html`);
  await (await pending).saveAs(file);
  return { file, text: await readFile(file, 'utf8') };
}

test('an opened folder shows its Screen Mocks in Chromium and reasons elsewhere', { timeout: 90000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'emviz-folder-mocks-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const server = await preview({ root: app, preview: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => new Promise((done, fail) => server.httpServer.close((error) => error ? fail(error) : done())));
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  t.diagnostic(`Chromium ${browser.version()}`);
  if (evidence) await mkdir(evidence, { recursive: true });
  const project = join(scratch, 'shop');
  await writeProject(project, browser);
  const cart = Buffer.from(svg).toString('base64');
  const script = Buffer.from(rejected).toString('base64');

  await t.test('Chromium', async () => {
    const { context, page } = await importProject(browser, url, project);
    assert.deepEqual(await reasons(page), {
      Register: 'shown', Cart: 'shown', Confirm: 'shown', Script: 'Invalid image', Broken: 'Invalid image', Receipt: 'File not found',
      Signed: 'URL images need emviz serve --screen-mock-https'
    });
    const source = (from) => from.locator('#inspector-details pre').last();
    for (const [name, value] of [['Signed', signedUrl], ['Absolute', absolutePath]]) {
      await openScreen(page, name);
      assert.equal((await source(page).innerText()).trim(), sliceYaml(name, value).trim());
    }
    if (evidence) await page.screenshot({ path: join(evidence, 'folder-canvas.png') });
    const saved = await save(page, scratch, 'current');
    assert.equal(saved.text.split(cart).length - 1, 1);
    assert.ok(!saved.text.includes(script));
    for (const value of [signedUrl, absolutePath]) assert.equal(saved.text.split(value).length - 1, 0, `copies of ${value} in the saved HTML`);
    await context.close();
    await rm(join(project, 'event-model/mocks/cart.svg'));
    const offline = await browser.newContext({ viewport, offline: true });
    const reopened = await offline.newPage();
    await reopened.goto(pathToFileURL(saved.file).href);
    await reopened.locator('.react-flow__node .screen-mock img').first().waitFor();
    assert.equal(await reopened.locator('.react-flow__node .screen-mock img').count(), 3);
    if (evidence) await reopened.screenshot({ path: join(evidence, 'folder-saved-offline.png') });
    for (const [name, mock] of [['Signed', '<hidden>'], ['Absolute', '<hidden>'], ['Register', 'register.png']]) {
      await openScreen(reopened, name);
      assert.equal((await source(reopened).innerText()).trim(), sliceYaml(name, mock).trim());
    }
    if (evidence) await reopened.screenshot({ path: join(evidence, 'folder-saved-source.png') });
    await offline.close();
    await writeFile(join(project, 'event-model/mocks/cart.svg'), svg);
  });

  await t.test('images that take a minute to check', async () => {
    const { context, page } = await importProject(browser, url, project, { prepare: async (page) => {
      await page.clock.install();
      await page.addInitScript(() => {
        // README.md supports Chrome and Edge from 108, which lack this until 116.
        delete AbortSignal.any;
        const { createImageBitmap } = window;
        const checked = new Promise((resolve) => { window.finishChecks = resolve; });
        window.createImageBitmap = async (...image) => { await checked; return createImageBitmap(...image); };
      });
    } });
    const loading = page.getByRole('status', { name: 'Loading images' });
    await loading.waitFor({ timeout: 5000 });
    await page.clock.fastForward(60_000);
    assert.equal(await page.locator('.screen-mock img').count(), 0);
    if (evidence) await page.screenshot({ path: join(evidence, 'folder-loading.png') });
    await page.evaluate(() => window.finishChecks());
    await loading.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await page.locator('.react-flow__node .screen-mock img').count(), 3);
    await context.close();
  });

  await t.test('another browser', async () => {
    const { context, page } = await importProject(browser, url, project,
      { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0' });
    await page.getByRole('textbox', { name: 'Search event model' }).fill('Cart');
    await page.locator('.search-results').getByRole('button', { name: 'Cart screen', exact: true }).click();
    await page.locator('#inspector-details .screen-mock').getByText('Images from an imported folder are shown only in Chrome and Edge').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('.screen-mock img').count(), 0);
    if (evidence) await page.screenshot({ path: join(evidence, 'folder-another-browser.png') });
    assert.ok(!(await save(page, scratch, 'another-browser')).text.includes(cart));
    await context.close();
  });
});

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generatedSvg(random) {
  const pick = (values) => values[Math.floor(random() * values.length)];
  // Mostly accepted pieces, so that a single refused piece decides many of the cases.
  const some = (good, bad) => random() < 0.96 ? pick(good) : pick(bad);
  const attribute = () => some(
    ['fill="red"', 'fill="#e0edff"', 'fill="url(#a)"', 'stroke="rgb(0, 0, 0)"', 'id="a"', 'width="10"', 'd="M0 0 L1 1z"',
      'transform="translate(1, 2)"', 'clip-path="url(#a)"', 'clip-path="none"', 'x="&#49;"', 'points="1,1\n2,2"'],
    ['onload="x()"', 'style="fill:red"', 'href="#a"', 'xml:space="preserve"', 'xml:lang="en"', 'class="a"', 'fill="url(https://x.invalid/a)"',
      'fill="url(#a) red"', 'width="1e&#x3000;"', 'width="1&#xA0;"', 'id="1a"', 'id="a b"', 'clip-path="red"', 'fill=""',
      'xmlns:x="http://www.w3.org/1999/xlink" x:href="#a"', 'width="calc"', 'width="1;2"']);
  const element = (depth) => {
    const tag = some(['rect', 'g', 'path', 'circle', 'text', 'defs', 'linearGradient', 'stop', 'clipPath', 'title', 'svg'],
      ['script', 'image', 'use', 'style', 'foreignObject', 'a', 'animate', 'parsererror', 'RECT']);
    const attributes = [...new Set(Array.from({ length: Math.floor(random() * 3) }, attribute))]
      .filter((value, index, all) => all.findIndex((other) => other.split('=')[0] === value.split('=')[0]) === index);
    const children = depth < 3 ? Array.from({ length: Math.floor(random() * 3) }, () => element(depth + 1)).join('') : '';
    const extra = random() < 0.95 ? '' : pick(['<!-- note -->', '<![CDATA[x]]>', 'text &amp; more', '<?pi x?>', '&undefined;', '<x:y xmlns:x="urn:x"/>', '<rect xmlns="urn:x"/>', '<broken>']);
    return `<${tag} ${attributes.join(' ')}>${extra}${children}</${tag}>`;
  };
  const declaration = random() < 0.8 ? '' : some(['<?xml version="1.0"?>', '<?xml version="1.0" encoding="UTF-8"?>', "<?xml version='1.0' encoding='utf-8' standalone='yes'?>"],
    ['<?xml version="1.1"?>', '<?xml version="1.0" encoding="latin1"?>', '<?xml encoding="utf-8"?>', ' <?xml version="1.0"?>', '<?xml-stylesheet href="a.css"?>']);
  const before = random() < 0.95 ? '' : pick(['<!DOCTYPE svg>', '<!DOCTYPE svg [<!ENTITY a "b">]>', '<!-- c -->', '<?pi?>', 'x']);
  const root = some(['<svg xmlns="http://www.w3.org/2000/svg">'],
    ['<svg>', '<svg xmlns="urn:x">', '<g xmlns="http://www.w3.org/2000/svg">', '<s:svg xmlns:s="urn:x">']);
  const close = `</${root.slice(1).split(/[ >]/)[0]}>`;
  const deep = random() < 0.04 ? 45 + Math.floor(random() * 5) : 0;
  const text = `${declaration}${before}${root}${'<g>'.repeat(deep)}${element(1)}${'</g>'.repeat(deep)}${close}${random() < 0.97 ? '' : pick(['x', '<svg/>', '<!-- c -->', '<?pi?>'])}`;
  const bytes = Buffer.from(text);
  const damage = random();
  if (damage < 0.01) return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]);
  if (damage < 0.02) return bytes.subarray(0, bytes.length - 3);
  if (damage < 0.03) return Buffer.concat([bytes, Buffer.from([0xff])]);
  if (damage < 0.035) return Buffer.from(`\ufeff${text}`, 'utf16le');
  return bytes;
}

async function sourcePage(t) {
  const server = await createServer({ root: app, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/@vite/client`);
  return { browser, page };
}

test('the browser and the CLI accept the same SVG files', { timeout: 90000 }, async (t) => {
  const random = seeded(20261227);
  const cases = Array.from({ length: 6000 }, () => generatedSvg(random));
  const sized = (count) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(count - 1)}</svg>`);
  const nested = (depth) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(depth - 1)}${'</g>'.repeat(depth - 1)}</svg>`);
  cases.push(Buffer.alloc(0), sized(8192), sized(8193), nested(48), nested(49));
  const encoded = cases.map((bytes) => bytes.toString('base64'));

  const cli = spawnSync('python3', ['-I', '-c', `
import base64, importlib.util, json, sys
spec = importlib.util.spec_from_file_location("policy", sys.argv[1])
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)
def accepted(case):
    try:
        policy.check_static_svg(base64.b64decode(case))
        return True
    except (policy.expat.ExpatError, ValueError):
        return False
print(json.dumps([accepted(case) for case in json.load(sys.stdin)]))
`, policy], { input: JSON.stringify(encoded), encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(cli.status, 0, cli.stderr);
  const expected = JSON.parse(cli.stdout);

  const { page } = await sourcePage(t);
  const actual = await page.evaluate(async (input) => {
    const { isStaticSvg } = await import('/src/folderMocks.ts');
    return input.map((value) => isStaticSvg(Uint8Array.from(atob(value), (character) => character.charCodeAt(0))));
  }, encoded);

  const accepted = expected.filter(Boolean).length;
  assert.ok(accepted > 500 && expected.length - accepted > 500, `the cases cover both answers: ${accepted} accepted`);
  const differ = cases.flatMap((bytes, index) => actual[index] === expected[index]
    ? [] : [{ browser: actual[index], cli: expected[index], svg: bytes.toString('utf8').slice(0, 300) }]);
  assert.deepEqual(differ.slice(0, 8), [], `${differ.length} of ${cases.length} cases differ`);
  t.diagnostic(`${cases.length} cases, ${accepted} accepted by both`);
});

// Intent: every valid image is shown, however many a model has. Chromium 149 and earlier refuse valid images while
// other decoded ones wait to be dropped, so this fails only while Playwright's Chromium is one of those.
test('the browser accepts every large image, one after another', { timeout: 90000 }, async (t) => {
  const { browser, page } = await sourcePage(t);
  t.diagnostic(`Chromium ${browser.version()}`);
  const answers = await page.evaluate(async () => {
    const { checkBrowserImage } = await import('/src/folderMocks.ts');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4096;
    const drawing = canvas.getContext('2d', { willReadFrequently: true });
    const images = [];
    for (let index = 0; index < 24; index += 1) {
      drawing.fillStyle = `hsl(${index * 15} 60% 90%)`;
      drawing.fillRect(0, 0, 4096, 4096);
      const blob = await new Promise((done) => { canvas.toBlob(done, 'image/png'); });
      images.push(new Uint8Array(await blob.arrayBuffer()));
    }
    const answers = [];
    for (const image of images) answers.push(await checkBrowserImage('screen.png', image));
    return answers;
  });
  assert.deepEqual(answers, Array(24).fill('image/png'));
});
