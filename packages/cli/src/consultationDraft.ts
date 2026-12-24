import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

export type ConsultationDraft = Readonly<{
  version: 1;
  id: string;
  project: string;
  sourcePath: string;
  query: string;
  basedOn: string;
  cases: readonly [
    { name: string; before: string; after: string },
    { name: string; before: string; after: string }
  ];
}>;

export function stateDirectory(): string {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "emviz", "drafts");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "emviz", "drafts");
  return path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "emviz", "drafts");
}

function assertOutsideGit(directory: string): void {
  let current = path.resolve(directory);
  while (true) {
    const metadata = path.join(current, ".git");
    if (fs.existsSync(metadata) && (!fs.statSync(metadata).isDirectory() || fs.readdirSync(metadata).length > 0)) {
      throw new Error("Draft storage must be outside Git repositories.");
    }
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

function isDraft(value: unknown, project: string): value is ConsultationDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  if (draft.version !== 1 || draft.project !== project || typeof draft.id !== "string" || !draft.id ||
      typeof draft.sourcePath !== "string" || !draft.sourcePath || typeof draft.query !== "string" || !draft.query ||
      typeof draft.basedOn !== "string" || !draft.basedOn || !Array.isArray(draft.cases) || draft.cases.length !== 2) return false;
  return draft.cases.every((entry: unknown) => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as Record<string, unknown>;
    return typeof item.name === "string" && typeof item.before === "string" && typeof item.after === "string";
  });
}

export function consultationDraftDigest(draft: ConsultationDraft): string {
  const canonical = JSON.stringify(draft, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function canonicalYamlRevision(files: ReadonlyMap<string, string>): string {
  const hash = createHash("sha256");
  for (const [name, contents] of [...files].filter(([name]) => /\.ya?ml$/i.test(name)).sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(JSON.stringify([name, contents]));
  }
  return hash.digest("hex");
}

type StoredDraft<T> = { version: 1; discarded: string[]; draft?: T };

export class DraftFile<T extends { id: string }> {
  private readonly directory: string;
  private readonly filename: string;
  private readonly project: string;

  constructor(project: string, directory: string, suffix: string, private readonly valid: (value: unknown, project: string) => value is T) {
    this.project = fs.realpathSync(project);
    this.directory = path.resolve(directory);
    const resolvedDirectory = fs.existsSync(this.directory) ? fs.realpathSync(this.directory) : this.directory;
    assertOutsideGit(resolvedDirectory);
    this.filename = path.join(this.directory, createHash("sha256").update(this.project).digest("hex") + suffix);
  }

  private read(): StoredDraft<T> {
    let text: string;
    try { text = fs.readFileSync(this.filename, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, discarded: [] };
      throw error;
    }
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object") throw new Error("The saved consultation draft is invalid.");
    const record = value as Record<string, unknown>;
    if (record.version !== 1 || !Array.isArray(record.discarded) || !record.discarded.every((id: unknown) => typeof id === "string") ||
        (record.draft !== undefined && (!this.valid(record.draft, this.project) || record.discarded.includes(record.draft.id)))) {
      throw new Error("The saved consultation draft is invalid or belongs to another project.");
    }
    return record as StoredDraft<T>;
  }

  load(): T | undefined {
    return this.read().draft;
  }

  private write(record: StoredDraft<T>): void {
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    assertOutsideGit(fs.realpathSync(this.directory));
    const temporary = path.join(this.directory, "." + randomUUID() + ".tmp");
    let fd: number | undefined;
    try {
      fd = fs.openSync(temporary, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(record));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporary, this.filename);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }

  save(draft: T): void {
    if (!this.valid(draft, this.project)) throw new Error("Invalid consultation draft.");
    const record = this.read();
    if (record.discarded.includes(draft.id)) throw new Error("This consultation draft was discarded.");
    this.write({ ...record, draft });
  }

  discard(): void {
    const record = this.read();
    if (!record.draft) return;
    this.write({ version: 1, discarded: [...record.discarded, record.draft.id] });
  }
}

export class ConsultationDraftStore extends DraftFile<ConsultationDraft> {
  constructor(project: string, directory = stateDirectory()) { super(project, directory, ".json", isDraft); }

  review(currentRevision: string): { draft: ConsultationDraft; basedOnOlderRevision: boolean } | undefined {
    const draft = this.load();
    return draft ? { draft, basedOnOlderRevision: draft.basedOn !== currentRevision } : undefined;
  }
}
