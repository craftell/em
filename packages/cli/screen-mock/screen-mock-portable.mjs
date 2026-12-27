// The macOS and Windows reader, built only on Node's file calls. It checks the path, opens, then checks
// again, so unlike the Linux reader it cannot pin a lookup against a process that swaps folders meanwhile.
import fs from 'node:fs';
import path from 'node:path';
import { maxMockBytes, mockDirectory } from './screen-mock-reader.mjs';
import { bindMockScope } from './screen-mock-scope.mjs';

// The name binding works on slash paths; a Windows drive path becomes "/C:/...".
const slashed = value => path.sep === '\\' ? `/${value.replaceAll('\\', '/')}` : value;
// macOS can store a name in another Unicode form than the model spells it.
const form = value => value.normalize('NFC');
const sameEntry = (a, b) => a.dev === b.dev && a.ino === b.ino;

async function grant(directory, files) {
  try {
    // The Linux launcher refuses a link anywhere in the chosen folder's path.
    for (let part = directory; part !== path.dirname(part); part = path.dirname(part)) {
      if ((await files.lstat(part)).isSymbolicLink()) return;
    }
    const real = await files.realpath(directory);
    const stat = await files.lstat(real, { bigint: true });
    if (stat.isDirectory()) return { path: real, dev: stat.dev, ino: stat.ino };
  } catch {}
}

// Returns the entry only when every step from the approved folder is a real folder on its volume and
// the last one is a regular file spelled exactly as named.
async function select(root, name, files) {
  const folder = await files.lstat(root.path, { bigint: true });
  if (!folder.isDirectory() || !sameEntry(folder, root)) return 'unreadable';
  const segments = name.split('/');
  let file = root.path;
  let entry;
  for (const [index, segment] of segments.entries()) {
    file = path.join(file, segment);
    entry = await files.lstat(file, { bigint: true });
    if (entry.isSymbolicLink() || entry.dev !== root.dev) return 'unreadable';
    if (index < segments.length - 1 ? !entry.isDirectory() : !entry.isFile()) return 'unreadable';
  }
  const real = form(await files.realpath(file));
  if (real !== form(file)) {
    // Another letter case names no file on Linux, so it names none here.
    return real.toLowerCase() === form(file).toLowerCase() ? 'missing' : 'unreadable';
  }
  return { file, entry };
}

async function readImage(root, name, signal, files) {
  let handle;
  try {
    const selected = await select(root, name, files);
    if (typeof selected === 'string') return selected;
    if (signal.aborted) return 'unreadable';
    handle = await files.open(selected.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || !sameEntry(opened, selected.entry)) return 'unreadable';
    const again = await select(root, name, files);
    if (typeof again === 'string' || !sameEntry(opened, again.entry)) return 'unreadable';
    // One byte past the limit is enough for the shared check to refuse the file.
    const bytes = Buffer.alloc(maxMockBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      if (signal.aborted) return 'unreadable';
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    return length ? Buffer.from(bytes.subarray(0, length)) : 'invalid-image';
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'unreadable';
  } finally {
    await handle?.close();
  }
}

export async function takePortableMockDirectory({ projectRoot, approvedDirectory }, { files = fs.promises } = {}) {
  const root = await grant(approvedDirectory, files);
  if (!root) return;
  const project = await files.realpath(projectRoot);
  return mockDirectory({
    projectRoot,
    bind: (eventModelDir, reference) => bindMockScope({
      projectRoot: slashed(project), eventModelDir, approvedDirectory: slashed(root.path),
    })?.(reference),
    read: (name, signal) => readImage(root, name, signal, files),
  });
}
