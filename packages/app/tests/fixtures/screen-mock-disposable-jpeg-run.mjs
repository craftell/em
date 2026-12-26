import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkReaderOpens, openCalls, unavailableErrors } from '../../../../scripts/screen-mock-reader-trace.mjs';

export function liveEvidenceDirectory(env) {
  if (env.EMVIZ_DISPOSABLE_JPEG_LIVE !== '1') return;
  if (!env.EMVIZ_EVIDENCE_DIR) throw new Error('Set EMVIZ_EVIDENCE_DIR before running the disposable JPEG live check.');
  return env.EMVIZ_EVIDENCE_DIR;
}

export async function stopOwnedCli(child, closed, grace = 3000, force = 2000) {
  async function beforeDeadline(ms) {
    const timer = new AbortController();
    try {
      return await Promise.race([closed, delay(ms, null, { signal: timer.signal, ref: false })]);
    } finally {
      timer.abort();
    }
  }
  child.kill('SIGTERM');
  const graceful = await beforeDeadline(grace);
  if (graceful) return { forced: false, exit: graceful };
  child.kill('SIGKILL');
  const exit = await beforeDeadline(force);
  if (!exit) throw new Error('The owned CLI did not exit after SIGKILL.');
  return { forced: true, exit };
}

export async function finishDisposableRun({ stop, preserve, close, remove }) {
  try { await stop(); }
  finally {
    try { await preserve(); }
    finally {
      try { await close(); }
      finally { await remove(); }
    }
  }
}

export function describeReaderAttempt(receipt, trace, fixture) {
  const lines = trace.split('\n').filter(Boolean);
  const [exec = '', ...rest] = lines;
  const executed = exec.startsWith(`execve("${fixture.reader}", `) && / = 0$/.test(exec);
  const opens = executed ? rest : lines.filter(line => !line.startsWith('execve('));
  const errno = line => / = -1 ([A-Z][A-Z0-9_]+)\b/.exec(line)?.[1];
  const failure = errno(opens.find(line => line.startsWith('openat2(')) ?? '');
  let outcome = executed ? 'reader-failed' : 'reader-start-unconfirmed';
  if (executed && (receipt.status === 0 || (receipt.status === 2 && unavailableErrors.has(failure)))) {
    try {
      checkReaderOpens(opens, fixture.mocks, 'cart.jpg', receipt.status === 2 ? failure : undefined);
      outcome = receipt.status === 2 && !receipt.bytes ? 'os-unavailable' : receipt.verified ? 'read' : 'image-mismatch';
    } catch {
      outcome = 'unexpected-opens';
    }
  }
  return { ...receipt, executed, outcome, opens: opens.map(line => {
    const call = /^(\w+)\(/.exec(line)?.[1];
    const target = line.includes(`"cart.jpg"`) && line.includes(`<${fixture.mocks}>`) ? 'approved-lookup' :
      line.includes('"/proc/self/fd"') ? 'procfs' : line.endsWith(`<${join(fixture.mocks, 'cart.jpg')}>`) ? 'image-descriptor' : 'other';
    return { call: openCalls.split(',').includes(call) ? call : 'other', target, errno: errno(line) ?? null,
      policy: ['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV'].filter(flag => line.includes(flag)) };
  }) };
}

export async function readReaderAttempts(scratch, fixture) {
  const attempts = [];
  for (const name of (await readdir(scratch)).filter(name => /^reader-\d+\.json$/.test(name)).sort()) {
    const path = join(scratch, name);
    const receipt = JSON.parse(await readFile(path, 'utf8'));
    const trace = await readFile(path.replace(/\.json$/, '.trace'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    attempts.push(describeReaderAttempt(receipt, trace, fixture));
  }
  return attempts.sort((a, b) => a.attempt - b.attempt);
}

export async function preserveReaderReport(evidence, scratch, fixture, shutdown, observed) {
  const attempts = observed ?? await readReaderAttempts(scratch, fixture);
  await writeFile(join(evidence, 'reader-observation.json'), JSON.stringify({ shutdown, attempts }, null, 2) + '\n');
}
