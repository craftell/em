import { spawn } from 'node:child_process';
import { bindMockScope } from './screen-mock-scope.mjs';

export const maxMockBytes = 2 * 1024 * 1024;
const nativeFailure = { 2: 'reader-unavailable', 3: 'missing', 4: 'file-limit', 5: 'invalid-image' };

function readNative(executable, fd, name, signal) {
  if (signal.aborted) return Promise.resolve('unreadable');
  return new Promise(resolve => {
    const child = spawn(executable, [name], { env: {}, stdio: ['ignore', 'pipe', 'ignore', fd] });
    const chunks = [];
    let length = 0;
    let failure;
    const cancel = () => {
      failure ??= 'unreadable';
      child.kill('SIGKILL');
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    child.once('error', () => { failure ??= 'unreadable'; });
    child.stdout.once('error', cancel);
    child.stdout.on('data', chunk => {
      if (failure) return;
      length += chunk.byteLength;
      if (length > maxMockBytes) {
        failure = 'file-limit';
        cancel();
      } else {
        chunks.push(chunk);
      }
    });
    child.once('close', (code, killed) => {
      signal.removeEventListener('abort', cancel);
      resolve(failure ?? (code === 0 && !killed && length ? Buffer.concat(chunks, length) : nativeFailure[code] ?? 'unreadable'));
    });
  });
}

// Shared by both readers: the reference is bound to the approved folder, and close waits for reads in flight.
export function mockDirectory({ projectRoot, bind, read, release = async () => {} }) {
  const lifetime = new AbortController();
  const pending = new Set();
  let closing;
  return {
    authorize(root, eventModelDir, reference) {
      if (closing || root !== projectRoot) return;
      const name = bind(eventModelDir, reference);
      if (!name) return;
      return {
        key: name,
        read(parent) {
          if (closing || parent.aborted) return Promise.resolve('unreadable');
          const signal = AbortSignal.any([parent, lifetime.signal]);
          const operation = Promise.resolve().then(async () => {
            if (closing || signal.aborted) return 'unreadable';
            const result = await read(name, signal);
            if (signal.aborted) return 'unreadable';
            if (!(result instanceof Uint8Array)) {
              return Object.values(nativeFailure).includes(result) ? result : 'unreadable';
            }
            return result.byteLength > maxMockBytes ? 'file-limit' : result;
          }).catch(() => 'unreadable').finally(() => { pending.delete(operation); });
          pending.add(operation);
          return operation;
        },
      };
    },
    close() {
      closing ??= Promise.resolve().then(async () => {
        lifetime.abort();
        await Promise.allSettled(pending);
        await release();
      });
      return closing;
    },
  };
}

// Ownership transfers on success. The trusted launcher obtains the directory handle and its names before reading model YAML.
export function takeLinuxMockDirectory({ projectRoot, approvedDirectory, handle, executable }, {
  transport = readNative, platform = process.platform,
} = {}) {
  if (platform !== 'linux' || !Number.isInteger(handle?.fd) || handle.fd < 3 || typeof handle.close !== 'function') return;
  return mockDirectory({
    projectRoot,
    bind: (eventModelDir, reference) => bindMockScope({ projectRoot, eventModelDir, approvedDirectory })?.(reference),
    read: (name, signal) => transport(executable, handle.fd, name, signal),
    release: () => handle.close(),
  });
}
