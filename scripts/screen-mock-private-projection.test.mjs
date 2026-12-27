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
    const { position, cause, ...publicResult } = projectPrivateMockYaml(source + declaration);
    assert.deepEqual(publicResult, { kind: 'blocked', reason });
    assert.equal(Boolean(cause), reason === 'invalid-yaml');
    if (reason === 'invalid-yaml') assert.ok(position?.line > 0 && position.col > 0);
  }
});

// A YAML mistake is reported with a fixed cause. The reader needs it to find the mistake, but the source can hold a protected locator.
test('no one-character mistake puts model text into the reported cause', t => {
  // Every authored value is non-ASCII, and the parser's own wording is ASCII. A quoted value is then visible in the cause.
  const model = [
    'slice: &名 "買\\u3044物"',
    'screen:',
    '  type: user',
    '  name: *名',
    "  mock: '/設計/買い物かご'",
    '  url: "/設計/注文"',
    '  notes: |-',
    '    /設計/確認',
    '  tags: [!!str 会計, {店: /設計/棚}]',
    '',
  ].join('\n');
  t.mock.method(process, 'emitWarning', () => {}); // Each collection used as a key prints a warning.
  const yaml = [...'-?:,[]{}#&*!|>\'"%@`\\~ \t\n'];
  const reported = new Map();
  let tried = 0;
  const check = text => {
    tried++;
    const { kind, reason, cause } = projectPrivateMockYaml(text);
    if (kind !== 'blocked' || reason !== 'invalid-yaml') return;
    assert.match(cause ?? '', /^[\x20-\x7e]+$/, `Unsafe or missing cause for:\n${text}`);
    reported.set(cause, (reported.get(cause) ?? 0) + 1);
  };
  assert.equal(projectPrivateMockYaml(model).kind, 'model');
  for (let at = 0; at <= model.length; at++) {
    const [before, after] = [model.slice(0, at), model.slice(at)];
    check(before);
    check(before + after.slice(1));
    for (const mark of yaml) {
      check(before + mark + after);
      check(before + mark + after.slice(1));
    }
  }
  check(`%YAML 設計\n---\n${model}`);
  t.diagnostic(`${tried} mistakes, ${reported.size} causes: ${[...reported.keys()].join(' | ')}`);
  // The parser quotes the source in these messages. Without them the check could pass without meeting a quoted value.
  for (const cause of ['Invalid YAML directive', 'Invalid escape sequence', 'Invalid or unsupported tag', 'Not a YAML token', 'Block scalar header includes extra characters',
    'Unresolved alias (the anchor must be set before the alias)']) {
    assert.ok(reported.has(cause), `Not reached: ${cause}`);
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

// A Mock URL can carry a signed query, so no published model holds it, and plain serve must not call it invalid.
test('a Mock URL is withheld from both projections and kept only for the granted reader', () => {
  const url = 'https://images.example/cart.png?signature=private';
  for (const declaration of [
    `screen: {type: user, name: Cart, mock: '${url}', url: ${designLink}}\n`,
    `screen:\n  type: user\n  name: Cart\n  mock: &picture ${url}\n  url: ${designLink}\n`,
  ]) {
    for (const allowAbsolute of [true, false]) {
      const result = projectPrivateMockYaml(source + declaration, allowAbsolute);
      assert.equal(result.kind, 'model');
      assert.equal(result.privateReference, allowAbsolute ? url : undefined);
      assert.deepEqual(parse(result.modelText), expected);
    }
  }
  // Writing the image as the design link too is the author's own publication of it.
  const linked = projectPrivateMockYaml(`${source}screen: {type: user, name: Cart, mock: '${url}', url: '${url}'}\n`);
  assert.equal(linked.kind, 'model');
  assert.equal(parse(linked.modelText).screen.url, url);
});
