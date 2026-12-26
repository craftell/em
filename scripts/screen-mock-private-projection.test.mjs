import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { projectPrivateMockYaml } from '../packages/cli/private/screen-mock-projection.mjs';

const { parse } = createRequire(new URL('../packages/cli/package.json', import.meta.url))('yaml');
const privateLocator = '/work/Design/Checkout mocks/cart.jpg';
const designLink = 'https://design.example/cart';
const source = 'slice: Cart\ncommands: [{name: PlaceOrder, produces: [OrderPlaced]}]\n';
const expected = {
  slice: 'Cart', commands: [{ name: 'PlaceOrder', produces: ['OrderPlaced'] }],
  screen: { type: 'user', name: 'Cart', url: designLink },
};

// A CLI-only locator belongs to acquisition, not the model text used by other surfaces.
test('private CLI takes a literal absolute locator out of the model, preserving the Screen', () => {
  const declarations = [
    `screen: {type: user, name: Cart, mock: '${privateLocator}', url: ${designLink}}\n`,
    `"screen":\n  type: user\n  name: Cart\n  "mock": "${privateLocator}"\n  url: ${designLink}\n`,
    `screen:\n  type: user\n  name: Cart\n  mock: |-\n    ${privateLocator}\n  url: ${designLink}\n`,
    `screen: {type: user, name: Cart, mock: '${privateLocator}', url: ${designLink}} # ${privateLocator}\n`,
  ];
  for (const declaration of declarations) {
    const result = projectPrivateMockYaml(source + declaration);
    assert.equal(result.kind, 'model');
    assert.equal(result.privateReference, privateLocator);
    assert.deepEqual(parse(result.modelText), expected);
    assert.equal(result.modelText.includes(privateLocator), false);
  }
});

test('private projection does not change relative declarations or expose an invalid private locator', () => {
  for (const declaration of [`screen: {type: user, mock: payment/cart.jpg}\n`, 'screen: {type: user}\n']) {
    const text = source + declaration;
    assert.deepEqual(projectPrivateMockYaml(text), { kind: 'model', modelText: text });
  }
  for (const [type, locator] of [
    ['system', privateLocator],
    ['user', '/work/Design/Checkout mocks/cart.txt'],
    ['user', 'https://example:password@design.example/cart.jpg'],
    ['user', 'C:\\Work\\Design\\cart.jpg'],
  ]) {
    const result = projectPrivateMockYaml(`${source}screen: {type: ${type}, mock: '${locator}'}\n`);
    assert.equal(result.kind, 'model');
    assert.equal(result.privateReference, undefined);
    assert.deepEqual(parse(result.modelText).screen, { type, mock: null });
    assert.equal(result.modelText.includes(locator), false);
  }
});

test('private projection does not return model text when it cannot remove a protected locator', () => {
  const cases = [
    [`locator: &locator '${privateLocator}'\nscreen: {type: user, mock: *locator}\n`, 'unsupported-mock'],
    [`checkout: &checkout {type: user, mock: '${privateLocator}'}\nscreen: *checkout\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: '${privateLocator}'}\nnotes: 'Latest image: ${privateLocator}'\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: [&image '${privateLocator}']}\nnotes: *image\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: '${privateLocator}'\n`, 'invalid-yaml'],
    [`screen: {type: user, mock: '${privateLocator}', mock: cart.jpg}\n`, 'invalid-yaml'],
  ];
  for (const [declaration, reason] of cases) {
    assert.deepEqual(projectPrivateMockYaml(source + declaration), { kind: 'blocked', reason });
  }
});
