import { basename, dirname, sep } from 'node:path';

export function memoryFiles(root, files) {
  const directories = new Set();
  for (const file of files.keys()) {
    for (let parent = dirname(file); !directories.has(parent); parent = dirname(parent)) {
      directories.add(parent);
      if (parent === root) break;
    }
  }
  const exists = path => directories.has(path) || files.has(path);
  const missing = () => Object.assign(new Error('No such model source'), { code: 'ENOENT' });
  const stat = path => {
    if (!exists(path)) throw missing();
    return { size: Buffer.byteLength(files.get(path) ?? ''), isDirectory: () => directories.has(path), isFile: () => files.has(path) };
  };
  const mkdir = path => { for (let at = path; !directories.has(at) && at !== dirname(at); at = dirname(at)) directories.add(at); };
  const open = new Map();
  let nextFd = 1000;
  return {
    // The write half serves the feedback that a session keeps across restarts.
    mkdirSync: mkdir,
    openSync(path, flags) {
      const fd = nextFd++;
      if (flags === 'w') files.set(path, '');
      else if (!exists(path)) throw missing();
      open.set(fd, path);
      return fd;
    },
    closeSync(fd) { open.delete(fd); },
    chmodSync() {}, fchmodSync() {}, fsyncSync() {},
    writeFileSync(target, content) {
      const path = typeof target === 'number' ? open.get(target) : target;
      mkdir(dirname(path));
      files.set(path, content);
    },
    renameSync(from, to) {
      if (!files.has(from)) throw missing();
      files.set(to, files.get(from));
      files.delete(from);
    },
    rmSync(path) {
      for (const entry of [...files.keys(), ...directories]) {
        if (entry !== path && !entry.startsWith(path + sep)) continue;
        files.delete(entry);
        directories.delete(entry);
      }
    },
    existsSync: exists, statSync: stat, lstatSync: stat,
    realpathSync(path) { if (!exists(path)) throw missing(); return path; },
    readFileSync(path) { if (!files.has(path)) throw missing(); return files.get(path); },
    readdirSync(path) {
      return [...directories, ...files.keys()].filter(entry => dirname(entry) === path).map(entry => ({
        name: basename(entry), ...stat(entry), isSymbolicLink: () => false,
      }));
    },
  };
}
