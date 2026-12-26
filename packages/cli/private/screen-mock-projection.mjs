import { isCollection, isMap, isScalar, parseDocument, stringify } from 'yaml';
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

export function projectPrivateMockYaml(text) {
  try {
    const document = parseDocument(text, { prettyErrors: false });
    if (document.errors.length || document.warnings.length) return { kind: 'blocked', reason: 'invalid-yaml' };
    const model = document.toJS();
    const screen = model?.screen;
    if (!screen || !Object.hasOwn(screen, 'mock')) return { kind: 'model', modelText: text };
    const reference = screen.mock;
    if (typeof reference === 'string' && !isProtectedLocator(reference)) {
      return { kind: 'model', modelText: text };
    }
    const absolute = screen.type !== 'system' && isLinuxAbsoluteMock(reference);
    const { mock: _locator, ...visibleScreen } = screen;
    const visible = { ...model, screen: absolute ? visibleScreen : { ...visibleScreen, mock: null } };
    if (someText(reference, isProtectedLocator)) {
      const authoredScreen = document.get('screen', true);
      const authoredMock = isMap(authoredScreen) && authoredScreen.get('mock', true);
      // A protected locator with an indirect owner may also appear outside screen.mock.
      if (!isMap(authoredScreen) || authoredScreen.anchor ||
          !(isScalar(authoredMock) || isCollection(authoredMock)) || authoredMock.anchor ||
          someText(reference, locator => isProtectedLocator(locator) && someText(visible, text => text.includes(locator)))) {
        return { kind: 'blocked', reason: 'unsupported-mock' };
      }
    }
    return { kind: 'model', modelText: stringify(visible), ...(absolute ? { privateReference: reference } : {}) };
  } catch {
    // A parser exception can quote the input. Do not expose it to the caller.
    return { kind: 'blocked', reason: 'invalid-yaml' };
  }
}
