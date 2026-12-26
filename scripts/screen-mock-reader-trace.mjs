import assert from 'node:assert/strict';
import { join } from 'node:path';

export const openCalls = 'open,openat,openat2,creat,open_by_handle_at';
export const unavailableErrors = new Set(['ENOSYS', 'EINVAL', 'EPERM']);

const descriptor = line => /\) = (\d+)<([^>]+)>$/.exec(line);

export function checkReaderOpens(opens, directory, reference, lookupError) {
  const [lookup, descriptorDir, reopen] = opens;
  assert.ok(lookup?.startsWith(`openat2(3<${directory}>, "${reference}", `),
    'The first open must be the constrained lookup at the approved root descriptor.');
  assert.ok(/flags=([^,}]+)/.exec(lookup)?.[1].split('|').includes('O_PATH'), 'Select the inode without opening it for reading.');
  assert.deepEqual(new Set(/resolve=([^,}]+)/.exec(lookup)?.[1].split('|')),
    new Set(['RESOLVE_BENEATH', 'RESOLVE_NO_SYMLINKS', 'RESOLVE_NO_XDEV']), 'The kernel constrains the lookup.');
  if (lookupError) {
    assert.match(lookup, new RegExp(` = -1 ${lookupError}\\b`));
    assert.equal(opens.length, 1, 'An unavailable lookup must be the only open attempt.');
    return;
  }
  assert.equal(opens.length, 3, 'Only the constrained lookup and its procfs reopen may open files.');
  const selected = descriptor(lookup);
  assert.equal(selected?.[2], join(directory, reference), 'The constrained lookup selected the approved image.');
  assert.match(descriptorDir, /^(?:open\(|openat\(AT_FDCWD(?:<[^>]+>)?, )"\/proc\/self\/fd", /);
  const proc = descriptor(descriptorDir);
  assert.match(proc?.[2] ?? '', /^\/proc\/\d+\/fd$/);
  assert.ok(reopen.startsWith(`openat(${proc[1]}<${proc[2]}>, "${selected[1]}", `),
    'The reader must reopen the image by its selected descriptor, not its model path.');
  assert.equal(descriptor(reopen)?.[2], selected[2], 'The reopened descriptor refers to the same image.');
}
