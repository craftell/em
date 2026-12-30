import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Model files by project-relative path. A path that is absent stands for a file that does not exist. */
export type Files = ReadonlyMap<string, string>;
export type Change = Readonly<{ path: string; before?: string; after?: string }>;

export class ApplyRefused extends Error {
  constructor(readonly paths: readonly string[]) {
    super("These files changed after the request: " + paths.join(", ") + ". Nothing was written.");
  }
}

export function changesBetween(base: Files, proposed: Files): Change[] {
  return [...new Set([...base.keys(), ...proposed.keys()])].sort()
    .filter((name) => base.get(name) !== proposed.get(name))
    .map((name) => ({ path: name, before: base.get(name), after: proposed.get(name) }));
}

export function withChanges(files: Files, changes: readonly Change[]): Map<string, string> {
  const result = new Map(files);
  for (const change of changes) {
    if (change.after === undefined) result.delete(change.path);
    else result.set(change.path, change.after);
  }
  return result;
}

export function readText(file: string): string | undefined {
  try { return fs.readFileSync(file, "utf8"); }
  catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

/** The file to replace: the far end of a link, so the link itself survives. */
function targetOf(root: string, name: string): string {
  const realRoot = fs.realpathSync(root);
  let existing = path.resolve(realRoot, name);
  const missing: string[] = [];
  while (!fs.existsSync(existing)) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const target = path.join(fs.realpathSync(existing), ...missing);
  if (path.isAbsolute(name) || !inside(realRoot, target)) throw new ApplyRefused([name]);
  return target;
}

export function conflicts(root: string, changes: readonly Change[]): string[] {
  return changes.filter((change) => readText(targetOf(root, change.path)) !== change.before).map((change) => change.path);
}

type Entry = { target: string; temporary: string; before?: string; after?: string };
type Journal = { version: 1; entries: Entry[] };

function syncDirectory(directory: string): void {
  // Windows cannot open a directory, and its rename is already durable enough for a process crash.
  if (process.platform === "win32") return;
  const fd = fs.openSync(directory, "r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

export function writeFileAtomically(file: string, content: string, mode: number, temporary = path.join(path.dirname(file), "." + randomUUID() + ".tmp")): void {
  stage(temporary, content, mode);
  fs.renameSync(temporary, file);
  syncDirectory(path.dirname(file));
}

function stage(temporary: string, content: string, mode: number): void {
  const fd = fs.openSync(temporary, "w", mode);
  try {
    fs.fchmodSync(fd, mode);
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function modeOf(target: string): number {
  try { return fs.statSync(target).mode & 0o7777; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0o666 & ~process.umask();
    throw error;
  }
}

/** Puts one file into the wanted state; repeating it after a crash is harmless. */
function put(entry: Entry, content: string | undefined): void {
  if (content === undefined) fs.rmSync(entry.target, { force: true });
  else {
    fs.mkdirSync(path.dirname(entry.target), { recursive: true });
    if (readText(entry.temporary) !== content) stage(entry.temporary, content, modeOf(entry.target));
    fs.renameSync(entry.temporary, entry.target);
  }
  if (fs.existsSync(path.dirname(entry.target))) syncDirectory(path.dirname(entry.target));
}

function finish(journalFile: string, journal: Journal): void {
  for (const entry of journal.entries) fs.rmSync(entry.temporary, { force: true });
  fs.rmSync(journalFile, { force: true });
}

export type Recovery = "none" | "applied" | "rolled-back";

/**
 * Finishes an Apply that a crash interrupted. It goes forward only while every file still holds what the Apply
 * expected or wrote; after anyone else's edit it restores what it had replaced and leaves that edit alone.
 */
export function recoverChanges(journalFile: string): Recovery {
  const text = fs.existsSync(journalFile) ? readText(journalFile) : undefined;
  if (text === undefined) return "none";
  const journal = JSON.parse(text) as Journal;
  const current = journal.entries.map((entry) => readText(entry.target));
  const forward = journal.entries.every((entry, index) => current[index] === entry.before || current[index] === entry.after);
  journal.entries.forEach((entry, index) => {
    if (forward) { if (current[index] !== entry.after) put(entry, entry.after); }
    else if (current[index] === entry.after) put(entry, entry.before);
  });
  finish(journalFile, journal);
  return forward ? "applied" : "rolled-back";
}

/**
 * Writes every change or none. Each file must still hold the content the change was made from.
 * `beforeReplace` lets a test stop the process before each replacement and after the last one.
 */
export function writeChanges(root: string, changes: readonly Change[], journalFile: string, beforeReplace?: (index: number) => void): void {
  const changed = conflicts(root, changes);
  if (changed.length) throw new ApplyRefused(changed);
  const id = randomUUID();
  const journal: Journal = { version: 1, entries: changes.map((change, index) => {
    const target = targetOf(root, change.path);
    // A dot file, so model discovery never reads a half-written one.
    return { target, temporary: path.join(path.dirname(target), `.emviz-${id}-${index}.tmp`), before: change.before, after: change.after };
  }) };
  writeFileAtomically(journalFile, JSON.stringify(journal), 0o600);
  const replaced: Entry[] = [];
  try {
    for (const entry of journal.entries) {
      if (entry.after === undefined) continue;
      fs.mkdirSync(path.dirname(entry.target), { recursive: true });
      stage(entry.temporary, entry.after, modeOf(entry.target));
    }
    const late = conflicts(root, changes);
    if (late.length) throw new ApplyRefused(late);
    journal.entries.forEach((entry, index) => {
      beforeReplace?.(index);
      put(entry, entry.after);
      replaced.push(entry);
    });
    beforeReplace?.(journal.entries.length);
  } catch (error) {
    for (const entry of replaced) put(entry, entry.before);
    finish(journalFile, journal);
    throw error;
  }
  finish(journalFile, journal);
}
