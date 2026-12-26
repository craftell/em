import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  finishDisposableRun, liveEvidenceDirectory, preserveReaderReport, stopOwnedCli,
} from '../packages/app/tests/fixtures/screen-mock-disposable-jpeg-run.mjs';

// The consent is for the live run; it does not authorize an ordinary test invocation to read an image.
test('disposable JPEG requires an exact live opt-in and a place for evidence', () => {
  const directory = join(tmpdir(), 'emviz-evidence');
  for (const value of [undefined, '0', 'true']) {
    assert.equal(liveEvidenceDirectory({ EMVIZ_DISPOSABLE_JPEG_LIVE: value, EMVIZ_EVIDENCE_DIR: directory }), undefined);
  }
  assert.throws(() => liveEvidenceDirectory({ EMVIZ_DISPOSABLE_JPEG_LIVE: '1' }), /Set EMVIZ_EVIDENCE_DIR/);
  assert.equal(liveEvidenceDirectory({ EMVIZ_DISPOSABLE_JPEG_LIVE: '1', EMVIZ_EVIDENCE_DIR: directory }), directory);
});

// The Reader's failure report must distinguish a refused lookup from an unconfirmed launch.
test('failed Reader attempts survive scratch cleanup without retaining host paths', async () => {
  const root = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-reader-diagnostic-'));
  const scratch = join(root, 'scratch');
  const evidence = join(root, 'evidence');
  const fixture = { mocks: join(scratch, 'Checkout/event-model/mocks'), reader: join(scratch, 'reader') };
  try {
    await mkdir(scratch);
    await mkdir(evidence);
    const exec = `execve("${fixture.reader}", ["${fixture.reader}", "cart.jpg"], 0x123 /* 4 vars */) = 0`;
    const lookup = `openat2(3<${fixture.mocks}>, "cart.jpg", {flags=O_RDONLY|O_CLOEXEC|O_PATH, resolve=RESOLVE_NO_XDEV|RESOLVE_NO_SYMLINKS|RESOLVE_BENEATH}, 24) = -1 ENOSYS (Function not implemented)`;
    const outside = join(root, 'unrelated');
    const failure = new Error('Current did not display an image');
    for (const [attempt, status, error, trace] of [
      [1, 2, null, `${exec}\n${lookup}\n`],
      [2, null, 'ENOENT', null],
      [3, 2, null, `${exec}\nopenat(AT_FDCWD, "${outside}", O_RDONLY) = -1 ENOENT (No such file or directory)\n${lookup}\n`],
    ]) {
      const log = join(scratch, `reader-${attempt}`);
      await writeFile(`${log}.json`, JSON.stringify({ attempt, status, error, signal: null, bytes: 0, verified: false }));
      if (trace) await writeFile(`${log}.trace`, trace);
    }
    await assert.rejects(finishDisposableRun({
      stop: async () => { throw failure; },
      preserve: () => preserveReaderReport(evidence, scratch, fixture, undefined),
      close: async () => {},
      remove: () => rm(scratch, { recursive: true }),
    }), failure);
    await assert.rejects(stat(scratch), { code: 'ENOENT' });
    const text = await readFile(join(evidence, 'reader-observation.json'), 'utf8');
    assert.ok(!text.includes(root));
    const { attempts } = JSON.parse(text);
    assert.deepEqual(attempts.map(({ executed, outcome, status, error }) => [executed, outcome, status, error]), [
      [true, 'os-unavailable', 2, null],
      [false, 'reader-start-unconfirmed', null, 'ENOENT'],
      [true, 'unexpected-opens', 2, null],
    ]);
    assert.deepEqual(attempts[0].opens, [{ call: 'openat2', target: 'approved-lookup', errno: 'ENOSYS',
      policy: ['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV'] }]);
    assert.deepEqual(attempts[1].opens, []);
    assert.equal(attempts[2].opens[0].target, 'other');
  } finally {
    await rm(root, { recursive: true });
  }
});

// A server that ignores SIGTERM must exit before its fixture is removed.
test('the owned CLI is killed at the deadline and its fixture is removed', { skip: process.platform !== 'linux', timeout: 5000 }, async () => {
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-stubborn-cli-'));
  const child = spawn(process.execPath, ['-e', `
    process.on('SIGTERM', () => {});
    process.on('message', () => {});
    process.send('ready');
  `], { cwd: scratch, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const closed = once(child, 'close');
  let shutdown;
  try {
    const [ready] = await once(child, 'message');
    assert.equal(ready, 'ready');
    await finishDisposableRun({
      stop: async () => { shutdown = await stopOwnedCli(child, closed, 50, 1000); },
      preserve: async () => {},
      close: async () => {},
      remove: async () => {
        assert.equal(child.signalCode, 'SIGKILL', 'reap the owned process before deleting its fixture');
        await rm(scratch, { recursive: true });
      },
    });
    assert.deepEqual(shutdown, { forced: true, exit: [null, 'SIGKILL'] });
    await assert.rejects(stat(scratch), { code: 'ENOENT' });
  } finally {
    child.kill('SIGKILL');
    try { await closed; }
    finally { await rm(scratch, { recursive: true, force: true }); }
  }
});
