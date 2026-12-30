// The viewer bundles this file for the browser, so it cannot import Node modules.
export const unambiguous = segment => segment !== '' && segment !== '.' && segment !== '..' &&
  !/[\\:%?#\u0000-\u001f\u007f]|[ .]$/u.test(segment);

export function imageName(name) {
  return /\.(?:png|jpe?g|svg)$/i.test(name) && name.split('/').every(unambiguous);
}

export function isLinuxAbsoluteMock(reference) {
  return typeof reference === 'string' && reference.startsWith('/') && imageName(reference.slice(1));
}
