import { basename, dirname } from 'node:path';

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
  return {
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
