import { isMockUrl } from '@emviz/parser/screen-mock-view';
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

// Messages for the other yaml codes can quote the source. UNEXPECTED_TOKEN quotes it only after a colon.
const fixedMessages = new Set(['ALIAS_PROPS', 'BAD_ALIAS', 'BAD_INDENT', 'BAD_PROP_ORDER', 'BAD_SCALAR_START',
  'BLOCK_AS_IMPLICIT_KEY', 'BLOCK_IN_FLOW', 'DUPLICATE_KEY', 'IMPOSSIBLE', 'KEY_OVER_1024_CHARS', 'MISSING_CHAR',
  'MULTILINE_IMPLICIT_KEY', 'MULTIPLE_ANCHORS', 'MULTIPLE_DOCS', 'MULTIPLE_TAGS', 'NON_STRING_KEY', 'TAB_AS_INDENT']);
const replacements = { BAD_DIRECTIVE: 'Invalid YAML directive', BAD_DQ_ESCAPE: 'Invalid escape sequence',
  TAG_RESOLVE_FAILED: 'Invalid or unsupported tag' };

const beforeQuote = message => message.split(/(?<=[\w)]): /u, 1)[0];

function publicCause({ code, message }) {
  if (fixedMessages.has(code)) return message;
  return code === 'UNEXPECTED_TOKEN' ? beforeQuote(message) : replacements[code] ?? 'Invalid YAML';
}

const looksProtected = /[A-Za-z][A-Za-z\d+.-]*:\/\/|(?:^|\s)(?:[/\\]|[A-Za-z]:\\)/u;

const isPrivateMockValue = value => isProtectedLocator(value) || isMockUrl(value);

/** What a file's `screen.mock` keeps private, to be looked for in every text shown beside it. */
export function privateMockValues(content) {
  const values = new Set();
  try {
    someText(parseDocument(content).toJS()?.screen?.mock, value => {
      if (isPrivateMockValue(value)) values.add(value);
      return false;
    });
  } catch {
    // A file that cannot be read here is blocked by the projection, so none of its own text is shown.
  }
  return values;
}

/**
 * The authored YAML with only what must stay private blanked, so that a person can still compare the order of
 * lines and the comments. `values` are private values of any version shown beside it. `text` is absent when no
 * such blanking is safe.
 */
export function maskPrivateMockText(content, values = privateMockValues(content)) {
  const projected = projectPrivateMockYaml(content, false);
  if (projected.kind === 'blocked') return { hidden: true };
  try {
    let text = content;
    if (projected.modelText !== content) {
      const [start, end] = parseDocument(content).get('screen', true).get('mock', true).range;
      text = content.slice(0, start) + '<hidden>' + (content.slice(start, end).endsWith('\n') ? '\n' : '') + content.slice(end);
    }
    if (values.size) {
      // A comment beside a private Mock can repeat an earlier one.
      text = text.replace(/(^|\s)#(.*)$/gmu, (line, space, comment) => looksProtected.test(comment) ? space + '# <hidden>' : line);
    }
    const carries = candidate => [...values].some(value => candidate.includes(value));
    if (carries(text) || (values.size && someText(parseDocument(text).toJS(), carries))) return { hidden: true };
    return { text, hidden: text !== content };
  } catch {
    return { hidden: true };
  }
}

export function projectPrivateMockYaml(text, allowAbsolute = true) {
  try {
    const lines = new LineCounter();
    const document = parseDocument(text, { prettyErrors: false, lineCounter: lines });
    const issue = document.errors[0];
    if (issue) return { kind: 'blocked', reason: 'invalid-yaml', cause: publicCause(issue), position: lines.linePos(issue.pos[0]) };
    const model = document.toJS();
    const screen = model?.screen;
    if (!screen || !Object.hasOwn(screen, 'mock')) return { kind: 'model', modelText: text };
    const reference = screen.mock;
    if (screen.type !== 'system' && isMockUrl(reference)) {
      // A URL can carry a signed query. The model and Agent never need it, and another field may repeat it on purpose.
      const { mock: _url, ...urlScreen } = screen;
      return { kind: 'model', modelText: stringify({ ...model, screen: urlScreen }),
        ...(allowAbsolute ? { privateReference: reference } : {}) };
    }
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
  } catch (error) {
    // A parser exception can quote the input. Do not expose it to the caller. yaml uses ReferenceError for alias mistakes.
    return { kind: 'blocked', reason: 'invalid-yaml', cause: error instanceof ReferenceError ? beforeQuote(error.message) : 'Invalid YAML' };
  }
}
