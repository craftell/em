// Drives an installed emviz through serve, Canvas, Details, saved HTML and Diff on Linux, macOS and Windows.
// Usage: node screen-mock-portable.browser.mjs <emviz dist/index.js> <evidence directory>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [bin, evidence] = process.argv.slice(2).map(value => path.resolve(value));
assert.ok(bin && evidence, 'Pass the installed CLI entry and an evidence directory.');
fs.mkdirSync(evidence, { recursive: true });
// The reader refuses a chosen folder behind a link, and the macOS temporary folder is behind one.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'emviz-journey-')));
const project = path.join(root, 'Checkout');
const mocks = path.join(project, 'event-model', 'mocks');
const windows = process.platform === 'win32';
// The Linux x64 reader has the image checked by installed tools; macOS and Windows leave it to the viewer.
const servedStatus = process.platform === 'linux' ? 'ready' : 'unverified';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168" viewBox="0 0 320 168"><rect width="320" height="168" fill="#e8f5ef"/><text x="20" y="47" font-size="24" fill="#143531">Order receipt</text><text x="20" y="100" font-size="17" fill="#143531">Coffee beans · Paid</text></svg>';
// A whole PNG signature and end chunk around bytes no decoder accepts.
const corrupt = Buffer.from('89504e470d0a1a0a' + '00'.repeat(32) + '0000000049454e44ae426082', 'hex');
const risky = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://image.invalid/mock.svg"/></svg>';
const good = { Cart: 'cart.jpg', Payment: 'payment.png', Receipt: 'receipt.svg' };
const unreadable = 'File could not be read', invalid = 'Invalid image';
const refused = {
  Missing: ['missing.png', 'File not found'], Damaged: ['damaged.png', invalid], Corrupt: ['corrupt.png', invalid],
  Risky: ['risky.svg', invalid], Oversize: ['oversize.png', 'Image exceeds the file size limit'],
  Folder: ['folder.png', unreadable], Shortcut: ['shortcut.png', unreadable], Linked: ['linked/outside.png', unreadable],
  // A drive path is not a mock declaration, so only macOS and Linux can name a file outside this way.
  ...(windows ? {} : { Outside: [path.join(project, 'supplies', 'outside.png'), unreadable] }),
};
const names = [...Object.keys(good), ...Object.keys(refused)];
const known = {};
let browser, cli, origin, token;

function write(name, content) {
  const target = path.join(project, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

async function seed() {
  const page = await browser.newPage();
  for (const [name, label, mime] of [['Cart', 'Shopping cart', 'image/jpeg'], ['Payment', 'Payment summary', 'image/png']]) {
    known[name] = [mime, await page.evaluate(({ label, mime }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 168;
      const g = canvas.getContext('2d');
      g.fillStyle = '#edf5ff';
      g.fillRect(0, 0, 320, 168);
      g.fillStyle = '#172845';
      g.font = '24px sans-serif';
      g.fillText(label, 20, 48);
      g.fillText('Total $14.00', 20, 120);
      return canvas.toDataURL(mime, 0.85).split(',')[1];
    }, { label, mime })];
  }
  await page.close();
  known.Receipt = ['image/svg+xml', Buffer.from(svg).toString('base64')];

  const slices = names.map(name => `event-model/features/checkout/${name.toLowerCase()}.slice.yaml`);
  write('.event-modeling/config.yaml', 'paths:\n  features_dir: event-model/features\n');
  write('event-model/events.yaml', `events:\n${names.map(name => `  ${name}Updated: {}`).join('\n')}\n`);
  write('event-model/stories/checkout.yaml', `name: Checkout\nslices: ${JSON.stringify(slices)}\n`);
  names.forEach((name, index) => {
    const mock = good[name] ?? refused[name][0];
    write(slices[index], `slice: Review ${name}\nscreen:\n  type: user\n  name: ${name}\n  mock: ${JSON.stringify(mock)}\n  executes: [Confirm${name}]\ncommands:\n  - name: Confirm${name}\n    produces: [${name}Updated]\n`);
  });
  write('event-model/mocks/cart.jpg', Buffer.from(known.Cart[1], 'base64'));
  write('event-model/mocks/payment.png', Buffer.from(known.Payment[1], 'base64'));
  write('event-model/mocks/receipt.svg', svg);
  write('event-model/mocks/damaged.png', 'Truncated receipt scan');
  write('event-model/mocks/corrupt.png', corrupt);
  write('event-model/mocks/risky.svg', risky);
  write('event-model/mocks/oversize.png', '');
  fs.truncateSync(path.join(mocks, 'oversize.png'), 2 * 1024 * 1024 + 1);
  write('supplies/outside.png', Buffer.from(known.Payment[1], 'base64'));
  fs.mkdirSync(path.join(mocks, 'folder.png'));
  fs.symlinkSync(path.join(mocks, 'payment.png'), path.join(mocks, 'shortcut.png'), 'file');
  fs.symlinkSync(path.join(project, 'supplies'), path.join(mocks, 'linked'), 'junction');
}

async function addLargeScreens(names) {
  const page = await browser.newPage();
  const images = await page.evaluate(names => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4096;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    return names.map((name, index) => {
      g.fillStyle = `hsl(${index * 25} 60% 90%)`;
      g.fillRect(0, 0, 4096, 4096);
      g.fillStyle = '#172845';
      g.font = '400px sans-serif';
      g.fillText(name, 300, 700);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  }, names);
  await page.close();
  const files = names.map(name => name.toLowerCase().replace(' ', '-'));
  files.forEach((file, index) => {
    write(`event-model/mocks/${file}.png`, Buffer.from(images[index], 'base64'));
    write(`event-model/features/reports/${file}.slice.yaml`, `slice: Read ${names[index]}\nscreen:\n  type: user\n  name: ${names[index]}\n  mock: ${file}.png\n`);
  });
  write('event-model/stories/reports.yaml', `name: Reports\nslices: ${JSON.stringify(files.map(file => `event-model/features/reports/${file}.slice.yaml`))}\n`);
}

async function startCli() {
  cli = spawn(process.execPath, [bin, 'serve', project, '--screen-mock-dir', './event-model/mocks'], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CLI startup timed out.')), 20000);
    cli.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      const offered = /Local:[ \t]+(http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\r?\n/.exec(output)?.[1];
      if (offered) { clearTimeout(timer); resolve(new URL(offered)); }
    });
    cli.once('close', () => reject(new Error('CLI exited before its startup URL.')));
  });
}

function assertPrivate(text, label) {
  for (const form of [root, JSON.stringify(root).slice(1, -1), root.replaceAll('\\', '/')]) {
    assert.ok(!text.includes(form), `${label} must not hold an absolute path`);
  }
}

const canvasNode = (page, name) => page.locator('.react-flow__node').filter({ has: page.getByText(name, { exact: true }) });

async function select(page, name) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill(name);
  await page.getByRole('button', { name: `${name} screen`, exact: true }).click();
  const details = page.getByRole('complementary', { name: 'Node details' });
  await details.getByText(name, { exact: true }).first().waitFor();
  return details;
}

