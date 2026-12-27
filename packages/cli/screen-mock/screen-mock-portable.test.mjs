// The macOS and Windows reader on a real filesystem. CI also runs this file on those two systems.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { takePortableMockDirectory } from './screen-mock-portable.mjs';

const limit = 2 * 1024 * 1024;
const scratch = [];
after(() => { for (const folder of scratch) fs.rmSync(folder, { recursive: true, force: true }); });

// A link to a folder is a junction on Windows, which needs no privilege; Linux and macOS ignore the type.
const linkFolder = (target, name) => fs.symlinkSync(target, name, 'junction');
const linkFile = (target, name) => fs.symlinkSync(target, name, 'file');

const file = size => ({ kind: 'file', size });
const folder = children => ({ kind: 'folder', children });
const link = (target, to) => ({ kind: 'link', target, to });
const tree = folder({
  'file.png': file(11), 'limit.png': file(limit), 'big.png': file(limit + 1), 'empty.png': file(0),
  'folder.png': folder({}),
  sub: folder({ 'file.png': file(12), deep: folder({ 'file.png': file(13) }) }),
  'link-in.png': link('file', 'file.png'), 'link-out.png': link('file', '../../../outside/secret.png'),
  'dir-in': link('folder', 'sub'), 'dir-out': link('folder', '../../../outside'),
});

function write(at, entry) {
  if (entry.kind === 'file') return fs.writeFileSync(at, Buffer.alloc(entry.size, path.basename(at)));
  if (entry.kind === 'link') return (entry.target === 'file' ? linkFile : linkFolder)(path.resolve(at, '..', entry.to), at);
  fs.mkdirSync(at, { recursive: true });
  for (const [name, child] of Object.entries(entry.children)) write(path.join(at, name), child);
}

function project() {
  // The system temporary folder is itself behind a link on macOS, which the reader refuses.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'emviz-mock-')));
  scratch.push(root);
  const approved = path.join(root, 'project', 'event-model', 'mocks');
  write(approved, tree);
  write(path.join(root, 'outside'), folder({ 'secret.png': file(21), 'file.png': file(22) }));
  return { root, approved, projectRoot: path.join(root, 'project') };
}

// Lookups below `base` as macOS and Windows make them: names that are equal under `key` find the stored entry.
function ignoring(base, key) {
  const stored = asked => {
    // Windows takes either separator, and the reader's folder walk asks with forward slashes.
    const name = path.normalize(asked);
    if (!name.startsWith(base + path.sep)) return name;
    let at = base;
    for (const segment of path.relative(base, name).split(path.sep)) {
      let names = [];
      try { names = fs.readdirSync(at); } catch {}
      at = path.join(at, names.includes(segment) ? segment : names.find(found => key(found) === key(segment)) ?? segment);
    }
    return at;
  };
  return {
    files: {
      lstat: async (name, options) => fs.promises.lstat(stored(name), options),
      realpath: async name => fs.promises.realpath(stored(name)),
      open: async (name, flags) => fs.promises.open(stored(name), flags),
      readdir: async name => fs.promises.readdir(stored(name)),
    },
    identify: name => fs.lstatSync(stored(name), { bigint: true }),
  };
}

async function open(at, options) {
  const reader = await takePortableMockDirectory({ projectRoot: at.projectRoot, approvedDirectory: at.approved }, options);
  assert.ok(reader, 'the folder is granted');
  // Bytes are reduced to their length: a failed assertion that prints a 2 MiB buffer uses gigabytes of memory.
  const read = async reference => {
    const result = await reader.authorize(at.projectRoot, 'event-model', reference)?.read(new AbortController().signal);
    return result instanceof Uint8Array ? result.length : result;
  };
  return { reader, read };
}

// What the request asks of a name, worked out from the tree's description alone.
function expected(segments) {
  let entry = tree;
  for (const [index, segment] of segments.entries()) {
    if (entry.kind !== 'folder') return 'unreadable';
    if (!Object.hasOwn(entry.children, segment)) return 'missing';
    entry = entry.children[segment];
    if (entry.kind === 'link') return 'unreadable';
    if (index === segments.length - 1 && entry.kind === 'folder') return 'unreadable';
  }
  if (entry.size > limit) return 'file-limit';
  return entry.size ? entry.size : 'invalid-image';
}

