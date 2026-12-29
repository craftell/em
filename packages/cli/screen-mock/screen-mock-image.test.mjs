import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createImageVerifier } from './screen-mock-image.mjs';

const tools = {
  ffmpeg: '/usr/bin/ffmpeg', python: '/usr/bin/python3', limitProcess: '/usr/bin/prlimit',
  svgPolicy: fileURLToPath(new URL('./screen-mock-svg.py', import.meta.url)),
};
const signal = new AbortController().signal;
const validate = createImageVerifier(tools);
function missing(...programs) {
  for (const name of programs) {
    try { accessSync(tools[name], constants.X_OK); }
    catch { return `${name} is not available`; }
  }
  return false;
}

function checkoutFrame() {
  const width = 96, height = 64;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = x < 8 || x >= 88 ? [225, 234, 248] : y < 16 ? [27, 55, 103] :
        y > 47 ? [61, 111, 211] : [246, 248, 251];
      pixels.set(color, (y * width + x) * 3);
    }
  }
  return Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), pixels]);
}

function encode(codec) {
  return execFileSync(tools.ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', 'image2pipe', '-c:v', 'ppm', '-i', 'pipe:0',
    '-frames:v', '1', '-threads', '1', '-c:v', codec, '-f', 'image2pipe', 'pipe:1',
  ], { input: checkoutFrame(), timeout: 2000 });
}

const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64"><title>Checkout</title><rect width="96" height="64" fill="#e1eaf8"/><text x="16" y="24" fill="navy">Cart</text></svg>');

// The format promise is based on decoding, not the suffix, signature or transport.
test('validates real PNG, JPEG and static SVG without changing the bytes', { skip: missing('ffmpeg', 'python', 'limitProcess') }, async () => {
  for (const [name, mime, bytes] of [
    ['cart.png', 'image/png', encode('png')], ['cart.jpeg', 'image/jpeg', encode('mjpeg')], ['cart.svg', 'image/svg+xml', svg],
  ]) {
    const result = await validate(name, bytes, signal);
    assert.equal(result?.mime, mime);
    assert.ok(result.bytes.equals(bytes));
  }
});

test('rejects mismatched, malformed and over-budget images', { skip: missing('ffmpeg', 'python', 'limitProcess') }, async () => {
  const png = encode('png');
  const jpeg = encode('mjpeg');
  const corruptPng = Buffer.concat([png.subarray(0, 33), png.subarray(-12)]);
  const corruptJpeg = Buffer.concat([jpeg.subarray(0, 4), jpeg.subarray(-2)]);
  for (const [name, bytes, reason] of [
    ['cart.png', jpeg, 'invalid-image'], ['cart.jpg', png, 'invalid-image'],
    ['cart.png', corruptPng, 'invalid-image'], ['cart.jpg', corruptJpeg, 'invalid-image'],
    ['cart.svg', Buffer.from('<svg'), 'invalid-image'], ['cart.svg', Buffer.alloc(0), 'invalid-image'],
    ['cart.png', Buffer.alloc(2 * 1024 * 1024 + 1), 'file-limit'],
  ]) {
    assert.equal(await validate(name, bytes, signal), reason);
  }
  assert.equal(await createImageVerifier({ ...tools, ffmpeg: undefined })('cart.png', png, signal), 'unreadable');
  assert.equal(await validate('cart.svg', svg, AbortSignal.abort()), 'unreadable');
});

test('the SVG policy refuses external references and content outside static image elements', { skip: missing('python', 'limitProcess') }, async () => {
  for (const inner of [
    '<image href="https://design.example/cart.png"/>',
    '<rect width="96" height="64" fill="url(https://design.example/paint.svg)"/>',
    '<foreignObject x="0" y="0" width="96" height="64"/>',
  ]) {
    const bytes = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`);
    assert.equal(await validate('cart.svg', bytes, signal), 'invalid-image');
  }
});
// Intent: docs/screen-mock-retrieval.md, Runtime and packages. An edit restarts the images, so a check that passed must count
// the next time, or a model edited more often than its images take to check never shows them.
test('an accepted image is not decoded again until its bytes change', { skip: missing('python', 'limitProcess') }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'emviz-verifier-'));
  t.after(() => rm(folder, { recursive: true }));
  const log = join(folder, 'decodes');
  const limitProcess = join(folder, 'prlimit');
  await writeFile(log, '');
  await writeFile(limitProcess, `#!/bin/sh\necho decode >> '${log}'\nexec ${tools.limitProcess} "$@"\n`, { mode: 0o755 });
  const check = createImageVerifier({ ...tools, limitProcess });
  const decodes = async () => (await readFile(log, 'utf8')).split('\n').length - 1;
  const damaged = Buffer.from('<svg');

  assert.equal((await check('cart.svg', svg, signal)).mime, 'image/svg+xml');
  const again = await check('copy.svg', svg, signal);
  assert.ok(again.bytes.equals(svg));
  assert.equal(await decodes(), 1);
  assert.equal(await check('cart.svg', damaged, signal), 'invalid-image');
  assert.equal(await check('cart.png', svg, signal), 'invalid-image');
  assert.equal(await decodes(), 2);
});
