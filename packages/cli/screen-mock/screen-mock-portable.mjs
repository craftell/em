// The macOS and Windows reader, built only on Node's file calls. It checks the path, opens, then checks
// again, so unlike the Linux reader it cannot pin a lookup against a process that swaps folders meanwhile.
import fs from 'node:fs';
import path from 'node:path';
import { maxMockBytes, mockDirectory } from './screen-mock-reader.mjs';
import { bindMockScope } from './screen-mock-scope.mjs';

// The name binding works on slash paths; a Windows drive path becomes "/C:/...".
const slashed = value => path.sep === '\\' ? `/${value.replaceAll('\\', '/')}` : value;
// macOS can store a name in another Unicode form than the model spells it.
const form = value => typeof value === 'string' ? value.normalize('NFC') : value;
const sameEntry = (a, b) => a.dev === b.dev && a.ino === b.ino;
const native = value => path.sep === '\\' ? value.slice(1) : value;

// Every folder on the way to `folder`, outermost first. lstat follows links in all but the last name, so a
// link must be refused at its own step, before anything below it is looked up.
function steps(folder) {
  const found = [];
  for (let part = folder; part !== path.dirname(part); part = path.dirname(part)) found.unshift(part);
  return found;
}

// Binds a declared mock to a name below the approved folder, keeping the declared spelling. A folder can be
// spelled in two Unicode forms, and only the filesystem knows whether both name it (macOS volumes differ),
// so another form counts only when the declared folder path finds the very folder that was approved.
function binder(root, project, identify) {
  const projectRoot = slashed(project), approvedDirectory = slashed(root.path);
  return (eventModelDir, reference) => {
    const bind = spell => bindMockScope({
      projectRoot: spell(projectRoot), eventModelDir: spell(eventModelDir), approvedDirectory: spell(approvedDirectory),
    })?.(spell(reference));
    const exact = bind(value => value);
    if (exact !== undefined) return exact;
    const composed = bind(form);
    if (composed === undefined) return;
    const declared = reference.startsWith('/') ? reference : path.posix.join(projectRoot, eventModelDir, 'mocks', reference);
    const parts = declared.split('/');
    const depth = composed.split('/').length;
    try {
      let folder;
      for (const step of steps(native(parts.slice(0, -depth).join('/')))) {
        folder = identify(step);
        if (folder.isSymbolicLink()) return;
      }
      if (!folder || !sameEntry(folder, root)) return;
    } catch {
      return;
    }
    return parts.slice(-depth).join('/');
  };
}

async function grant(directory, files) {
  try {
    // The Linux launcher refuses a link anywhere in the chosen folder's path.
    for (const step of steps(directory)) {
      if ((await files.lstat(step)).isSymbolicLink()) return;
    }
    const real = await files.realpath(directory);
    const stat = await files.lstat(real, { bigint: true });
    if (stat.isDirectory()) return { path: real, dev: stat.dev, ino: stat.ino };
  } catch {}
}

// Returns the entry only when every step from the approved folder is spelled as named, is a real folder
// on its volume, and the last one is a regular file.
async function select(root, name, files) {
  const folder = await files.lstat(root.path, { bigint: true });
  if (!folder.isDirectory() || !sameEntry(folder, root)) return 'unreadable';
  const segments = name.split('/');
  let file = root.path;
  let entry;
  for (const [index, segment] of segments.entries()) {
    const parent = file;
    file = path.join(parent, segment);
    entry = await files.lstat(file, { bigint: true });
    // A filesystem that ignores letter case finds "Sub" for "sub". That names no file on Linux, so it names
    // none here, and it must be settled before the entry's type can decide the reason.
    if (!(await files.readdir(parent)).some(stored => form(stored) === form(segment))) return 'missing';
    if (entry.isSymbolicLink() || entry.dev !== root.dev) return 'unreadable';
    if (index < segments.length - 1 ? !entry.isDirectory() : !entry.isFile()) return 'unreadable';
  }
  if (form(await files.realpath(file)) !== form(file)) return 'unreadable';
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

export async function takePortableMockDirectory({ projectRoot, approvedDirectory }, {
  files = fs.promises, platform = process.platform, identify = name => fs.lstatSync(name, { bigint: true }),
} = {}) {
  // Looking up a network share path contacts the server, so it is refused before any file call.
  if (platform === 'win32' && /^[\\/]{2}/.test(approvedDirectory)) return;
  const root = await grant(approvedDirectory, files);
  if (!root) return;
  const project = await files.realpath(projectRoot);
  return mockDirectory({
    projectRoot,
    bind: binder(root, project, identify),
    read: (name, signal) => readImage(root, name, signal, files),
  });
}
