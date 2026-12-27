import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { projectPrivateMockYaml } from '../packages/cli/screen-mock/screen-mock-projection.mjs';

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
    [`screen: {type: user, mock: ['${privateLocator}', '/images/summary.svg']}\nnotes: 'Design preview (/images/summary.svg)'\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: ['/design/images/summary.svg', '/images/summary.svg']}\nnotes: {'/design/images/summary.svg-backup': keep}\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: ['/design/images/summary.svg', '/images/summary.svg']}\nnotes: 'Draft: /design/images/summary.svg'\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: ['/design/images/summary.svg.rev', '/images/summary.svg']}\nnotes: 'Draft: /design/images/summary.svg'\n`, 'unsupported-mock'],
    [`screen: {type: user, mock: '${privateLocator}'\n`, 'invalid-yaml'],
    [`screen: {type: user, mock: '${privateLocator}', mock: cart.jpg}\n`, 'invalid-yaml'],
  ];
  for (const [declaration, reason] of cases) {
    const { position, ...publicResult } = projectPrivateMockYaml(source + declaration);
    assert.deepEqual(publicResult, { kind: 'blocked', reason });
    if (reason === 'invalid-yaml') assert.ok(position?.line > 0 && position.col > 0);
  }
});

// The invalid declaration must not make Feedback visit each model string once per protected locator.
test('more protected locators do not increase visits to visible model data', t => {
  const entries = Object.entries;
  let visits = 0;
  t.mock.method(Object, 'entries', record => {
    if (record?.slice === 'Cart' && record?.screen?.mock === null) visits++;
    return entries(record);
  });
  const descriptions = [
    '  - Draft reference /work/Design/Checkout mocks/revision-draft.svg awaits feedback.',
    ...Array.from({ length: 199 }, (_, index) => `  - Cart design review ${index + 1} awaits feedback.`),
  ];
  const locators = Array.from({ length: 256 }, (_, index) => `/work/Design/Checkout mocks/revision-${index + 1}.svg`);
  const model = count => `${source}notes:\n${descriptions.join('\n')}\nscreen:\n  type: user\n  mock:\n${locators.slice(0, count).map(path => `    - '${path}'`).join('\n')}\n`;
  const visitCounts = [1, 32, 256].map(count => {
    const yaml = model(count);
    assert.ok(Buffer.byteLength(yaml) < 8 * 1024 * 1024);
    visits = 0;
    const result = projectPrivateMockYaml(yaml);
    const observed = visits;
    assert.equal(result.kind, 'model');
    assert.equal(result.privateReference, undefined);
    assert.deepEqual(parse(result.modelText), { ...parse(source), notes: descriptions.map(line => line.slice(4)), screen: { type: 'user', mock: null } });
    return observed;
  });
  t.diagnostic(`Visible model visits at 1, 32 and 256 protected locators: ${visitCounts.join(', ')}`);
  assert.deepEqual(visitCounts, [1, 1, 1]);
});
