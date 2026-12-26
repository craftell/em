import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

assert.equal(process.platform, 'linux', 'The isolated proof needs Linux and openat2.');
const root = mkdtempSync(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-local-mock-'));
const binary = join(root, 'reader');
const mocks = join(root, 'mocks');
const source = fileURLToPath(new URL('../packages/cli/native/screen-mock-local.c', import.meta.url));
const fixture = (title, detail) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="280" height="90">
<rect width="280" height="90" fill="#eef4ff"/><text x="16" y="34" font-size="20">${title}</text>
<text x="16" y="64" font-size="14">${detail}</text></svg>\n`);
const examples = new Map([
  ['cart.svg', fixture('Shopping cart', 'Coffee beans × 1')],
  ['checkout/summary.svg', fixture('Order summary', 'Total: $18.00')],
]);

function launch(command, args, options) {
  const result = spawnSync(command, args, { timeout: 10_000, maxBuffer: 3 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  assert.equal(result.signal, null, `${command} terminated by a signal`);
  return result;
}

function traceRead(directory, reference, lookupError) {
  const traceFile = join(root, 'trace.log');
  const inject = lookupError ? ['-e', `inject=openat2:error=${lookupError}`] : [];
  const result = launch('strace', [
    '-qq', '-y', '-o', traceFile, '-e', 'trace=open,openat,openat2',
    ...inject, binary, reference,
  ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', directory] });
  const trace = readFileSync(traceFile, 'utf8').split('\n').filter(Boolean);
  const index = trace.findIndex(line => line.startsWith('openat2('));
  assert.notEqual(index, -1, 'The reader asked the kernel for a confined lookup.');
  const lookup = trace[index];
  assert.ok(lookup.startsWith(`openat2(3<${mocks}>, "${reference}", `), 'Lookup starts at the approved root descriptor.');
  const resolve = /resolve=([^,}]+)/.exec(lookup)?.[1];
  assert.deepEqual(new Set(resolve?.split('|')), new Set(['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV']),
    'The kernel constrains the lookup.');
  return { result, lookup: lookup.replaceAll(root, '[fixture]'), laterOpens: trace.slice(index + 1) };
}

try {
  const built = launch('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror', '-O2', '-o', binary, source]);
  assert.equal(built.status, 0, built.stderr.toString());
  mkdirSync(join(mocks, 'checkout'), { recursive: true });
  for (const [reference, image] of examples) writeFileSync(join(mocks, reference), image);
  const directory = openSync(mocks, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    for (const [reference, image] of examples) {
      const { result, lookup } = traceRead(directory, reference);
      assert.equal(result.status, 0, result.stderr.toString());
      assert.deepEqual(result.stdout, image, 'The reader returns the authorized picture unchanged.');
      assert.match(lookup, / = \d+</, 'The restricted syscall selected the file.');
      console.log(JSON.stringify({ reference, lookup, status: result.status, bytes: result.stdout.length,
        sha256: createHash('sha256').update(result.stdout).digest('hex') }));
      for (const lookupError of ['ENOSYS', 'EINVAL', 'EPERM']) {
        const denied = traceRead(directory, reference, lookupError);
        assert.match(denied.lookup, new RegExp(` = -1 ${lookupError} .*\\(INJECTED\\)$`));
        assert.equal(denied.result.status, 2, 'The reader reports unavailable when constrained lookup is not usable.');
        assert.equal(denied.result.stdout.length, 0, 'Unavailable readers emit no image bytes.');
        assert.deepEqual(denied.laterOpens, [], 'Unavailable readers do not open a fallback path.');
        console.log(JSON.stringify({ reference, lookupError, lookup: denied.lookup, status: denied.result.status,
          bytes: denied.result.stdout.length, laterOpens: denied.laterOpens.length }));
      }
    }
  } finally {
    closeSync(directory);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