// Intent (serve shows mocks on macOS and Windows): only a regular file of at most 2 MiB inside the chosen folder, reached by its exact name
// through real folders and no link, yields bytes. Every name of one to three of these segments is tried.
for (const [lookup, files] of [['of the system', () => ({})], ['that ignores letter case', at => ignoring(at.root, name => name.toLowerCase())]]) {
  test(`on a lookup ${lookup}, every name of up to three segments reads only a real image inside the folder`, async () => {
    const segments = ['file.png', 'File.png', 'limit.png', 'big.png', 'empty.png', 'folder.png', 'sub', 'Sub',
      'deep', 'link-in.png', 'link-out.png', 'dir-in', 'dir-out', 'secret.png', 'missing.png'];
    let names = [[]];
    const all = [];
    for (let length = 1; length <= 3; length++) {
      names = names.flatMap(name => segments.map(segment => [...name, segment]));
      all.push(...names);
    }
    const at = project();
    const { reader, read } = await open(at, files(at));
    let tried = 0;
    for (const name of all.filter(name => name.at(-1).endsWith('.png'))) {
      assert.equal(await read(name.join('/')), expected(name), name.join('/'));
      tried++;
    }
    assert.equal(tried, 2410);
    await reader.close();
  });
}

// Intent (serve shows mocks on macOS and Windows): parent segments and outside absolute paths are never bound to the folder.
test('a name that leaves the folder is not authorized', async () => {
  const at = project();
  const { reader, read } = await open(at);
  for (const name of ['../mocks/file.png', 'sub/../../../../outside/secret.png', './file.png', 'sub//file.png',
    'sub\\file.png', path.join(at.root, 'outside', 'secret.png')]) {
    assert.equal(await read(name), undefined, name);
  }
  // Absolute mock paths are part of the macOS and Linux CLI; a Windows drive path is not accepted.
  if (process.platform !== 'win32') assert.equal(await read(path.join(at.approved, 'file.png')), 11);
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): the file is checked again after it is opened.
for (const [change, swap] of [
  ['another file', at => {
    fs.renameSync(path.join(at.approved, 'sub', 'file.png'), path.join(at.approved, 'sub', 'kept.png'));
    fs.writeFileSync(path.join(at.approved, 'sub', 'file.png'), 'other');
  }],
  ['a link to a file outside', at => {
    fs.renameSync(path.join(at.approved, 'sub', 'file.png'), path.join(at.approved, 'sub', 'kept.png'));
    linkFile(path.join(at.root, 'outside', 'secret.png'), path.join(at.approved, 'sub', 'file.png'));
  }],
  ['a folder link to outside in place of its parent', at => {
    fs.renameSync(path.join(at.approved, 'sub'), path.join(at.approved, 'kept'));
    linkFolder(path.join(at.root, 'outside'), path.join(at.approved, 'sub'));
  }],
]) {
  test(`a file swapped for ${change} between the check and the open is refused`, async () => {
    const at = project();
    const files = { ...fs.promises, open: async (...args) => { swap(at); return fs.promises.open(...args); } };
    const { reader, read } = await open(at, { files });
    assert.equal(await read('sub/file.png'), 'unreadable');
    await reader.close();
  });
}

// Intent (serve shows mocks on macOS and Windows): a swap that is undone before the path check, then repeated around the open, must still be caught.
test('a parent folder swapped in and out around each step is refused', async () => {
  const at = project();
  const sub = path.join(at.approved, 'sub');
  const swap = () => { fs.renameSync(sub, `${sub}-kept`); linkFolder(path.join(at.root, 'outside'), sub); };
  const restore = () => { fs.rmSync(sub); fs.renameSync(`${sub}-kept`, sub); };
  let looked = false;
  const files = {
    ...fs.promises,
    async lstat(name, options) {
      if (looked || name !== path.join(sub, 'file.png')) return fs.promises.lstat(name, options);
      looked = true;
      swap();
      try { return await fs.promises.lstat(name, options); } finally { restore(); }
    },
    async open(...args) {
      swap();
      try { return await fs.promises.open(...args); } finally { restore(); }
    },
  };
  const { reader, read } = await open(at, { files });
  assert.equal(await read('sub/file.png'), 'unreadable');
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): the chosen folder is the one that was there at startup, and no link leads to it.
test('a folder that is a link, or is replaced after startup, reads nothing', async () => {
  const at = project();
  const linked = path.join(at.root, 'linked');
  linkFolder(path.join(at.root, 'project'), linked);
  for (const approvedDirectory of [linked, path.join(linked, 'event-model', 'mocks'), path.join(at.approved, 'file.png'),
    path.join(at.root, 'absent')]) {
    const looked = [];
    const files = { ...fs.promises, lstat: async (name, options) => { looked.push(name); return fs.promises.lstat(name, options); } };
    assert.equal(await takePortableMockDirectory({ projectRoot: at.projectRoot, approvedDirectory }, { files }), undefined, approvedDirectory);
    assert.deepEqual(looked.filter(name => name.startsWith(linked + path.sep)), [], 'nothing behind a link is looked up');
  }
  const { reader, read } = await open(at);
  fs.renameSync(at.approved, `${at.approved}-kept`);
  write(at.approved, folder({ 'file.png': file(31) }));
  assert.equal(await read('file.png'), 'unreadable', 'another folder at the same path');
  fs.rmSync(at.approved, { recursive: true });
  linkFolder(path.join(at.root, 'outside'), at.approved);
  assert.equal(await read('file.png'), 'unreadable', 'a link at the same path');
  await reader.close();
});

// macOS opens a name in either Unicode form; a model typed in one form must find a file stored in the other.
test('a name stored in decomposed Unicode form is read', { skip: process.platform !== 'darwin' }, async () => {
  const at = project();
  fs.writeFileSync(path.join(at.approved, 'カ\u3099ート.png'), 'cart');
  const { reader, read } = await open(at);
  assert.equal(await read('ガート.png'), 4);
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): macOS takes both Unicode forms of a folder name as one folder.
test('a model folder stored in decomposed form is found by a composed spelling', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'emviz-mock-')));
  scratch.push(root);
  const stored = 'モデル'.normalize('NFD'), spelled = stored.normalize('NFC');
  const approved = path.join(root, stored, 'mocks');
  write(approved, folder({ 'file.png': file(11) }));
  const reader = await takePortableMockDirectory({ projectRoot: root, approvedDirectory: approved },
    ignoring(root, name => name.normalize('NFC')));
  const names = ['file.png'];
  if (process.platform !== 'win32') names.push(path.join(root, spelled, 'mocks', 'file.png'));
  for (const name of names) {
    const bytes = await reader.authorize(root, spelled, name)?.read(new AbortController().signal);
    assert.equal(bytes?.length, 11, name);
  }
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): where the two Unicode forms name two folders, a mock is read
// from the one the model names, by its exact name.
test('two folders whose names differ only in Unicode form stay apart', { skip: process.platform === 'darwin' }, async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'emviz-mock-')));
  scratch.push(root);
  const stored = 'モデル'.normalize('NFD'), other = stored.normalize('NFC');
  const name = `${stored}.png`;
  write(path.join(root, stored, 'mocks'), folder({ [name]: file(11) }));
  write(path.join(root, other, 'mocks'), folder({ [name]: file(22) }));
  const reader = await takePortableMockDirectory(
    { projectRoot: root, approvedDirectory: path.join(root, stored, 'mocks') }, { platform: 'darwin' });
  const signal = new AbortController().signal;
  assert.equal((await reader.authorize(root, stored, name)?.read(signal))?.length, 11);
  assert.equal(reader.authorize(root, other, name), undefined);
  if (process.platform !== 'win32') assert.equal(reader.authorize(root, stored, path.join(root, other, 'mocks', name)), undefined);
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): a link is refused at every step, also while another Unicode
// form of the approved folder is being checked.
test('another Unicode form of a folder does not count when it is a link', { skip: process.platform === 'darwin' }, async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'emviz-mock-')));
  scratch.push(root);
  const stored = 'モデル'.normalize('NFD'), other = stored.normalize('NFC');
  write(path.join(root, stored, 'mocks'), folder({ 'file.png': file(11) }));
  linkFolder(path.join(root, stored), path.join(root, other));
  const looked = [];
  const reader = await takePortableMockDirectory({ projectRoot: root, approvedDirectory: path.join(root, stored, 'mocks') },
    { identify: name => { looked.push(path.normalize(name)); return fs.lstatSync(name, { bigint: true }); } });
  assert.equal(reader.authorize(root, other, 'file.png'), undefined);
  assert.deepEqual(looked.filter(name => name.startsWith(path.join(root, other) + path.sep)), []);
  await reader.close();
});

// Intent (serve shows mocks on macOS and Windows): a network share is not supported and is not contacted.
test('a Windows network share folder is refused before any file call', async () => {
  const calls = [];
  const files = new Proxy({}, { get: (_, call) => call === 'then' ? undefined : async name => { calls.push(`${String(call)} ${name}`); throw new Error('unreachable'); } });
  for (const approvedDirectory of ['\\\\server\\share\\mocks', '//server/share/mocks']) {
    assert.equal(await takePortableMockDirectory({ projectRoot: 'C:\\project', approvedDirectory }, { files, platform: 'win32' }), undefined);
  }
  assert.deepEqual(calls, []);
});
