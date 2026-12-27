import { isCollection, isMap, isScalar, LineCounter, parseDocument, stringify } from 'yaml';
import { isLinuxAbsoluteMock } from './screen-mock-scope.mjs';

const isProtectedLocator = text => /^\s*(?:[/\\]|[A-Za-z][A-Za-z\d+.-]*:)/u.test(text);

function someText(root, matches) {
  const seen = new Set();
  function visit(value) {
    if (typeof value === 'string') return matches(value);
    if (!value || typeof value !== 'object' || seen.has(value)) return false;
    seen.add(value);
    return Object.entries(value).some(([key, item]) => matches(key) || visit(item));
  }
  return visit(root);
}

function matchLocators(locators) {
  if (locators.size === 1) {
    const [locator] = locators;
    return text => text.includes(locator);
  }

  // Most trie states have one edge. Index extra edges separately and keep the per-character data compact.
  let capacity = 1;
  for (const locator of locators) capacity += locator.length;
  const unit = new Uint16Array(capacity);
  const child = new Uint32Array(capacity);
  const sibling = new Uint32Array(capacity);
  const suffix = new Uint32Array(capacity);
  const endsMatch = new Uint8Array(capacity);
  const extraEdges = new Map();
  const edgeKey = (state, code) => state * 0x10000 + code;
  const edge = (state, code) => {
    const first = child[state];
    return !first || unit[first] === code ? first : extraEdges.get(edgeKey(state, code)) ?? 0;
  };
  let states = 1;
  for (const locator of locators) {
    let state = 0;
    for (let i = 0; i < locator.length; i++) {
      const code = locator.charCodeAt(i);
      let next = edge(state, code);
      if (!next) {
        next = states++;
        unit[next] = code;
        const first = child[state];
        if (first) {
          sibling[next] = sibling[first];
          sibling[first] = next;
          extraEdges.set(edgeKey(state, code), next);
        } else child[state] = next;
      }
      state = next;
    }
    endsMatch[state] = 1;
  }

  // A failed edge resumes at the longest matching suffix without rereading text (Aho–Corasick).
  function advance(state, code) {
    let next = edge(state, code);
    while (!next && state) {
      state = suffix[state];
      next = edge(state, code);
    }
    return next;
  }
  const queue = new Uint32Array(states);
  for (let read = 0, write = 1; read < write; read++) {
    const state = queue[read];
    for (let next = child[state]; next; next = sibling[next]) {
      suffix[next] = state ? advance(suffix[state], unit[next]) : 0;
      endsMatch[next] ||= endsMatch[suffix[next]];
      queue[write++] = next;
    }
  }

  return text => {
    let state = 0;
    for (let i = 0; i < text.length; i++) {
      state = advance(state, text.charCodeAt(i));
      if (endsMatch[state]) return true;
    }
    return false;
  };
}

export function projectPrivateMockYaml(text, allowAbsolute = true) {
  try {
    const lines = new LineCounter();
    const document = parseDocument(text, { prettyErrors: false, lineCounter: lines });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) return { kind: 'blocked', reason: 'invalid-yaml', position: lines.linePos(issue.pos[0]) };
    const model = document.toJS();
    const screen = model?.screen;
    if (!screen || !Object.hasOwn(screen, 'mock')) return { kind: 'model', modelText: text };
    const reference = screen.mock;
    if (typeof reference === 'string' && !isProtectedLocator(reference)) {
      return { kind: 'model', modelText: text };
    }
    const absolute = allowAbsolute && screen.type !== 'system' && isLinuxAbsoluteMock(reference);
    const { mock: _locator, ...visibleScreen } = screen;
    const visible = { ...model, screen: absolute ? visibleScreen : { ...visibleScreen, mock: null } };
    const locators = new Set();
    someText(reference, value => {
      if (isProtectedLocator(value)) locators.add(value);
      return false;
    });
    if (!allowAbsolute && !locators.size) return { kind: 'model', modelText: text };
    if (locators.size) {
      const authoredScreen = document.get('screen', true);
      const authoredMock = isMap(authoredScreen) && authoredScreen.get('mock', true);
      // A protected locator with an indirect owner may also appear outside screen.mock.
      if (!isMap(authoredScreen) || authoredScreen.anchor ||
          !(isScalar(authoredMock) || isCollection(authoredMock)) || authoredMock.anchor ||
          someText(visible, matchLocators(locators))) {
        return { kind: 'blocked', reason: 'unsupported-mock' };
      }
    }
    return { kind: 'model', modelText: stringify(visible), ...(absolute ? { privateReference: reference } : {}) };
  } catch {
    // A parser exception can quote the input. Do not expose it to the caller.
    return { kind: 'blocked', reason: 'invalid-yaml' };
  }
}
