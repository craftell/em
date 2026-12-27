import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMockScope } from '../packages/cli/screen-mock/screen-mock-scope.mjs';

const projectRoot = '/work/Checkout';
const defaults = '/work/Checkout/event-model/mocks';
const custom = '/work/Checkout/model/checkout/mocks';
const shared = '/work/Design/Checkout mocks';

// The approved folder supplies authority; the model directory supplies only the relative lookup base.
test('private CLI maps declarations to names relative to the approved folder', () => {
  const scopes = [
    ['event-model', defaults],
    ['./model/checkout/', custom],
    ['event-model', `${defaults}/payment`],
    ['event-model', shared],
    ['event-model', `${defaults}-archive`],
  ];
  const declarations = [
    ['cart.jpg', ['cart.jpg', 'cart.jpg', undefined, undefined, undefined]],
    ['payment/summary.svg', ['payment/summary.svg', 'payment/summary.svg', 'summary.svg', undefined, undefined]],
    [`${defaults}/payment/summary.svg`, ['payment/summary.svg', undefined, 'summary.svg', undefined, undefined]],
    [`${custom}/cart.jpg`, [undefined, 'cart.jpg', undefined, undefined, undefined]],
    [`${shared}/cart.png`, [undefined, undefined, undefined, 'cart.png', undefined]],
    [`${defaults}-archive/cart.png`, [undefined, undefined, undefined, undefined, 'cart.png']],
    [defaults, [undefined, undefined, undefined, undefined, undefined]],
  ];
  for (const [column, [eventModelDir, approvedDirectory]] of scopes.entries()) {
    const nameFor = bindMockScope({ projectRoot, eventModelDir, approvedDirectory });
    for (const [reference, expected] of declarations) {
      assert.equal(nameFor(reference), expected[column], `${eventModelDir} | ${approvedDirectory} | ${reference}`);
    }
  }
});

// The declaration contract excludes ambiguous names before any file access.
test('private CLI does not map ambiguous declarations or derive consent from the project', () => {
  const nameFor = bindMockScope({ projectRoot, eventModelDir: 'event-model', approvedDirectory: defaults });
  for (const reference of [undefined, '', 'payment/../cart.jpg', './cart.jpg', 'payment//cart.jpg',
    'payment\\cart.jpg', 'payment%2Fcart.jpg', 'cart.jpg?preview', 'cart.jpg#preview', 'cart.jpg\0',
    'payment./cart.jpg', 'payment /cart.jpg', `/${defaults}/cart.jpg`, `${defaults}/./cart.jpg`]) {
    assert.equal(nameFor(reference), undefined, JSON.stringify(reference));
  }
  for (const approvedDirectory of [undefined, 'event-model/mocks', '/', `${defaults}/../mocks`]) {
    assert.equal(bindMockScope({ projectRoot, eventModelDir: 'event-model', approvedDirectory }), undefined);
  }
  for (const eventModelDir of ['model/../event-model', '/work/Checkout/event-model']) {
    assert.equal(bindMockScope({ projectRoot, eventModelDir, approvedDirectory: defaults }), undefined);
  }
});
