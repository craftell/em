import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, openSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openCalls } from '../../../../scripts/screen-mock-reader-trace.mjs';

const fixture = __EMVIZ_DISPOSABLE_JPEG__;
let attempts = 0;

export function projectScreenMockSource(root) {
  if (process.platform !== 'linux' || root !== fixture.project) return;
  return async (reference, limit, signal) => {
    if (reference !== 'event-model/mocks/cart.jpg') return 'missing';
    signal.throwIfAborted();
    const log = join(dirname(fixture.reader), `reader-${++attempts}`);
    const receipt = { attempt: attempts, status: null, signal: null, error: null, bytes: 0, verified: false };
    const record = () => writeFileSync(`${log}.json`, JSON.stringify(receipt));
    record();
    let directory;
    try {
      // Neither the approved descriptor nor the name passed to the native reader comes from the model.
      directory = openSync(fixture.mocks, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      const result = spawnSync('strace', [
        '-qq', '-y', '-o', `${log}.trace`, '-e', `trace=execve,${openCalls}`, fixture.reader, 'cart.jpg',
      ], { stdio: ['ignore', 'pipe', 'ignore', directory], timeout: 2000, maxBuffer: limit });
      Object.assign(receipt, { status: result.status, signal: result.signal, error: result.error?.code ?? null,
        bytes: result.stdout?.length ?? 0 });
      if (result.error || result.status !== 0) return 'unreadable';
      // The generated digest authorizes this fixture's bytes, not arbitrary JPEG content.
      receipt.verified = createHash('sha256').update(result.stdout).digest('hex') === fixture.sha256;
      if (!receipt.verified) return 'invalid-image';
      return { mime: 'image/jpeg', bytes: result.stdout };
    } catch (error) {
      receipt.error = error.code ?? 'READER_ERROR';
      return 'unreadable';
    } finally {
      try { record(); }
      finally { if (directory !== undefined) closeSync(directory); }
    }
  };
}
