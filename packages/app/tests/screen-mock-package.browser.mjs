// Intent: the packed CLI shows approved local Screen Mocks in Current and its saved HTML, gives a reason for
// each one it cannot show, and keeps images out of comparisons (docs/screen-mock-retrieval.md).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as waitForTracePoll } from 'node:timers/promises';
import { mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [bin, scratch, evidence] = process.argv.slice(2);
if (![bin, scratch, evidence].every(value => value?.startsWith('/')) || process.platform !== 'linux' ||
    !process.env.EMVIZ_HOST_NET_NS || await readlink('/proc/self/ns/net') === process.env.EMVIZ_HOST_NET_NS) {
  throw new Error('Pass a packed CLI bin, disposable directory, and evidence directory in a separate network namespace.');
}
assert.deepEqual(JSON.parse(execFileSync('ip', ['-j', 'link', 'show'])).map(item => item.ifname), ['lo']);
// A documentation address added to the isolated loopback link stands in for a private network address.
const remoteHost = '192.0.2.1';
execFileSync('ip', ['addr', 'add', `${remoteHost}/32`, 'dev', 'lo']);
const project = join(scratch, 'Checkout');
const mocks = join(project, 'event-model/mocks');
const home = join(scratch, 'home');
const saved = join(scratch, 'current.html');
const viewport = { width: 1440, height: 900 };
const counts = { sameOriginSessionResponses: 0, blockedOutsideLive: 0, blockedOffline: 0 };
let phase = 'prepare';
let browser;
let cli;
let closed;
let shutdown;
let origin;
let currentContext;
let passed = false;
let failure;
let cleanupFailed = false;

const tracedCalls = 'open,openat,openat2,creat,read,pread64,readv,execve,kill';
async function startCli(args, traceFile = 'native.trace', extraTraceOptions = []) {
  const target = [bin, ...args];
  const [command, ...argv] = traceFile ? ['/usr/bin/strace', '-D', '-f', '-q', '-y', '-s', '0', '-e', `trace=${tracedCalls}`,
    '-o', join(scratch, traceFile), ...extraTraceOptions, process.execPath, ...target] : [process.execPath, ...target];
  cli = spawn(command, argv, { cwd: project, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: home } });
  closed = once(cli, 'close');
  void closed.catch(() => {});
  let timer;
  let output = '';
  try {
    return await new Promise((resolve, reject) => {
      cli.stdout.setEncoding('utf8').on('data', chunk => {
        output += chunk;
        const offered = /(?:Local|Remote):[ \t]+(http:\/\/(?:127\.0\.0\.1|192\.0\.2\.1):\d+\/[^\s]*)\r?\n/.exec(output)?.[1];
        if (offered) resolve(new URL(offered));
        if (output.length > 8192) reject(new Error('CLI startup output exceeded the receipt limit.'));
      });
      void closed.then(() => reject(new Error('CLI exited before its startup URL.')), reject);
      timer = setTimeout(() => reject(new Error('CLI startup timed out.')), 8000);
    });
  } finally { clearTimeout(timer); }
}

async function stopCli() {
  if (!cli) return;
  const owned = cli;
  cli = undefined;
  if (owned.exitCode === null && owned.signalCode === null) owned.kill('SIGTERM');
  const limit = setTimeout(() => owned.kill('SIGKILL'), 5000);
  try {
    shutdown = await closed;
    assert.deepEqual(shutdown, [0, null], 'owned CLI must exit without SIGKILL');
  } finally { clearTimeout(limit); }
}

