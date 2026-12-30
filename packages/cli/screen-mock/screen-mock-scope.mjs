import { posix as path } from 'node:path';
import { imageName, isLinuxAbsoluteMock, unambiguous } from './screen-mock-name.mjs';

function directory(value) {
  return typeof value === 'string' && value.startsWith('/') && value.slice(1).split('/').every(segment =>
    segment !== '' && segment !== '.' && segment !== '..' && !/[\\\u0000-\u001f\u007f]/u.test(segment));
}

// The returned names can be used only with the descriptor for this same approved directory.
export function bindMockScope({ projectRoot, eventModelDir, approvedDirectory }) {
  if (!directory(projectRoot) || !directory(approvedDirectory) || typeof eventModelDir !== 'string' ||
      eventModelDir.startsWith('/')) return;
  const modelParts = eventModelDir.split('/').filter(part => part !== '' && part !== '.');
  if (!modelParts.every(unambiguous)) return;
  const relativeBase = path.join(projectRoot, modelParts.join('/'), 'mocks');

  return reference => {
    if (typeof reference !== 'string') return;
    const absolute = reference.startsWith('/');
    if (!(absolute ? isLinuxAbsoluteMock(reference) : imageName(reference))) return;
    const candidate = absolute ? reference : path.join(relativeBase, reference);
    const name = path.relative(approvedDirectory, candidate);
    if (name.split('/').every(unambiguous)) return name;
  };
}