async function expectImage(page, name) {
  const details = await select(page, name);
  const [mime, base64] = known[name];
  for (const area of [canvasNode(page, name), details]) {
    const picture = area.locator('.screen-mock img');
    await picture.waitFor();
    assert.equal(await picture.getAttribute('src'), `data:${mime};base64,${base64}`, name);
    assert.deepEqual(await picture.evaluate(async img => { await img.decode(); return [img.naturalWidth, img.naturalHeight]; }), [320, 168]);
  }
}

async function expectRefusal(page, name) {
  const details = await select(page, name);
  await details.getByText(refused[name][1], { exact: false }).waitFor();
  await canvasNode(page, name).getByText('Mock unavailable', { exact: true }).waitFor();
  assert.equal(await details.locator('.screen-mock img').count(), 0, name);
}

async function downloadHtml(page, target) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Export/ }).click()]);
  await download.saveAs(target);
  return fs.readFileSync(target, 'utf8');
}

const shot = (page, name) => page.screenshot({ path: path.join(evidence, `${name}.png`), animations: 'disabled' });

try {
  browser = await chromium.launch();
  await seed();
  const url = await startCli();
  origin = url.origin;
  token = new URLSearchParams(url.hash.slice(1)).get('token');
  assert.ok(token);
  const headers = { 'X-Emviz-Token': token };
  const current = () => fetch(`${origin}/api/session?view=current`, { headers }).then(async response => {
    assert.equal(response.status, 200);
    return response.text();
  });
  assert.equal((await fetch(`${origin}/api/session?view=current`)).status, 403);
  const body = await current();
  assertPrivate(body, 'the Current response');
  const statuses = Object.values(JSON.parse(body).mocks.entries).map(entry => entry.status);
  assert.ok(statuses.includes(servedStatus) && statuses.every(status => status === servedStatus || status === 'unavailable'), statuses.join());

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(url.href);
  for (const name of Object.keys(good)) await expectImage(page, name);
  await select(page, 'Cart');
  await shot(page, 'current-cart');
  for (const name of Object.keys(refused)) {
    await expectRefusal(page, name);
    if (['Corrupt', 'Linked', 'Oversize'].includes(name)) await shot(page, `current-${name.toLowerCase()}`);
  }

  const saved = path.join(evidence, 'current.html');
  const html = await downloadHtml(page, saved);
  assertPrivate(html, 'the saved HTML');
  assert.ok(!html.includes(token), 'the saved HTML must not hold the session token');
  for (const [name, [, base64]] of Object.entries(known)) assert.equal(html.split(base64).length - 1, 1, `${name} copies`);
  for (const bytes of [corrupt, Buffer.from(risky), Buffer.from('Truncated receipt scan')]) {
    assert.ok(!html.includes(bytes.toString('base64')), 'a refused image must not be saved');
  }

  // A browser without the newer AbortSignal helpers, such as Chrome 108, still opens the model and its images.
  const older = await context.newPage();
  await older.addInitScript(() => { AbortSignal.any = undefined; });
  await older.goto(url.href);
  for (const name of Object.keys(good)) await expectImage(older, name);
  await older.close();

  // A decode that does not answer: the model and saving still work, no unchecked image is saved, and the images
  // come back once it answers, with the model and the files unchanged.
  if (servedStatus === 'unverified') {
    const stalled = await context.newPage();
    await stalled.addInitScript(() => {
      const { createImageBitmap } = window;
      const answered = new Promise(resolve => { window.answerDecodes = resolve; });
      window.createImageBitmap = async (...image) => { await answered; return createImageBitmap(...image); };
    });
    await stalled.goto(url.href);
    for (const name of ['Cart', 'Payment']) {
      const details = await select(stalled, name);
      await details.getByText('The image check did not finish in time', { exact: false }).waitFor();
      assert.equal(await details.locator('.screen-mock img').count(), 0, name);
    }
    await shot(stalled, 'stalled-check');
    const incomplete = await downloadHtml(stalled, path.join(evidence, 'stalled.html'));
    for (const name of ['Cart', 'Payment']) assert.ok(!incomplete.includes(known[name][1]), `${name} was not checked`);
    assert.equal(incomplete.split(known.Receipt[1]).length - 1, 1, 'the checked SVG is saved');
    await stalled.evaluate(() => window.answerDecodes());
    for (const name of ['Cart', 'Payment']) await expectImage(stalled, name);
    const recovered = await downloadHtml(stalled, path.join(evidence, 'recovered.html'));
    for (const name of ['Cart', 'Payment']) assert.equal(recovered.split(known[name][1]).length - 1, 1, `${name} is saved after its check`);
    await stalled.close();
  }

  // Intent: every valid image is shown, however many there are. Chrome and Edge before 150 refuse valid images
  // while they hold 256 MB of decoded ones, which five of the largest accepted size exceed.
  const large = Array.from({ length: 14 }, (_, index) => `Report ${String(index + 1).padStart(2, '0')}`);
  await addLargeScreens(large);
  for (const name of large) await canvasNode(page, name).locator('.screen-mock').waitFor();
  await page.getByRole('status', { name: 'Loading images' }).waitFor({ state: 'detached' });
  const shown = [];
  for (const name of large) if (await canvasNode(page, name).locator('.screen-mock img').count()) shown.push(name);
  await select(page, large.at(-1));
  await shot(page, 'large-images');
  assert.deepEqual(shown, large, 'every large image is shown');

  // One finished feedback turn that renames a slice gives both comparisons something to show.
  const model = JSON.parse(await current());
  const post = (action, value) => fetch(`${origin}/api/feedback/${action}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  }).then(response => assert.equal(response.status, 200, action));
  const cart = model.project.nodes.find(node => node.type === 'screen' && node.label === 'Cart');
  await post('request', { clientRequestId: 'rename', nodeId: cart.id, revision: model.revision, message: 'Rename the slice.' });
  const { request } = await fetch(`${origin}/api/feedback/poll?agent=journey`, { headers }).then(response => response.json());
  const cartSlice = path.join(project, 'event-model/features/checkout/cart.slice.yaml');
  fs.writeFileSync(cartSlice, fs.readFileSync(cartSlice, 'utf8').replace('slice: Review Cart', 'slice: Review basket'));
  await post('reply', { id: request.id, agent: 'journey', reply: 'Renamed.' });

  for (const label of ['Session diff', 'Turn diff']) {
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const compared = page.waitForResponse(response => response.url().includes(`view=${label.split(' ')[0].toLowerCase()}`));
    await page.getByRole('button', { name: label, exact: true }).click();
    const text = await (await compared).text();
    assertPrivate(text, `the ${label} response`);
    assert.ok(!Object.hasOwn(JSON.parse(text), 'mocks'), `${label} sends no image`);
    await page.locator('.diff-panel').waitFor();
    assert.equal(await page.locator('.screen-mock').count(), 0, `${label} shows no image`);
    await shot(page, label.toLowerCase().replace(' ', '-'));
  }

  await fetch(`${origin}/api/feedback/close`, { method: 'POST', headers });
  const offline = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', offline: true });
  const reopened = await offline.newPage();
  await reopened.goto(pathToFileURL(saved).href);
  for (const name of Object.keys(good)) await expectImage(reopened, name);
  await select(reopened, 'Cart');
  await shot(reopened, 'saved-html');
  await expectRefusal(reopened, 'Corrupt');
  console.log(`passed on ${process.platform} ${process.arch}: ${Object.keys(good).length} images shown and saved, ${large.length} large ones shown, ${Object.keys(refused).length} refused with a reason`);
} finally {
  await browser?.close();
  if (cli && cli.exitCode === null && cli.signalCode === null) {
    const closed = once(cli, 'close');
    cli.kill();
    await closed;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
