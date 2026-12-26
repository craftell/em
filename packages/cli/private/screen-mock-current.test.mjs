import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadEventModelProjectFromFiles } from '../../parser/dist/browser.js';
import { preparePrivateCurrentMocks } from './screen-mock-current.mjs';
import { createImageVerifier } from './screen-mock-image.mjs';
import { projectPrivateMockYaml } from './screen-mock-projection.mjs';
import { takeLinuxMockDirectory } from './screen-mock-reader.mjs';

const root = '/work/Checkout';
const allowed = '/work/Checkout/event-model/mocks';
const signal = new AbortController().signal;
const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64"><title>Cart</title><rect width="96" height="64" fill="navy"/></svg>');
const rejectedImage = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://design.example/cart.png"/></svg>');
const tools = {
  ffmpeg: '/usr/bin/ffmpeg', python: '/usr/bin/python3', limitProcess: '/usr/bin/prlimit',
  svgPolicy: fileURLToPath(new URL('./screen-mock-svg.py', import.meta.url)),
};

function checkout(declarations) {
  const files = [{ path: 'event-model/events.yaml', content: 'events: {}\n' }];
  const privateReferences = new Map();
  for (const [name, mock, type = 'user'] of declarations) {
    const path = `event-model/features/${name}.slice.yaml`;
    const text = `slice: ${name}\nscreen:\n  type: ${type}\n  name: ${name}\n` + (mock ? `  mock: '${mock}'\n` : '');
    const projection = projectPrivateMockYaml(text);
    assert.equal(projection.kind, 'model');
    if (projection.privateReference) privateReferences.set(path, projection.privateReference);
    files.push({ path, content: projection.modelText });
  }
  return { project: loadEventModelProjectFromFiles(files, { root }), privateReferences };
}

function grant(transport) {
  return takeLinuxMockDirectory({ projectRoot: root, approvedDirectory: allowed, executable: '/tools/reader',
    handle: { fd: 17, close: async () => {} } }, { platform: 'linux', transport });
}

function screenId(project, name) {
  return project.nodes.find(node => node.type === 'screen' && node.label === name)?.id;
}

// The table shares the decoder's accepted bytes, never the grant or the private locator.
test('private Current table shares the one verified image and withholds failed or unrequested bytes', async () => {
  const { project, privateReferences } = checkout([
    ['Cart', 'cart.svg'], ['Cart review', `${allowed}/cart.svg`], ['Delivery', 'broken.svg'],
    ['Refund', '/work/Other/refund.svg'], ['Receipt'], ['Send order', `${allowed}/system.svg`, 'system'],
  ]);
  const read = [];
  const reader = grant(async (_command, _fd, key) => { read.push(key); return key === 'cart.svg' ? image : rejectedImage; });
  try {
    const verify = createImageVerifier(tools);
    const table = await preparePrivateCurrentMocks(project, privateReferences, reader, verify, signal);
    const reversed = await preparePrivateCurrentMocks({ ...project, nodes: [...project.nodes].reverse() }, privateReferences, reader, verify, signal);
    assert.deepEqual(read, ['broken.svg', 'cart.svg', 'broken.svg', 'cart.svg']);
    assert.deepEqual(reversed, table);
    const cart = table.bindings[screenId(project, 'Cart')];
    assert.equal(table.bindings[screenId(project, 'Cart review')], cart);
    assert.deepEqual(table.entries[cart], { status: 'ready', mime: 'image/svg+xml', base64: image.toString('base64') });
    assert.deepEqual(table.entries[table.bindings[screenId(project, 'Delivery')]], { status: 'unavailable', reason: 'invalid-image' });
    assert.deepEqual(table.entries[table.bindings[screenId(project, 'Refund')]], { status: 'unavailable', reason: 'unreadable' });
    assert.equal(Object.keys(table.bindings).length, 4);
    const encoded = JSON.stringify(table);
    for (const forbidden of [allowed, '/work/Other', 'cart.svg', '/tools/reader', rejectedImage.toString('base64')]) {
      assert.equal(encoded.includes(forbidden), false);
    }
  } finally {
    await reader.close();
  }
});

test('private Current uses the byte budget in deterministic name order and omits late results', async () => {
  const names = ['Shipping', 'Review', 'Payment', 'Delivery', 'Cart'];
  const { project, privateReferences } = checkout(names.map(name => [name, `${name.toLowerCase()}.svg`]));
  const read = [];
  const reader = grant(async (_command, _fd, key) => { read.push(key); return Buffer.alloc(2 * 1024 * 1024); });
  try {
    const verify = async (_name, bytes) => ({ mime: 'image/svg+xml', bytes });
    const table = await preparePrivateCurrentMocks(project, privateReferences, reader, verify, signal);
    assert.deepEqual(read, ['cart.svg', 'delivery.svg', 'payment.svg', 'review.svg']);
    assert.deepEqual(table.entries[table.bindings[screenId(project, 'Shipping')]], { status: 'unavailable', reason: 'total-limit' });
    const controller = new AbortController();
    let verified = 0;
    const one = checkout([['Cart', 'cart.svg']]);
    const result = await preparePrivateCurrentMocks(one.project, one.privateReferences, reader, async () => {
      verified++;
      controller.abort();
      return { mime: 'image/svg+xml', bytes: image };
    }, controller.signal);
    assert.equal(result, undefined);
    assert.equal(verified, 1);
  } finally {
    await reader.close();
  }
});
