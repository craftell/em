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
    '-qq', '-y', '-o', traceFile, '-e', 'trace=open,openat,openat2,creat,open_by_handle_at',
    ...inject, binary, reference,
  ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', directory] });
  const trace = readFileSync(traceFile, 'utf8').split('\n').filter(Boolean);
  const [lookup, descriptorDir, reopen] = trace;
  assert.ok(lookup?.startsWith(`openat2(3<${mocks}>, "${reference}", `),
    'The first open must be the constrained lookup at the approved root descriptor.');
  const resolve = /resolve=([^,}]+)/.exec(lookup)?.[1];
  assert.deepEqual(new Set(resolve?.split('|')), new Set(['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV']),
    'The kernel constrains the lookup.');

  if (lookupError) {
    assert.match(lookup, new RegExp(` = -1 ${lookupError} .*\\(INJECTED\\)$`));
    assert.equal(trace.length, 1, 'An unavailable lookup must be the only open attempt.');
  } else {
    assert.equal(trace.length, 3, 'Only the constrained lookup and its procfs reopen may open files.');
    const selected = openedDescriptor(lookup);
    assert.equal(selected?.[2], `${mocks}/${reference}`, 'The constrained lookup selected the approved image.');
    assert.match(descriptorDir, /^(?:open\(|openat\(AT_FDCWD(?:<[^>]+>)?, )"\/proc\/self\/fd", /);
    const proc = openedDescriptor(descriptorDir);
    assert.match(proc?.[2] ?? '', /^\/proc\/\d+\/fd$/);
    assert.ok(reopen.startsWith(`openat(${proc[1]}<${proc[2]}>, "${selected[1]}", `),
      'The reader must reopen the image by its selected descriptor, not its model path.');
    assert.equal(openedDescriptor(reopen)?.[2], selected[2], 'The reopened descriptor refers to the same image.');
  }
  return { result, opens: trace.map(line => line.replaceAll(root, '[fixture]').replace(/\/proc\/\d+\/fd/g, '/proc/[reader]/fd')) };
}

function openedDescriptor(line) {
  return /\) = (\d+)<([^>]+)>$/.exec(line);
}

try {
  // Static linking removes loader opens so the complete trace belongs to the reader.
  const built = launch('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror', '-O2', '-static', '-o', binary, source]);
  assert.equal(built.status, 0, built.stderr.toString());
  mkdirSync(join(mocks, 'checkout'), { recursive: true });
  for (const [reference, image] of examples) writeFileSync(join(mocks, reference), image);
  const directory = openSync(mocks, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    for (const [reference, image] of examples) {
      for (const lookupError of ['ENOSYS', 'EINVAL', 'EPERM', undefined]) {
        const { result, opens } = traceRead(directory, reference, lookupError);
        const observed = { reference, lookupError, status: result.status, bytes: result.stdout.length, opens };
        if (lookupError) {
          assert.equal(result.status, 2, 'The reader reports unavailable when constrained lookup is not usable.');
          assert.equal(result.stdout.length, 0, 'Unavailable readers emit no image bytes.');
          console.log(JSON.stringify(observed));
        } else {
          assert.equal(result.status, 0, result.stderr.toString());
          assert.deepEqual(result.stdout, image, 'The reader returns the authorized picture unchanged.');
          console.log(JSON.stringify({ ...observed, sha256: createHash('sha256').update(result.stdout).digest('hex') }));
        }
      }
    }
  } finally {
    closeSync(directory);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