async function childCommands(parent) {
  const ids = (await readFile(`/proc/${parent}/task/${parent}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean);
  return (await Promise.all(ids.map(async id => {
    try { return { pid: Number(id), argv: (await readFile(`/proc/${id}/cmdline`, 'utf8')).split('\0') }; }
    catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error; }
  }))).filter(Boolean);
}

async function attachCancellationTrace(server, traceFile) {
  const tracer = spawn('/usr/bin/strace', ['-f', '-y', '-s', '0', '-e', `trace=${tracedCalls}`,
    '-e', 'inject=openat2:signal=SIGSTOP:when=1', '-o', join(scratch, traceFile), '-p', String(server)],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const exit = once(tracer, 'close');
  void exit.catch(() => {});
  const attached = deferred();
  let buffer = '';
  tracer.stderr.setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    if (buffer.includes(`Process ${server} attached`)) attached.release(true);
  });
  void exit.then(() => attached.release(false), () => attached.release(false));
  const stop = async () => {
    if (tracer.exitCode === null && tracer.signalCode === null) tracer.kill('SIGINT');
    const limit = setTimeout(() => tracer.kill('SIGKILL'), 1500);
    try { await exit; } finally { clearTimeout(limit); }
  };
  try {
    assert.equal(await attached.wait('strace to attach to the running server', 2500), true, 'strace could not attach to the running server');
    return stop;
  } catch (error) { await stop(); throw error; }
}

async function openPage(href, offline) {
  const context = await browser.newContext({ viewport, colorScheme: 'light', acceptDownloads: !offline, offline, serviceWorkers: 'block' });
  await context.route(/^https?:/, async route => {
    if (!offline && new URL(route.request().url()).origin === origin) return route.continue();
    counts[offline ? 'blockedOffline' : 'blockedOutsideLive']++;
    await route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  if (!offline) page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === origin && url.pathname === '/api/session' && url.searchParams.get('view') === 'current' && response.status() === 200) {
      counts.sameOriginSessionResponses++;
    }
  });
  try {
    await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 8000 });
    return { context, page };
  } catch (error) { await context.close(); throw error; }
}

const observations = {};
const known = new Map();
const names = ['Cart', 'Payment', 'Receipt', 'Delivery', 'Missing', 'Damaged', 'Oversize', 'Shortcut', 'Outside', 'Unspecified', 'Invalid', 'Remote', 'Risky', 'Processor'];
const files = ['cart.jpg', 'payment.png', 'receipt.svg', join(mocks, 'cart.jpg'), 'missing.png', 'damaged.png', 'oversize.png', 'shortcut.png', join(project, 'supplies/outside.png'), undefined, ['cart.jpg'], 'https://image.invalid/mock.svg', 'risky.svg', 'cart.jpg'];
const imageNames = /(?:["<\/])(?:cart\.jpg|payment\.png|receipt\.svg|damaged\.png|oversize\.png|missing\.png|shortcut\.png|outside\.png|risky\.svg)[">]/;
function traceLines(text) {
  const interrupted = new Map();
  return text.trimEnd().split('\n').flatMap(line => {
    const incomplete = /^(\d+)\s+(.*?) <unfinished \.\.\.>$/.exec(line);
    if (incomplete) { interrupted.set(incomplete[1], incomplete[2]); return []; }
    const resumed = /^(\d+)\s+<\.\.\. \w+ resumed>(.*)$/.exec(line);
    if (!resumed) return [line];
    const call = interrupted.get(resumed[1]);
    interrupted.delete(resumed[1]);
    return call ? [`${resumed[1]} ${call}${resumed[2]}`] : [];
  });
}
const openCall = /\b(?:open|openat|openat2|creat)\(/;
const readCall = /\b(?:read|pread64|readv)\(/;
const contentOpen = /\bopenat\(\d+<\/proc\/(?:self|\d+)\/fd>, "\d+", O_RDONLY/;
function imageOperations(text) {
  return traceLines(text).filter(line => (openCall.test(line) || readCall.test(line)) && imageNames.test(line));
}
function scopedLookup(line) {
  const call = /^(\d+)\s+openat2\(3<([^>]+)>, "([^"]+)", \{flags=([^,]+), resolve=([^}]+)\},/.exec(line);
  if (!call || call[2] !== mocks || !call[4].split('|').includes('O_PATH')) return;
  if (!['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV'].every(flag => call[5].split('|').includes(flag))) return;
  return { pid: call[1], file: call[3] };
}
async function observeTrace(name, predicate, signal) {
  for (;;) {
    signal.throwIfAborted();
    const hit = predicate(await readFile(join(scratch, name), 'utf8'));
    if (hit) return hit;
    await waitForTracePoll(20, undefined, { signal });
  }
}
function deferred() {
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  return { ready, release, async wait(label, ms) {
    let timer;
    try {
      return await Promise.race([ready, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), ms);
      })]);
    } finally { clearTimeout(timer); }
  } };
}

const problems = {
  Missing: ['missing', 'File not found'], Damaged: ['invalid-image', 'Invalid image'],
  Oversize: ['file-limit', 'Image exceeds the file size limit'], Shortcut: ['unreadable', 'File could not be read'],
  Outside: ['unreadable', 'File could not be read'], Risky: ['invalid-image', 'Invalid image'],
  Remote: ['https-not-enabled', 'URL images need emviz serve --screen-mock-https'],
};
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168" viewBox="0 0 320 168"><rect width="320" height="168" fill="#e8f5ef"/><text x="20" y="47" font-size="24" fill="#143531">Order receipt</text><path d="M20 70H300M20 122H300" stroke="#5c8174"/><text x="20" y="100" font-size="17" fill="#143531">Coffee beans · Paid</text></svg>`;
async function seed() {
  const page = await browser.newPage({ offline: true });
  try {
    for (const [name, label, mime] of [['Cart','Shopping cart','image/jpeg'], ['Payment','Payment summary','image/png']]) {
      known.set(name, [mime, await page.evaluate(({ label, mime }) => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 168;
        const g = c.getContext('2d'); g.fillStyle = '#edf5ff'; g.fillRect(0, 0, 320, 168);
        g.fillStyle = '#172845'; g.font = '24px sans-serif'; g.fillText(label, 20, 48);
        g.fillRect(20, 67, 280, 1); g.font = '17px sans-serif'; g.fillText('Coffee beans × 1', 20, 100);
        g.fillText('Total $14.00', 20, 132);
        return c.toDataURL(mime, 0.85).split(',')[1];
      }, { label, mime })]);
    }
  } finally { await page.close(); }
  known.set('Receipt', ['image/svg+xml', Buffer.from(svg).toString('base64')]);
  known.set('Delivery', known.get('Cart'));
  const slices = names.map(name => `event-model/features/checkout/${name.toLowerCase()}.slice.yaml`);
  const fixture = [
    ['.event-modeling/config.yaml', 'paths:\n  features_dir: event-model/features\n'],
    ['event-model/actors.yaml', 'actors:\n  customer:\n    name: Customer\n'],
    ['event-model/events.yaml', `events:\n${names.map(name => `  ${name}Updated:\n    fields: "items: string[]"`).join('\n')}\n`],
    ['event-model/stories/checkout.yaml', `name: Checkout\nslices: ${JSON.stringify(slices)}\n`],
    ['event-model/features/checkout/checkout.feature.yaml', `kind: feature
id: checkout
schema_version: 1
name: Checkout
stories:
  - id: cart-review
    name: Cart review
    slices: [${slices[0]}]
timelines:
  - id: checkout-review
    name: Checkout review
    steps:
      - id: initial-cart
        story: cart-review
        slice: ${slices[0]}
      - id: return-to-cart
        story: cart-review
        slice: ${slices[0]}
        after: [initial-cart]
`],
    ...names.map((name, i) => [slices[i], `slice: Review ${name}\nscreen:\n  type: ${name === 'Processor' ? 'system' : 'user'}\n  name: ${name}\n${i === 0 ? '  url: https://example.com/checkout\n  actors: [customer]\n' : ''}${files[i] ? `  mock: ${JSON.stringify(files[i])}\n` : ''}  executes: [Confirm${name}]\ncommands:\n  - name: Confirm${name}\n    fields: "items: string[]"\n    produces: [${name}Updated]\n`]),
    ['event-model/mocks/cart.jpg', Buffer.from(known.get('Cart')[1], 'base64')],
    ['event-model/mocks/payment.png', Buffer.from(known.get('Payment')[1], 'base64')],
    ['event-model/mocks/receipt.svg', svg],
    ['event-model/mocks/damaged.png', 'Truncated receipt scan'],
    ['event-model/mocks/risky.svg', '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://image.invalid/mock.svg"/></svg>'],
    ['event-model/mocks/oversize.png', ''],
    ['supplies/outside.png', Buffer.from(known.get('Payment')[1], 'base64')],
  ];
  for (const [name, content] of fixture) {
    const target = join(project, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, { flag: 'wx' });
  }
  await truncate(join(mocks, 'oversize.png'), 2 * 1024 * 1024 + 1);
  await symlink('../mocks/payment.png', join(mocks, 'shortcut.png'));
  await mkdir(join(project, 'supplies/archive'));
  await mkdir(join(project, 'supplies/event-model/mocks'), { recursive: true });
  await symlink('supplies/archive', join(project, 'linked archive'));
  const { GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL, ...env } = process.env;
  const git = (...args) => execFileSync('git', args, { cwd: project, env, stdio: 'ignore' });
  git('init');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Checkout model');
}
async function select(page, name) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill(name, { timeout: 5000 });
  await page.getByRole('button', { name: `${name} screen`, exact: true }).click({ timeout: 5000 });
  const details = page.getByRole('complementary', { name: 'Node details' });
  await details.getByText(name, { exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  return details;
}
function canvasNode(page, name) { return page.locator('.react-flow__node').filter({ has: page.getByText(name, { exact: true }) }); }
async function display(page, name) {
  const details = await select(page, name);
  const [mime, base64] = known.get(name);
  const output = [];
  for (const [region, area, height] of [['canvas', canvasNode(page, name), 84], ['details', details, 112]]) {
    const picture = area.locator('.screen-mock img');
    await picture.waitFor({ state: 'visible', timeout: 6000 });
    const [width, pixels, fit, frameHeight] = await picture.evaluate(async img => {
      await img.decode(); return [img.naturalWidth, img.naturalHeight, getComputedStyle(img).objectFit, img.parentElement.offsetHeight];
    });
    assert.deepEqual([width, pixels, fit, frameHeight], [320, 168, 'contain', height]);
    assert.ok(await picture.getAttribute('src') === `data:${mime};base64,${base64}`, `${name} ${region}: bytes differ`);
    output.push({ region, width, pixels, frameHeight });
  }
  return output;
}
async function downloadHtml(page, pathname) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click({ timeout: 5000 });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }), page.getByRole('menuitem', { name: /Export/ }).click({ timeout: 5000 }),
  ]);
  await download.saveAs(pathname);
  return readFile(pathname, 'utf8');
}
try {
  for (const dir of ['cache','config','data']) await mkdir(join(home, dir), { recursive: true });
  phase = 'start isolated Chromium';
  browser = await chromium.launch({ timeout: 10000, args: ['--disable-background-networking','--disable-sync','--no-proxy-server'], env: { PATH: '/usr/bin:/bin', HOME: home, XDG_CACHE_HOME: join(home,'cache'), XDG_CONFIG_HOME: join(home,'config'), XDG_DATA_HOME: join(home,'data'), TMPDIR: scratch, LANG: 'C.UTF-8' } });
  phase = 'seed disposable checkout'; await seed();
  phase = 'start the packed CLI with the operator folder';
  const url = await startCli(['serve', project, '--screen-mock-dir', './event-model/mocks/']);
  assert.throws(() => execFileSync(process.execPath, [bin, 'serve', project, '--screen-mock-dir', './linked archive/../event-model/mocks'],
    { cwd: project, timeout: 2000, stdio: 'pipe' }), error => error.status === 1 && /must not contain parent components/.test(String(error.stderr)));
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  assert.ok(token && /^[0-9a-f-]{36}$/i.test(token), 'the packed viewer URL must carry its session token');
  assert.equal(url.hostname, '127.0.0.1'); origin = url.origin;
  const headers = { 'X-Emviz-Token': token };
  function safe(text, sensitive = false) {
    assert.ok(!text.includes(project), 'response must omit disposable root');
    if (sensitive) assert.ok(!text.includes(token), 'export or refusal must omit startup Token');
  }
  phase = 'Current image table and unauthenticated refusal';
  const refusal = await fetch(origin + '/api/session?view=current');
  assert.equal(refusal.status, 403); safe(await refusal.text(), true);
  const initial = await fetch(origin + '/api/session?view=current', { headers });
  assert.equal(initial.status, 200);
  const currentBody = await initial.text(); safe(currentBody);
  const table = JSON.parse(currentBody).mocks;
  assert.ok(table, 'Current did not send a prepared image table');
  const currentModel = JSON.parse(currentBody);
  const nodesByName = new Map(currentModel.project.nodes.filter(node => node.type === 'screen').map(node => [node.label, node.id]));
  const binding = name => table.bindings[nodesByName.get(name)];
  assert.ok(binding('Cart')); assert.equal(binding('Delivery'), binding('Cart'));
  for (const name of ['Unspecified','Invalid','Processor']) assert.equal(binding(name), undefined);
  assert.equal(currentModel.validation.findings.filter(finding => finding.check === 'L12').length, 2, 'invalid and Processor declarations must report L12');
  assert.deepEqual(Object.values(table.entries).filter(entry => entry.status === 'ready').map(entry => entry.mime).sort(), ['image/jpeg','image/png','image/svg+xml']);
  for (const [name, [reason]] of Object.entries(problems)) {
    assert.deepEqual(table.entries[binding(name)], { status: 'unavailable', reason }, `${name}: reason in the image table`);
  }
  phase = 'raw Session, Turn and model response exclude image bytes and acquisition';
  const trace = () => readFile(join(scratch,'native.trace'), 'utf8');
  const before = imageOperations(await trace());
  const attempts = before.filter(line => /openat2\(/.test(line));
  assert.deepEqual(attempts.map(line => scopedLookup(line)?.file ?? 'unscoped lookup').sort(),
    ['cart.jpg','damaged.png','missing.png','oversize.png','payment.png','receipt.svg','risky.svg','shortcut.png'],
    'the first Current resolves each in-scope name exactly once using the granted descriptor and all resolution flags');
  for (const file of ['cart.jpg','payment.png','receipt.svg','damaged.png','oversize.png','risky.svg']) {
    const contentOpens = before.filter(line => contentOpen.test(line) && line.includes(`/mocks/${file}>`));
    assert.equal(contentOpens.length, 1, `${file}: one opened content descriptor`);
    assert.ok(before.some(line => readCall.test(line) && line.includes(`/mocks/${file}>`) && / = [1-9]\d*$/.test(line)),
      `${file}: bytes read from the opened file`);
  }
  for (const line of before.filter(line => openCall.test(line))) {
    assert.ok(scopedLookup(line) || contentOpen.test(line), 'image opens must stay on the scoped descriptor path');
  }
  assert.ok(!before.some(line => line.includes('outside.png')));
  assert.ok(before.some(line => line.includes('shortcut.png') && / = -1 ELOOP /.test(line)));
  assert.ok(before.some(line => line.includes('missing.png') && / = -1 ENOENT /.test(line)));
  assert.ok(!before.some(line => !scopedLookup(line) && /(?:shortcut|missing)\.png/.test(line)));
  const cartId = Object.keys(table.bindings).find(id => currentModel.project.nodes.some(node => node.id === id && node.label === 'Cart'));
  assert.ok(cartId);
  const request = await fetch(origin + '/api/feedback/request', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientRequestId: 'linux-first-receipt', nodeId: cartId, revision: currentModel.revision, message: 'Clarify the cart title.' }),
  });
  assert.equal(request.status, 200);
  assert.equal((await readdir(join(home, '.local/state/emviz/feedback'))).length, 1, 'the granted server keeps work where a plain serve does');
  const poll = await fetch(origin + '/api/feedback/poll?agent=linux-first-fixture', { headers });
  assert.equal(poll.status, 200);
  const agentBody = await poll.text();
  const agent = JSON.parse(agentBody);
  assert.equal(agent.status, 'request');
  assert.ok(agent.request.projectRoot === project, 'an older skill keeps receiving the real project');
  const draft = agent.request.draftRoot;
  assert.notEqual(draft, project, 'agent edits a draft copy, not the project');
  delete agent.request.projectRoot;
  delete agent.request.draftRoot;
  safe(JSON.stringify(agent));
  for (const [, bytes] of known.values()) assert.ok(!agentBody.includes(bytes), 'feedback context must omit image bytes');
  const cartSlice = join(project, 'event-model/features/checkout/cart.slice.yaml');
  const cartText = await readFile(cartSlice, 'utf8');
  await writeFile(cartSlice, cartText.replace('slice: Review Cart', 'slice: Review shopping cart'));
  const reply = await fetch(origin + '/api/feedback/reply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: agent.request.id, agent: 'linux-first-fixture', reply: 'Clarified the checkout title.' }),
  });
  assert.equal(reply.status, 200);
  observations.api = { agent: { requestReceived: true, projectAndDraftRootsOnly: true, imageBytes: false } };
  for (const [label, endpoint] of [['session','/api/session?view=session'],['turn','/api/session?view=turn'],['model','/api/model']]) {
    const response = await fetch(origin + endpoint, { headers });
    assert.equal(response.status, 200);
    phase = `${label} response`;
    const body = await response.text(); safe(body, true);
    for (const [, bytes] of known.values()) assert.ok(!body.includes(bytes), `${label} must not contain image bytes`);
    const snapshot = JSON.parse(body);
    assert.ok(!Object.hasOwn(snapshot, 'mocks'), `${label} must omit image table`);
    if (label !== 'model') assert.ok(snapshot.diff, `${label} must be a real comparison`);
    observations.api[label] = response.status;
  }
  phase = 'compare the native trace before opening Chromium';
  const after = imageOperations(await trace());
  assert.deepEqual(after, before, 'comparison, model and Agent requests must not open or read the image files');
  observations.reader = { firstCurrentNames: attempts.length, oneContentOpenPerReadableName: true,
    outsideLookup: false, shortcutRefused: true, extraImageFileOperationsForDiffAndModel: 0 };
  const current = await openPage(url.href, false); currentContext = current.context;
  const page = current.page;
  observations.current = {};
  for (const name of known.keys()) { phase = `Current ${name}`; observations.current[name] = await display(page, name); }
  const cartDetails = await select(page, 'Cart');
  assert.ok((await cartDetails.getByRole('link').all()).length > 0);
  assert.ok(await canvasNode(page, 'Cart').getByText('Customer', { exact: true }).isVisible());
  await page.screenshot({ path: join(evidence, 'current.png'), animations: 'disabled', timeout: 5000 });
  observations.rejected = {};
  for (const [name, [reason, message]] of Object.entries(problems)) {
    phase = `Current rejects ${name}`;
    const details = await select(page, name);
    await details.getByText(message, { exact: false }).waitFor({ state: 'visible', timeout: 6000 });
    await canvasNode(page, name).getByText('Mock unavailable', { exact: true }).waitFor({ state: 'visible', timeout: 6000 });
    observations.rejected[name] = reason;
    if (name === 'Missing') await page.screenshot({ path: join(evidence, 'missing.png'), animations: 'disabled', timeout: 5000 });
  }
  phase = 'no declaration and narrow viewport';
  const unset = await select(page, 'Unspecified');
  assert.equal(await unset.locator('.screen-mock').count(), 0);
  assert.equal(await canvasNode(page, 'Unspecified').locator('.screen-mock').count(), 0);
  await page.setViewportSize({ width: 820, height: 790 });
  observations.narrow = await display(page, 'Cart');
  const cart = canvasNode(page, 'Cart');
  const command = canvasNode(page, 'ConfirmCart');
  const [cartBox, commandBox] = await Promise.all([cart.boundingBox(), command.boundingBox()]);
  assert.ok(cartBox && commandBox);
  const overlaps = cartBox.x < commandBox.x + commandBox.width && commandBox.x < cartBox.x + cartBox.width && cartBox.y < commandBox.y + commandBox.height && commandBox.y < cartBox.y + cartBox.height;
  assert.equal(overlaps, false, 'Cart and Command must not overlap');
  observations.narrowOverlap = overlaps;
  await page.screenshot({ path: join(evidence, 'narrow.png'), animations: 'disabled', timeout: 5000 });
  await page.setViewportSize(viewport);
  phase = 'same-name image change updates the image revision only';
  const original = await fetch(origin + '/api/session?view=current', { headers }).then(response => response.json());
  await writeFile(join(mocks, 'cart.jpg'), Buffer.from(known.get('Payment')[1], 'base64'));
  try {
    const changed = await fetch(origin + '/api/session?view=current', { headers }).then(response => response.json());
    assert.equal(changed.revision, original.revision);
    assert.ok(original.mockRevision); assert.notEqual(changed.mockRevision, original.mockRevision);
    const cartEntry = changed.mocks.entries[changed.mocks.bindings[cartId]];
    assert.deepEqual(cartEntry, { status: 'unavailable', reason: 'invalid-image' });
    observations.imageRevision = { changed: true, yamlChanged: false };
    // Without this wait, a poll that read the changed file can arrive after the restore and leave the image out of the saved HTML.
    await page.getByRole('complementary', { name: 'Node details' }).getByText('Invalid image', { exact: false }).waitFor({ timeout: 6000 });
  } finally { await writeFile(join(mocks, 'cart.jpg'), Buffer.from(known.get('Cart')[1], 'base64')); }
  await page.waitForFunction(expected => document.querySelector('.screen-mock-detail img')?.getAttribute('src') === expected,
    `data:${known.get('Cart')[0]};base64,${known.get('Cart')[1]}`, { timeout: 6000 });
  phase = 'Current standalone HTML';
  const html = await downloadHtml(page, saved); safe(html, true);
  observations.embedded = {};
  for (const name of ['Cart','Payment','Receipt']) {
    const copies = html.split(known.get(name)[1]).length - 1;
    assert.equal(copies, 1, `${name}: standalone byte copies`); observations.embedded[name] = copies;
  }
  phase = 'repeat the same Screen on a Timeline';
  const timeline = page.getByRole('combobox', { name: 'Timeline' });
  await timeline.selectOption({ label: 'Checkout review · event-model/features/checkout/checkout.feature.yaml' });
  const occurrences = page.locator('.react-flow__node .screen-mock img');
  await occurrences.nth(1).waitFor({ timeout: 5000 });
  const sources = await occurrences.evaluateAll(images => images.map(img => img.getAttribute('src')));
  assert.deepEqual(sources, Array(2).fill(`data:${known.get('Cart')[0]};base64,${known.get('Cart')[1]}`));
  observations.timelineOccurrences = sources.length;
  await timeline.selectOption('');
  phase = 'switch while a real Current image download is held';
  const heldCurrent = deferred(), releaseCurrent = deferred(), attemptedDelivery = deferred();
  const heldSession = deferred(), releaseSession = deferred(), continuedSession = deferred();
  let currentIntercepted = false, sessionIntercepted = false;
  const isView = (request, view) => {
    const url = new URL(request.url());
    return url.origin === origin && url.pathname === '/api/session' && url.searchParams.get('view') === view;
  };
  const holdView = view => url => url.origin === origin && url.pathname === '/api/session' && url.searchParams.get('view') === view;
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  // Removing a one-shot Playwright route while another is held can continue the held request early.
  const holdDownload = url => holdView('current')(url) && !url.searchParams.has('images');
  await page.route(holdDownload, async route => {
    if (currentIntercepted) return route.fallback();
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 3500 });
      assert.equal(response.status(), 200);
      // Only a response that carries new image bytes is a download worth holding.
      if (currentIntercepted || !(await response.json()).mocks) return await route.fulfill({ response });
      currentIntercepted = true;
      heldCurrent.release({ request: route.request() });
      await releaseCurrent.ready;
      await route.fulfill({ response });
      attemptedDelivery.release(true);
    } catch (error) {
      heldCurrent.release({ error });
      attemptedDelivery.release(false);
    }
  });
  await page.route(holdView('session'), async route => {
    if (sessionIntercepted) return route.fallback();
    sessionIntercepted = true;
    heldSession.release(route.request());
    await releaseSession.ready;
    try {
      await route.continue();
      continuedSession.release(null);
    } catch (error) { continuedSession.release(error); }
  });
  async function noImageExport(label) {
    assert.equal(await page.locator('.screen-mock').count(), 0);
    const exportText = await downloadHtml(page, join(scratch, `${label}.html`));
    safe(exportText, true);
    for (const [, bytes] of known.values()) assert.ok(!exportText.includes(bytes));
  }
  async function checkComparison(response, view) {
    assert.equal(response.status(), 200);
    const body = await response.text();
    safe(body, true);
    const snapshot = JSON.parse(body);
    assert.ok(snapshot.diff);
    assert.ok(!Object.hasOwn(snapshot, 'mocks'));
    for (const [, bytes] of known.values()) assert.ok(!body.includes(bytes));
    await page.locator('.diff-panel').waitFor({ timeout: 6000 });
    await noImageExport(view);
    observations[view + 'Viewer'] = { frames: 0, embeddedImages: 0, responseToken: false };
    await page.screenshot({ path: join(evidence, `${view}.png`), animations: 'disabled', timeout: 5000 });
  }
  // The server sends bytes again only when an image changes, so a changed image starts the held download.
  await writeFile(join(mocks, 'cart.jpg'), Buffer.from(known.get('Payment')[1], 'base64'));
  try {
    const held = await heldCurrent.wait('an installed CLI Current response', 6000);
    assert.ifError(held.error);
    assert.ok(await page.locator('.screen-mock img').count() > 0, 'the images already shown stay until the new ones arrive');
    const failed = page.waitForEvent('requestfailed', { predicate: item => item === held.request, timeout: 6500 });
    void failed.catch(() => {});
    await page.getByRole('button', { name: 'Session diff', exact: true }).click({ timeout: 5000 });
    const sessionRequest = await heldSession.wait('the intercepted Session request', 5000);
    assert.equal(await page.locator('.diff-panel').count(), 0);
    await noImageExport('session-pending');
    releaseCurrent.release();
    const lateResponseDelivered = await attemptedDelivery.wait('the delayed Current delivery attempt', 2500);
    assert.match((await failed).failure()?.errorText ?? '', /ABORTED/);
    assert.equal(await page.locator('.diff-panel').count(), 0);
    await noImageExport('session-after-late-current');
    observations.delayedCurrent = { aborted: true, pendingFrames: 0, pendingExportImages: 0,
      lateResponseDelivered, afterLateResponseFrames: 0, afterLateResponseExportImages: 0 };
    await page.screenshot({ path: join(evidence, 'session-pending.png'), animations: 'disabled', timeout: 5000 });
    const sessionResponse = page.waitForResponse(response => response.request() === sessionRequest, { timeout: 5000 });
    void sessionResponse.catch(() => {});
    releaseSession.release();
    assert.ifError(await continuedSession.wait('Session request continuation', 5000));
    await checkComparison(await sessionResponse, 'session');
  } finally {
    releaseCurrent.release();
    releaseSession.release();
    await writeFile(join(mocks, 'cart.jpg'), Buffer.from(known.get('Cart')[1], 'base64'));
  }
  phase = 'Viewer and HTML in Turn diff';
  await page.getByRole('tab', { name: 'Agent', exact: true }).click({ timeout: 5000 });
  const turnResponse = page.waitForResponse(response => isView(response.request(), 'turn'), { timeout: 5000 });
  void turnResponse.catch(() => {});
  await page.getByRole('button', { name: 'Turn diff', exact: true }).click({ timeout: 5000 });
  await checkComparison(await turnResponse, 'turn');
  phase = 'encoded image table stays within 8 MiB';
  await current.context.close(); currentContext = undefined;
  const pixels = Buffer.alloc(800 * 800 * 3);
  let sample = 7919;
  for (let i = 0; i < pixels.length; i++) {
    sample ^= sample << 13; sample ^= sample >>> 17; sample ^= sample << 5;
    pixels[i] = sample & 255;
  }
  const largePng = execFileSync('/usr/bin/ffmpeg', ['-nostdin','-loglevel','error','-f','image2pipe','-c:v','ppm',
    '-i','pipe:0','-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','pipe:1'], {
    input: Buffer.concat([Buffer.from('P6\n800 800\n255\n'), pixels]), maxBuffer: 2 * 1024 * 1024, timeout: 5000,
  });
  assert.ok(largePng.length > 8 * 1024 * 1024 / 5 && largePng.length < 2 * 1024 * 1024);
  const story = join(project, 'event-model/stories/checkout.yaml');
  const originalStory = await readFile(story, 'utf8');
  const written = [];
  try {
    const extra = [];
    for (let index = 1; index <= 5; index++) {
      const image = `zz-confirmation-${index}.png`;
      const slice = `event-model/features/checkout/receipt-detail-${index}.slice.yaml`;
      const screen = `Receipt detail ${index}`;
      for (const [target, content] of [[join(mocks, image), largePng], [join(project, slice),
        `slice: ${screen}\nscreen: {type: user, name: ${screen}, mock: ${image}}\n`]]) {
        await writeFile(target, content, { flag: 'wx' }); written.push(target);
      }
      extra.push(slice);
    }
    await writeFile(story, originalStory.replace(']\n', `,${extra.map(name => JSON.stringify(name)).join(',')}]\n`));
    const budget = await fetch(origin + '/api/session?view=current', { headers }).then(response => response.json());
    const entries = Object.values(budget.mocks.entries);
    const readyBytes = entries.filter(entry => entry.status === 'ready').reduce((size, entry) => size + Buffer.byteLength(entry.base64, 'base64'), 0);
    const largest = entries.filter(entry => entry.status === 'ready' && Buffer.byteLength(entry.base64, 'base64') === largePng.length);
    const limited = budget.project.nodes.find(node => node.type === 'screen' && node.label === 'Receipt detail 5');
    assert.equal(largest.length, 4);
    assert.ok(readyBytes <= 8 * 1024 * 1024);
    assert.deepEqual(budget.mocks.entries[budget.mocks.bindings[limited.id]], { status: 'unavailable', reason: 'total-limit' });
    observations.totalLimit = { imageBytes: largePng.length, readyBytes, largeImages: largest.length, rejected: 'Receipt detail 5' };
  } finally {
    await writeFile(story, originalStory);
    for (const target of written) await rm(target);
  }
  await stopCli();
  phase = 'Git-ref Diff excludes the image bytes and locator';
  const gitUrl = await startCli(['diff', '--from', 'HEAD', '--to', project], 'git-ref.trace',
    ['-s', '512', '-e', 'trace=open,openat,openat2,creat,execve']);
  origin = gitUrl.origin;
  const gitModel = await fetch(origin + '/api/model');
  assert.equal(gitModel.status, 200);
  const gitBody = await gitModel.text();
  assert.ok(!gitBody.includes(mocks));
  assert.ok(!Object.hasOwn(JSON.parse(gitBody), 'mocks'));
  const gitDiff = await fetch(origin + '/api/diff');
  assert.equal(gitDiff.status, 200);
  const diffBody = await gitDiff.text();
  assert.ok(Object.values(JSON.parse(diffBody).previousNodes).length > 0);
  assert.ok(!diffBody.includes(mocks));
  const traceText = await readFile(join(scratch, 'git-ref.trace'), 'utf8');
  assert.deepEqual(imageOperations(traceText), []);
  assert.match(traceText, /"show", "HEAD:[^"]+\.yaml"/);
  assert.doesNotMatch(traceText, /"show", "HEAD:[^"]+\.(?:png|jpe?g|svg)"/i);
  const gitView = await openPage(gitUrl.href, false);
  try {
    await gitView.page.locator('.diff-panel').waitFor({ timeout: 6000 });
    assert.equal(await gitView.page.locator('.screen-mock').count(), 0);
    const result = await downloadHtml(gitView.page, join(scratch, 'git-diff.html'));
    assert.ok(!result.includes(mocks));
    for (const [, bytes] of known.values()) assert.ok(!result.includes(bytes));
    await gitView.page.screenshot({ path: join(evidence, 'git-ref.png'), animations: 'disabled', timeout: 5000 });
    observations.gitViewer = { frames: 0, embeddedImages: 0, imageLookups: 0, imageBlobsOpened: 0 };
  } finally { await gitView.context.close(); }
  await stopCli();
  phase = 'ordinary unflagged serve still opens the model without images';
  const ordinaryUrl = await startCli(['serve', project], 'ordinary.trace');
  assert.match(ordinaryUrl.hash, /^#review=[0-9a-f-]{36}$/, 'a loopback link carries the review key and no session token');
  const ordinary = await fetch(ordinaryUrl.origin + '/api/session?view=current');
  assert.equal(ordinary.status, 200);
  const ordinaryBody = await ordinary.text();
  assert.ok(!ordinaryBody.includes(mocks));
  assert.ok(!Object.hasOwn(JSON.parse(ordinaryBody), 'mocks'));
  assert.deepEqual(imageOperations(await readFile(join(scratch, 'ordinary.trace'), 'utf8')), []);
  await stopCli();
  phase = 'serve with --host shows the images on that address and still requires the Token';
  const remoteUrl = await startCli(['serve', project, '--screen-mock-dir', mocks, '--host', remoteHost], 'remote.trace');
  assert.equal(remoteUrl.hostname, remoteHost);
  assert.ok(remoteUrl.hash.startsWith('#token='), 'the remote viewer URL must carry its session token');
  const remoteToken = new URLSearchParams(remoteUrl.hash.slice(1)).get('token');
  const sameLength = remoteToken.slice(0, -1) + (remoteToken.endsWith('0') ? '1' : '0');
  for (const headers of [{}, { 'X-Emviz-Token': 'wrong' }, { 'X-Emviz-Token': sameLength }]) {
    const refused = await fetch(remoteUrl.origin + '/api/session?view=current', { headers });
    assert.equal(refused.status, 403);
    assert.ok(!(await refused.text()).includes(known.get('Cart')[1]));
  }
  origin = remoteUrl.origin;
  const remote = await openPage(remoteUrl.href, false);
  try {
    observations.remote = {};
    for (const name of known.keys()) observations.remote[name] = await display(remote.page, name);
    await remote.page.screenshot({ path: join(evidence, 'remote.png'), animations: 'disabled', timeout: 5000 });
  } finally { await remote.context.close(); }
  assert.ok(!imageOperations(await readFile(join(scratch, 'remote.trace'), 'utf8')).some(line => line.includes('outside.png')));
  await stopCli();
  // Intent: drafts hold copies of the model and private Mock values, so they never go inside the project.
  phase = 'a state folder inside the project is refused';
  const inside = join(project, 'kept-state');
  const refused = spawnSync(process.execPath, [bin, 'serve', project, '--screen-mock-dir', mocks],
    { cwd: project, encoding: 'utf8', timeout: 10_000, env: { PATH: '/usr/bin:/bin', HOME: home, XDG_STATE_HOME: inside } });
  assert.ok(refused.status, 'the server must not start');
  assert.doesNotMatch(refused.stdout, /https?:\/\//);
  assert.match(refused.stderr, /The Screen Mock server could not start/);
  await assert.rejects(stat(inside), { code: 'ENOENT' });
  observations.stateInsideProject = { refused: true, written: false };
  phase = 'missing Reader reports unavailable without access';
  const helper = join(dirname(bin), 'screen-mock-launch');
  await rename(helper, helper + '.disabled');
  try {
    const unavailableUrl = await startCli(['serve', project, '--screen-mock-dir', mocks], 'unavailable.trace');
    origin = unavailableUrl.origin;
    const unavailable = await openPage(unavailableUrl.href, false);
    try {
      const details = await select(unavailable.page, 'Cart');
      await details.getByText('Local image reading is not supported in this environment', { exact: false }).waitFor();
      assert.equal(await unavailable.page.locator('.screen-mock img').count(), 0);
      assert.deepEqual(imageOperations(await readFile(join(scratch, 'unavailable.trace'), 'utf8')), []);
      await unavailable.page.screenshot({ path: join(evidence, 'unavailable.png'), animations: 'disabled', timeout: 5000 });
      observations.unavailable = { reason: 'reader-unavailable', lookups: 0 };
    } finally { await unavailable.context.close(); }
    await stopCli();
  } finally { await rename(helper + '.disabled', helper); }
  phase = 'missing SVG validator reports unavailable and does not open the SVG';
  const policy = join(dirname(bin), 'screen-mock-svg.py');
  await rename(policy, policy + '.disabled');
  try {
    const noPolicyUrl = await startCli(['serve', project, '--screen-mock-dir', mocks], 'no-svg-policy.trace');
    origin = noPolicyUrl.origin;
    const noPolicy = await openPage(noPolicyUrl.href, false);
    try {
      const details = await select(noPolicy.page, 'Receipt');
      await details.getByText('The required image validator is not available', { exact: false }).waitFor({ timeout: 5000 });
      assert.equal(await details.locator('.screen-mock img').count(), 0);
      await noPolicy.page.screenshot({ path: join(evidence, 'validator-unavailable.png'), animations: 'disabled', timeout: 5000 });
    } finally { await noPolicy.context.close(); }
  } finally {
    try { await stopCli(); } finally { await rename(policy + '.disabled', policy); }
  }
  const noPolicyOperations = imageOperations(await readFile(join(scratch, 'no-svg-policy.trace'), 'utf8'));
  assert.ok(noPolicyOperations.some(line => scopedLookup(line)?.file === 'cart.jpg'), 'the Reader is still available');
  assert.deepEqual(noPolicyOperations.filter(line => /(?:receipt|risky)\.svg/.test(line)), []);
  observations.validatorUnavailable = { reason: 'decoder-unavailable', svgFileOperations: 0, readerAvailable: true };
  phase = 'cancel a native Reader before it reopens the image for bytes';
  const cancelTrace = 'cancel.trace';
  const slowed = await startCli(['serve', project, '--screen-mock-dir', mocks], null);
  const servers = (await childCommands(cli.pid)).filter(child =>
    child.argv[1] === bin && child.argv[2] === '--internal-screen-mock-serve' && child.argv[3] === project);
  assert.equal(servers.length, 1, 'locate the server child after the launcher has completed its grant');
  const server = servers[0].pid;
  const inherited = (await readFile(`/proc/${server}/environ`, 'utf8')).split('\0').filter(Boolean).map(entry => entry.split('=')[0]).sort();
  assert.deepEqual(inherited, ['EMVIZ_SCREEN_MOCK_GRANT', 'PATH', 'XDG_STATE_HOME'], 'the launcher hands the server nothing else from the user environment');
  // Attaching after the startup receipt excludes the launcher's own openat2 from injection.
  const stopTrace = await attachCancellationTrace(server, cancelTrace);
  const slowedToken = new URLSearchParams(slowed.hash.slice(1)).get('token');
  const controller = new AbortController();
  let cancelledReader;
  let observedExit = false;
  try {
    const completion = fetch(slowed.origin + '/api/session?view=current',
      { headers: { 'X-Emviz-Token': slowedToken }, signal: controller.signal });
    const aborted = assert.rejects(completion, { name: 'AbortError' });
    void aborted.catch(() => {});
    cancelledReader = await observeTrace(cancelTrace, text => {
      const lookup = imageOperations(text).map(scopedLookup).find(value => value?.file === 'cart.jpg');
      return lookup && new RegExp(`^${lookup.pid}\\s+--- stopped by SIGSTOP ---$`, 'm').test(text) ? lookup.pid : undefined;
    }, AbortSignal.timeout(2500));
    controller.abort();
    await aborted;
    await observeTrace(cancelTrace, text => new RegExp(`\\bkill\\(${cancelledReader}, SIGKILL\\)\\s+= 0`).test(text) &&
      new RegExp(`^${cancelledReader}\\s+\\+\\+\\+ killed by SIGKILL \\+\\+\\+$`, 'm').test(text), AbortSignal.timeout(1000));
    observedExit = true;
  } finally {
    controller.abort();
    try {
      if (!observedExit) {
        for (const child of await childCommands(server)) {
          if (child.argv[0] === join(dirname(bin), 'screen-mock-local')) {
            try { process.kill(child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
          }
        }
      }
    } finally { try { await stopCli(); } finally { await stopTrace(); } }
  }
  const cancelledTrace = await readFile(join(scratch, cancelTrace), 'utf8');
  const stoppedPids = [...cancelledTrace.matchAll(/^(\d+)\s+--- stopped by SIGSTOP ---$/gm)].map(match => match[1]);
  assert.deepEqual(stoppedPids, [cancelledReader]);
  assert.deepEqual(imageOperations(cancelledTrace).map(scopedLookup), [{ pid: cancelledReader, file: 'cart.jpg' }],
    'after the Reader exits, only the scoped lookup may remain: no content reopen, read, or further lookup');
  observations.readerCancellation = { startupBeforeAttach: true, scopedLookup: true, stoppedBeforeReopen: true,
    signal: 'SIGKILL', readerExited: true, contentReopens: 0, imageReads: 0 };
  phase = 'delete approved source and open the export offline';
  await rm(mocks, { recursive:true }); await assert.rejects(stat(mocks), { code:'ENOENT' });
  await rm(join(project,'supplies'), { recursive:true });
  const offline = await openPage(pathToFileURL(saved).href, true);
  observations.offline = {};
  for (const name of known.keys()) { phase = `offline ${name}`; observations.offline[name] = await display(offline.page, name); }
  await offline.page.screenshot({ path: join(evidence, 'offline.png'), animations: 'disabled', timeout: 5000 });
  await offline.context.close();
  assert.equal(counts.blockedOutsideLive, 0); assert.equal(counts.blockedOffline, 0);
  observations.sourceRemoved = true; passed = true; phase = 'done';
} catch (error) {
  failure = { kind: error?.name ?? 'Error', code: error?.code ?? null, message: String(error?.message).split('\n')[0].replace(/https?:\/\/\S+|\/[^\s]+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, '[redacted]') };
} finally {
  for (const cleanup of [() => currentContext?.close(), stopCli, () => browser?.close()]) {
    try { await cleanup(); } catch { cleanupFailed = true; }
  }
  passed &&= !cleanupFailed;
  await writeFile(join(evidence, 'observation.json'), JSON.stringify({ phase, passed, failure, cleanupFailed, observations, counts, shutdown }, null, 2) + '\n');
}
if (!passed) { console.error(`Linux Current proof stopped at ${phase}: ${failure?.message ?? 'cleanup failed'}`); process.exitCode = 1; }
else console.log('Packaged CLI Current and offline HTML passed.');
