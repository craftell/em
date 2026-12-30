import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { readText, writeFileAtomically, type Files } from "./draftApply.js";

/** Outside the project, so that drafts are never part of the model or committed with it. */
export function userStateDirectory(): string {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "emviz", "feedback");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "emviz", "feedback");
  return path.join(stateHome(), "emviz", "feedback");
}

/** The XDG base directory rules ignore a relative value, which would otherwise follow the current folder. */
export function stateHome(): string {
  const configured = process.env.XDG_STATE_HOME;
  return configured && path.isAbsolute(configured) ? configured : path.join(os.homedir(), ".local", "state");
}

/**
 * Sees a link to nowhere too, unlike existsSync. A folder that cannot be looked into counts as absent: a server
 * that only reads must still start, and a write there fails on its own.
 */
function present(file: string): boolean {
  try { fs.lstatSync(file); return true; }
  catch { return false; }
}

/** State holds copies of the model, private Mock values included, so it never goes where the project's files do. */
function outside(project: string, directory: string): string {
  let existing = path.resolve(directory);
  const missing: string[] = [];
  while (!present(existing) && existing !== path.dirname(existing)) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const real = path.join(present(existing) ? fs.realpathSync(existing) : existing, ...missing);
  const relative = path.relative(project, real);
  if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
    throw new Error("emviz keeps drafts in your user state folder, which is inside this project. Set XDG_STATE_HOME to a folder outside it.");
  }
  return directory;
}

export type Draft = Readonly<{
  id: string;
  /** The content of each model file that the proposal was made from. */
  base: Files;
  /** The model files as the Agent's last reply left them. */
  proposed: Files;
}>;

/**
 * What must survive a restart: the sent request that no Agent has answered, the proposal nobody has judged, and
 * `copy`, the id of the draft folder while one may exist, so that a later server can still remove it.
 */
export type Saved<Pending, Answered> = { pending?: Pending; draft?: Draft; answered?: Answered; copy?: string };

type Stored = {
  version: 1;
  project: string;
  pending?: unknown;
  answered?: unknown;
  copy?: string;
  draft?: { id: string; base: [string, string][]; proposed: [string, string][] };
};

function isEntries(value: unknown): value is [string, string][] {
  return Array.isArray(value) && value.every((entry) => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string");
}

const isId = (value: unknown) => typeof value === "string" && /^[0-9a-f-]+$/.test(value);

function isStored(value: unknown, project: string): value is Stored {
  if (!value || typeof value !== "object") return false;
  const stored = value as Record<string, unknown>;
  if (stored.version !== 1 || stored.project !== project) return false;
  if (stored.copy !== undefined && !isId(stored.copy)) return false;
  if (stored.draft === undefined) return true;
  const draft = stored.draft as Record<string, unknown> | null;
  return Boolean(draft) && isId(draft!.id) && isEntries(draft!.base) && isEntries(draft!.proposed);
}

export class DraftStore<Pending, Answered> {
  private readonly project: string;
  private readonly directory: string;
  private readonly stateFile: string;
  readonly journalFile: string;

  constructor(project: string, stateDirectory = userStateDirectory()) {
    this.project = fs.realpathSync(project);
    this.directory = outside(this.project, path.join(stateDirectory, createHash("sha256").update(this.project).digest("hex")));
    this.stateFile = path.join(this.directory, "state.json");
    this.journalFile = path.join(this.directory, "apply.json");
  }

  private prepare(): void {
    // Checked again at each write: the folder can have been replaced by a link since the server started.
    outside(this.project, this.directory);
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.directory, 0o700);
  }

  load(): Saved<Pending, Answered> {
    // A server that has nothing saved, such as a read-only Screen Mock one, reads nothing here.
    if (!fs.existsSync(this.stateFile)) return {};
    const text = fs.readFileSync(this.stateFile, "utf8");
    let value: unknown;
    try { value = JSON.parse(text); } catch {}
    if (!isStored(value, this.project)) {
      // A damaged or newer file may still hold someone's proposal, so it is kept beside the new one.
      const aside = this.stateFile + ".unreadable-" + Date.now();
      fs.renameSync(this.stateFile, aside);
      console.warn("emviz could not read the saved feedback and kept it at " + aside);
      return {};
    }
    return {
      pending: value.pending as Pending | undefined,
      answered: value.answered as Answered | undefined,
      copy: value.copy,
      draft: value.draft && { id: value.draft.id, base: new Map(value.draft.base), proposed: new Map(value.draft.proposed) }
    };
  }

  save({ pending, draft, answered, copy }: Saved<Pending, Answered>): void {
    if (!pending && !draft && !copy) {
      if (!fs.existsSync(this.directory)) return;
      fs.rmSync(this.stateFile, { force: true });
      // The folder stays while it holds something else, such as a state file kept because it could not be read.
      try { fs.rmdirSync(this.directory); } catch {}
      return;
    }
    this.prepare();
    const stored: Stored = {
      version: 1, project: this.project, pending, answered, copy,
      draft: draft && { id: draft.id, base: [...draft.base], proposed: [...draft.proposed] }
    };
    const text = JSON.stringify(stored);
    try { writeFileAtomically(this.stateFile, text, 0o600); }
    catch (error) {
      // Syncing the folder can fail after the new file is in place. The next server reads that file, so it is saved.
      if (readText(this.stateFile) !== text) throw error;
      console.warn("emviz saved the feedback but could not sync its folder: " + (error as Error).message);
    }
  }

  /** The id of the proposal on disk, which another server on this project may have applied or discarded. */
  savedDraftId(): string | undefined {
    return this.load().draft?.id;
  }

  /** Writes the copy an Agent edits, replacing whatever an earlier turn left there. */
  writeDraftFolder(id: string, files: Files): string {
    this.prepare();
    const folder = path.join(this.directory, "draft-" + id);
    fs.rmSync(folder, { recursive: true, force: true });
    for (const [name, content] of files) {
      const file = path.join(folder, name);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, content, { mode: 0o600 });
    }
    return fs.realpathSync(folder);
  }

  removeDraftFolder(id: string): void {
    fs.rmSync(path.join(this.directory, "draft-" + id), { recursive: true, force: true });
    this.tidy();
  }

  /** Removes the project's folder once nothing is left in it. */
  tidy(): void {
    try { fs.rmdirSync(this.directory); } catch {}
  }

  prepareJournal(): string {
    this.prepare();
    return this.journalFile;
  }
}
