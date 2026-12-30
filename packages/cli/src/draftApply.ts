import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Model files by project-relative path. A path that is absent stands for a file that does not exist. */
export type Files = ReadonlyMap<string, string>;
export type Change = Readonly<{ path: string; before?: string; after?: string }>;

export class ApplyRefused extends Error {
  constructor(readonly paths: readonly string[], reason = "These files changed after the request") {
    super(reason + ": " + paths.join(", ") + ". Nothing was written.");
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

/** What a path writes to, so that two names for one file are seen as one. */
function identity(root: string, name: string): string {
  const target = targetOf(root, name);
  try {
    const { dev, ino } = fs.statSync(target);
    return dev + ":" + ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return target;
    throw error;
  }
}

/**
 * Refuses what cannot end as the person saw it: two names for one file that the proposal gives different content,
 * and removing a link, which would take the file it points to and leave the link broken.
 */
function refuseUnsafe(root: string, changes: readonly Change[], proposed: Files): void {
  const unsafe = changes.filter((change) => {
    if (change.after === undefined && fs.lstatSync(path.resolve(root, change.path)).isSymbolicLink()) return true;
    const own = identity(root, change.path);
    return [...proposed.keys()].some((other) => other !== change.path && proposed.get(other) !== change.after && identity(root, other) === own);
  });
  if (unsafe.length) throw new ApplyRefused(unsafe.map((change) => change.path), "These files are links that cannot be replaced safely");
}

type Entry = { name: string; target: string; temporary: string; before?: string; after?: string };
/**
 * `replacing` is written once every new content is staged, so from then on a consumed temporary proves that this
 * Apply replaced that file. `done` separates a finished Apply, whose proposal only has to be forgotten.
 */
type Journal = { version: 1; replacing?: true; done?: true; entries: Entry[] };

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
function put(entry: Entry, content: string | undefined, temporary: string): void {
  // A removal moves the file aside, so that it can be told apart from someone else's removal.
  if (content === undefined) { if (fs.existsSync(entry.target)) fs.renameSync(entry.target, temporary); }
  else {
    fs.mkdirSync(path.dirname(entry.target), { recursive: true });
    if (readText(temporary) !== content) stage(temporary, content, modeOf(entry.target));
    fs.renameSync(temporary, entry.target);
  }
  if (fs.existsSync(path.dirname(entry.target))) syncDirectory(path.dirname(entry.target));
}

/** Undoing has its own temporary file: reusing the Apply's would hide that the file had been replaced. */
const undoTemporary = (entry: Entry) => entry.temporary + ".undo";

function replaced(journal: Journal, entry: Entry): boolean {
  return Boolean(journal.replacing) && fs.existsSync(entry.temporary) === (entry.after === undefined);
}

function stageAll(journal: Journal): void {
  for (const entry of journal.entries) {
    if (entry.after === undefined || replaced(journal, entry)) continue;
    fs.mkdirSync(path.dirname(entry.target), { recursive: true });
    stage(entry.temporary, entry.after, modeOf(entry.target));
  }
}

function markReplacing(journalFile: string, journal: Journal): void {
  journal.replacing = true;
  writeFileAtomically(journalFile, JSON.stringify(journal), 0o600);
}

function finish(journalFile: string, journal: Journal): void {
  for (const entry of journal.entries) {
    fs.rmSync(entry.temporary, { force: true });
    fs.rmSync(undoTemporary(entry), { force: true });
  }
  fs.rmSync(journalFile, { force: true });
}

/** A link that was pointed elsewhere since the journal was written is no longer the file the Apply was about. */
function sameTarget(root: string, entry: Entry): boolean {
  try { return targetOf(root, entry.name) === entry.target; }
  catch (error) {
    if (error instanceof ApplyRefused) return false;
    throw error;
  }
}

/**
 * Puts back every file that this Apply replaced and that still holds what it wrote. A file that someone else
 * gave the proposed content before it was replaced stays theirs.
 */
function restore(root: string, journal: Journal): void {
  for (const entry of journal.entries) {
    if (!replaced(journal, entry) || !sameTarget(root, entry) || readText(entry.target) !== entry.after) continue;
    // A removed file is moved back as it is: writing it anew would give it the default permissions.
    if (entry.after === undefined) {
      fs.renameSync(entry.temporary, entry.target);
      syncDirectory(path.dirname(entry.target));
    } else put(entry, entry.before, undoTemporary(entry));
  }
}

function markDone(journalFile: string, journal: Journal): () => void {
  const done = JSON.stringify({ ...journal, done: true });
  try { writeFileAtomically(journalFile, done, 0o600); }
  catch (error) {
    // Once the record says done, a restore that was cut short would leave a mix that the next start reads as applied.
    if (readText(journalFile) !== done) throw error;
    console.warn("The Apply is recorded as finished, but its folder could not be synced: " + (error as Error).message);
  }
  return () => finish(journalFile, journal);
}

export type Recovery = "none" | "applied" | "rolled-back";

/**
 * Finishes an Apply that a crash interrupted. It goes forward only while every file still holds what the Apply
 * expected or wrote; after anyone else's edit it restores what it had replaced and leaves that edit alone.
 * After "applied", call `release` once the proposal is forgotten.
 */
export function recoverChanges(root: string, journalFile: string): { outcome: Recovery; release: () => void } {
  const text = fs.existsSync(journalFile) ? readText(journalFile) : undefined;
  if (text === undefined) return { outcome: "none", release: () => {} };
  const journal = JSON.parse(text) as Journal;
  if (journal.done) return { outcome: "applied", release: () => finish(journalFile, journal) };
  const forward = journal.entries.every((entry) => {
    if (!sameTarget(root, entry)) return false;
    const current = readText(entry.target);
    return current === entry.before || current === entry.after;
  });
  if (!forward) {
    restore(root, journal);
    finish(journalFile, journal);
    return { outcome: "rolled-back", release: () => {} };
  }
  if (!journal.replacing) {
    stageAll(journal);
    markReplacing(journalFile, journal);
  }
  for (const entry of journal.entries) if (readText(entry.target) !== entry.after) put(entry, entry.after, entry.temporary);
  return { outcome: "applied", release: markDone(journalFile, journal) };
}

/**
 * Writes every change or none. Each file must still hold the content the change was made from.
 * Call the returned function once the proposal is forgotten: until then a restart still knows it was applied.
 * `beforeReplace` lets a test stop the process before each replacement and after the last one.
 */
export function writeChanges(
  root: string, changes: readonly Change[], proposed: Files, journalFile: string, beforeReplace?: (index: number) => void
): () => void {
  const changed = conflicts(root, changes);
  if (changed.length) throw new ApplyRefused(changed);
  refuseUnsafe(root, changes, proposed);
  const id = randomUUID();
  const journal: Journal = { version: 1, entries: changes.map((change, index) => {
    const target = targetOf(root, change.path);
    // A dot file, so model discovery never reads a half-written one.
    return { name: change.path, target, temporary: path.join(path.dirname(target), `.emviz-${id}-${index}.tmp`), before: change.before, after: change.after };
  }) };
  try {
    // Inside the try: a journal left behind by a failed write would be carried out at the next start.
    writeFileAtomically(journalFile, JSON.stringify(journal), 0o600);
    stageAll(journal);
    const late = conflicts(root, changes);
    if (late.length) throw new ApplyRefused(late);
    markReplacing(journalFile, journal);
    journal.entries.forEach((entry, index) => {
      beforeReplace?.(index);
      put(entry, entry.after, entry.temporary);
    });
    beforeReplace?.(journal.entries.length);
    return markDone(journalFile, journal);
  } catch (error) {
    restore(root, journal);
    finish(journalFile, journal);
    throw error;
  }
}
