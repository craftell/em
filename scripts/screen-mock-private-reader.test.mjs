import assert from 'node:assert/strict';
import { test } from 'node:test';
import { takeLinuxMockDirectory } from '../packages/cli/screen-mock/screen-mock-reader.mjs';

const projectRoot = '/work/Checkout';
const approvedDirectory = '/work/Checkout/event-model/mocks';
const executable = '/tools/emviz-mock-reader';
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="navy"/></svg>');

function grant(close = async () => {}) {
  return { projectRoot, approvedDirectory, executable, handle: { fd: 17, close } };
}

// A grant belongs to one project and produces a name for one already-approved directory descriptor.
test('private Reader passes only an authorized name and the operator handle to transport', async () => {
  const calls = [];
  const reader = takeLinuxMockDirectory(grant(), { platform: 'linux', async transport(command, fd, name) {
    calls.push([command, fd, name]);
    return svg;
  } });
  try {
    assert.equal(reader.authorize('/work/Warehouse', 'event-model', `${approvedDirectory}/cart.svg`), undefined);
    assert.equal(reader.authorize(projectRoot, 'model/checkout', 'cart.svg'), undefined);
    assert.equal(reader.authorize(projectRoot, 'event-model', `${approvedDirectory}-prev/cart.svg`), undefined);
    assert.deepEqual(calls, []);
    const relative = reader.authorize(projectRoot, 'event-model', 'cart.svg');
    const absolute = reader.authorize(projectRoot, 'event-model', `${approvedDirectory}/cart.svg`);
    assert.equal(relative.key, 'cart.svg');
    assert.equal(absolute.key, relative.key);
    assert.deepEqual(await absolute.read(new AbortController().signal), svg);
    assert.deepEqual(calls, [[executable, 17, 'cart.svg']]);
  } finally {
    await reader.close();
  }
  assert.equal(takeLinuxMockDirectory(grant(), { platform: 'darwin' }), undefined);
  assert.equal(takeLinuxMockDirectory({ projectRoot, approvedDirectory, executable }, { platform: 'linux' }), undefined);
});

// A late transport result must not enter the Viewer, and the descriptor stays owned until the transport exits.
test('private Reader cancels and reaps pending transport before closing the grant', { timeout: 1500 }, async () => {
  const actions = [];
  let started;
  const running = new Promise(resolve => { started = resolve; });
  const reader = takeLinuxMockDirectory(grant(async () => { actions.push('closed'); }), {
    platform: 'linux', async transport(_command, _fd, name, signal) {
      actions.push(name);
      const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      started();
      await aborted;
      actions.push('reaped');
      return svg;
    },
  });
  const request = reader.authorize(projectRoot, 'event-model', 'cart.svg');
  const pending = request.read(new AbortController().signal);
  await running;
  const close = reader.close();
  assert.equal(reader.close(), close);
  assert.equal(reader.authorize(projectRoot, 'event-model', 'cart.svg'), undefined);
  assert.equal(await request.read(new AbortController().signal), 'unreadable');
  assert.equal(await pending, 'unreadable');
  await close;
  assert.deepEqual(actions, ['cart.svg', 'reaped', 'closed']);
});

test('private Reader keeps transport errors and bytes above the per-image limit out of the result', async () => {
  const reader = takeLinuxMockDirectory(grant(), { platform: 'linux', async transport(_command, _fd, name) {
    if (name === 'payment.svg') throw new Error('Read failed in a private directory');
    if (name === 'shipping.svg') return Buffer.alloc(2 * 1024 * 1024 + 1);
    return 'missing';
  } });
  try {
    const signal = new AbortController().signal;
    for (const [name, result] of [['payment.svg', 'unreadable'], ['shipping.svg', 'file-limit'], ['cart.svg', 'missing']]) {
      const response = await reader.authorize(projectRoot, 'event-model', name).read(signal);
      assert.equal(response instanceof Uint8Array ? `${response.byteLength} bytes` : response, result);
    }
  } finally {
    await reader.close();
  }
});
