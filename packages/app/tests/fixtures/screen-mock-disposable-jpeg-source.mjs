import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, openSync } from 'node:fs';

const fixture = __EMVIZ_DISPOSABLE_JPEG__;

export function projectScreenMockSource(root) {
  if (process.platform !== 'linux' || root !== fixture.project) return;
  return async (reference, limit, signal) => {
    if (reference !== 'event-model/mocks/cart.jpg') return 'missing';
    signal.throwIfAborted();
    // Neither the approved descriptor nor the name passed to the native reader comes from the model.
    const directory = openSync(fixture.mocks, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const result = spawnSync('strace', [
        '-qq', '-y', '-A', '-o', fixture.trace,
        '-e', 'trace=open,openat,openat2,creat,open_by_handle_at', fixture.reader, 'cart.jpg',
      ], { stdio: ['ignore', 'pipe', 'ignore', directory], timeout: 2000, maxBuffer: limit });
      if (result.error || result.status !== 0) return 'unreadable';
      // The generated digest authorizes this fixture's bytes, not arbitrary JPEG content.
      if (createHash('sha256').update(result.stdout).digest('hex') !== fixture.sha256) return 'invalid-image';
      return { mime: 'image/jpeg', bytes: result.stdout };
    } finally {
      closeSync(directory);
    }
  };
}
