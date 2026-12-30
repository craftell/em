import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { businessMapPath, loadEventModelProjectFromFiles, findProjectRoot, parseConfig, ModelSourceError, WITHHELD_BUSINESS_MAP, type EventModelProject, type ModelConfig } from "@emviz/parser";
import { diffEventModelProjects, type GraphSidecar } from "@emviz/graph";
import { validateEventModelProject } from "@emviz/validator";
import { maskPrivateMockText, privateMockValues, projectPrivateMockYaml } from "../screen-mock/screen-mock-projection.mjs";
import { validToken } from "./network.js";
import { stringify } from "yaml";
import type { ServedMockTable } from "@emviz/parser/screen-mock-view";
import { ApplyRefused, changesBetween, conflicts, recoverChanges, withChanges, writeChanges, type Files, type Recovery } from "./draftApply.js";
import { DraftStore, type Draft } from "./draftStore.js";
export { trustedRequest, validToken } from "./network.js";

export class FeedbackError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Snapshot = {
  project: EventModelProject;
  revision: string;
  files: Map<string, string>;
  modelFiles?: Map<string, string>;
  privateMockReferences?: Map<string, string>;
  graphSidecar: GraphSidecar | undefined;
  validation: ReturnType<typeof validateEventModelProject>;
};

type SnapshotPolicy = { mockProjection?: "public" | "granted" };

/** Holds no model text or host path, so Screen Mock mode can publish this message. Other errors can hold both. */
export class ProjectionError extends ModelSourceError {}

function projectionError(name: string, blocked: Extract<ReturnType<typeof projectPrivateMockYaml>, { kind: "blocked" }>) {
  if (blocked.reason === "unsupported-mock") return new ProjectionError(name, "The model source could not be projected safely.");
  const { cause, position } = blocked;
  return new ProjectionError(name, position ? `${cause} at line ${position.line}, column ${position.col}` : cause, position);
}

// Marks an edit to a withheld map for the diff. The key never leaves the process, so the mark cannot be used to guess the text.
const withheldMapKey = randomBytes(32);
const withheldMap = (content: string) => WITHHELD_BUSINESS_MAP + "# " + createHmac("sha256", withheldMapKey).update(content).digest("hex") + "\n";

function projectModelFiles(files: Map<string, string>, policy: SnapshotPolicy, mapPath?: string) {
  if (!policy.mockProjection) return;
  const modelFiles = new Map<string, string>();
  const privateMockReferences = new Map<string, string>();
  for (const [name, content] of files) {
    if (name === ".event-modeling/graph.json") {
      modelFiles.set(name, content);
      continue;
    }
    const projected = projectPrivateMockYaml(content, policy.mockProjection === "granted");
    // A map that cannot be projected must not stop the model. Only for a syntax error, which the parser reports by
    // position alone, is its own text safe to hand on.
    if (projected.kind === "blocked" && name === mapPath) {
      modelFiles.set(name, projected.reason === "invalid-yaml" && projected.position ? content : withheldMap(content));
      continue;
    }
    if (projected.kind === "blocked") throw projectionError(name, projected);
    modelFiles.set(name, projected.modelText);
    if (projected.privateReference) privateMockReferences.set(name, projected.privateReference);
  }
  return { modelFiles, privateMockReferences };
}

export type FeedbackItem = Readonly<{
  id: string;
  nodeId: string;
  reference: string;
  revision: string;
  message: string;
}>;

type CapturedFeedbackItem = FeedbackItem & {
  sourcePath?: string;
  yaml: string;
  context: string;
};

type BatchInput = {
  clientBatchId: string;
  items: FeedbackItem[];
};

type BatchReceipt = {
  fingerprint: string;
  id: string;
  createdAt: number;
};

export type FeedbackRequest = {
  id: string;
  clientRequestId: string;
  clientBatchId?: string;
  items?: readonly FeedbackItem[];
  message: string;
  reference: string;
  nodeId: string;
  createdAt: number;
  agentId?: string;
  reply?: string;
};

type RequestContext = {
  request: FeedbackRequest;
  items?: readonly CapturedFeedbackItem[];
  revision: string;
  sourcePath?: string;
  yaml: string;
  context: string;
};

/** The copy an Agent is editing: what it started from, so that a reply can tell what it changed. */
type Turn = { draftId: string; folder: string; base: Files; start: Files };

type RequestState =
  | { status: "idle" }
  | { status: "queued"; context: RequestContext }
  | { status: "working"; context: RequestContext; agentId: string; before: Snapshot; turn: Turn }
  | { status: "completed"; context: RequestContext; agentId: string; before: Snapshot; after: Snapshot }
  | { status: "stopped"; context?: RequestContext };

function filesRevision(files: Files): string {
  const hash = createHash("sha256");
  for (const entry of [...files].sort(([a], [b]) => a.localeCompare(b))) hash.update(JSON.stringify(entry));
  return hash.digest("hex");
}

function sourceKey(root: string, source: string): string {
  const relative = path.relative(root, path.resolve(root, source));
  if (path.isAbsolute(source) || relative.startsWith("..") || path.isAbsolute(relative)) throw new FeedbackError(400, "Model sources must stay inside the project directory.");
  return relative.split(path.sep).join("/");
}

function withinRoot(root: string, source: string): string {
  const key = sourceKey(root, source);
  const resolved = fs.realpathSync(path.resolve(root, key));
  const relative = path.relative(fs.realpathSync(root), resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new FeedbackError(400, "Model sources must stay inside the project directory.");
  return resolved;
}

function sourceExists(root: string, source: string): boolean {
  try {
    fs.lstatSync(path.resolve(root, sourceKey(root, source)));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function normalizedConfig(root: string, text: string): ModelConfig {
  const config = parseConfig(text);
  return { ...config, paths: {
    ...config.paths,
    eventModelDir: sourceKey(root, config.paths.eventModelDir),
    featuresDir: sourceKey(root, config.paths.featuresDir),
    eventsFile: sourceKey(root, config.paths.eventsFile),
    actorsFile: sourceKey(root, config.paths.actorsFile ?? path.posix.join(config.paths.eventModelDir, "actors.yaml")),
    storiesDir: sourceKey(root, config.paths.storiesDir)
  } };
}

function parseFiles(root: string, files: Map<string, string>, config: ModelConfig): EventModelProject {
  const paths = config.paths;
  // YAML, not JSON: a Map keeps the written status order, also for keys such as "2".
  const normalized = stringify({ language: config.language, slice_statuses: config.sliceStatuses && new Map(config.sliceStatuses), paths: {
    event_model_dir: paths.eventModelDir, features_dir: paths.featuresDir, events_file: paths.eventsFile,
    actors_file: paths.actorsFile,
    stories_dir: paths.storiesDir, slice_extension: paths.sliceExtension
  } });
  return loadEventModelProjectFromFiles([...files].map(([name, content]) => ({
    path: name, content: name === ".event-modeling/config.yaml" ? normalized : content
  })), { root });
}

/**
 * `fixed` says that `target` is a root settled earlier: searching upward again could answer with another model.
 * Its `also` names files to read under the same limits although the model may no longer lead to them.
 */
export function readSnapshot(target: string, policy: SnapshotPolicy = {}, fixed?: { also?: Iterable<string> }): Snapshot {
  const pinned = policy.mockProjection === "granted";
  const root = pinned || fixed ? target : findProjectRoot(target);
  if (pinned && fs.realpathSync(root) !== root) throw new FeedbackError(422, "The private project path is not canonical.");
  const files = new Map<string, string>();
  let bytes = 0;
  const read = (source: string) => {
    const key = sourceKey(root, source);
    if (files.has(key)) return;
    const file = withinRoot(root, key);
    if (files.size >= 512 || fs.statSync(file).size + bytes > 8 * 1024 * 1024) throw new FeedbackError(413, "Feedback supports at most 512 files and 8 MiB.");
    const content = fs.readFileSync(file, "utf8");
    bytes += Buffer.byteLength(content);
    if (bytes > 8 * 1024 * 1024) throw new FeedbackError(413, "Model grew beyond 8 MiB while reading.");
    files.set(key, content);
  };
  read(".event-modeling/config.yaml");
  // The configuration parser quotes the source in its errors, so report a YAML mistake before it runs.
  if (pinned) projectModelFiles(files, policy);
  const config = normalizedConfig(root, files.get(".event-modeling/config.yaml")!);
  read(config.paths.eventsFile);
  if (config.paths.actorsFile && sourceExists(root, config.paths.actorsFile)) read(config.paths.actorsFile);
  if (sourceExists(root, businessMapPath(config))) read(businessMapPath(config));
  let visitedEntries = 0;
  const walk = (directory: string, recursive: boolean, extension: string, visited = new Set<string>()) => {
    const key = sourceKey(root, directory);
    if (!sourceExists(root, key)) return;
    const resolved = withinRoot(root, key);
    if (visited.has(resolved)) return;
    visited.add(resolved);
    for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
      if (++visitedEntries > 10000) throw new FeedbackError(413, "Model discovery exceeds 10000 directory entries.");
      if (entry.name.startsWith(".") || (key === "" && ["node_modules", "dist", "build"].includes(entry.name))) continue;
      const relative = path.posix.join(key, entry.name);
      const actual = withinRoot(root, relative);
      const stat = fs.statSync(actual);
      if (stat.isDirectory() && recursive) walk(relative, true, extension, visited);
      else if (stat.isFile() && entry.name.endsWith(extension)) read(relative);
    }
  };
  walk(config.paths.storiesDir, false, ".yaml");
  walk(config.paths.featuresDir, true, config.paths.sliceExtension);
  walk(config.paths.featuresDir, true, ".feature.yaml");
  const preliminary = parseFiles(root, projectModelFiles(files, policy, businessMapPath(config))?.modelFiles ?? files, config);
  const discovered = files.size;
  for (const source of preliminary.stories.flatMap((story) => story.slices)) {
    const key = sourceKey(root, source);
    // Not sourceExists: its lstat throws for a path below a file, and a folder cannot be read.
    if (fs.statSync(path.resolve(root, key), { throwIfNoEntry: false })?.isFile()) read(key);
  }
  const complete = files.size === discovered;
  if (sourceExists(root, ".event-modeling/graph.json")) read(".event-modeling/graph.json");
  const snapshot = builtSnapshot(root, files, policy, complete ? preliminary : undefined);
  for (const source of fixed?.also ?? []) {
    const key = sourceKey(root, source);
    const stat = fs.statSync(path.resolve(root, key), { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile()) throw new FeedbackError(422, "A model file of the draft is no longer a file: " + key);
    read(key);
  }
  for (const [source, content] of files) {
    const actual = withinRoot(root, source);
    if (fs.statSync(actual).size > 8 * 1024 * 1024 || fs.readFileSync(actual, "utf8") !== content) throw new FeedbackError(409, "Model changed while reading. Try again.");
  }
  return snapshot;
}

function builtSnapshot(root: string, files: Map<string, string>, policy: SnapshotPolicy, parsed?: EventModelProject): Snapshot {
  const configText = files.get(".event-modeling/config.yaml");
  if (configText === undefined) throw new FeedbackError(422, "The model has no .event-modeling/config.yaml.");
  // The projection reports a mistake in the configuration without quoting it, so it runs before the parser here.
  if (policy.mockProjection) projectModelFiles(new Map([[".event-modeling/config.yaml", configText]]), policy);
  const config = normalizedConfig(root, configText);
  const projected = projectModelFiles(files, policy, businessMapPath(config));
  const project = parsed ?? parseFiles(root, projected?.modelFiles ?? files, config);
  const sidecarText = files.get(".event-modeling/graph.json");
  const graphSidecar = sidecarText === undefined ? undefined : JSON.parse(sidecarText) as GraphSidecar;
  if (graphSidecar !== undefined && (
    !graphSidecar || typeof graphSidecar !== "object" ||
    typeof graphSidecar.model?.id !== "string" ||
    !graphSidecar.nodes || typeof graphSidecar.nodes !== "object" || Array.isArray(graphSidecar.nodes) ||
    Object.values(graphSidecar.nodes).some((node) => !node || typeof node.type !== "string" || !node.selector || typeof node.selector !== "object" || Object.values(node.selector).some((value) => typeof value !== "string"))
  )) throw new FeedbackError(422, "Invalid .event-modeling/graph.json.");
  const validation = validateEventModelProject(project, { sourcePaths: new Set(files.keys()), sidecar: graphSidecar });
  return { project, revision: filesRevision(files), files, ...projected, graphSidecar, validation };
}

function gitBaseline(snapshot: Snapshot, policy: SnapshotPolicy): { project: EventModelProject; label: string; kind: "git" | "startup"; secrets: string[] } {
  const root = snapshot.project.root;
  try {
    const git = (args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    const commit = git(["rev-parse", "--verify", "HEAD^{commit}"]).trim();
    const repoRoot = git(["rev-parse", "--show-toplevel"]).trim();
    const prefix = path.relative(fs.realpathSync(repoRoot), fs.realpathSync(root)).split(path.sep).join("/");
    const names = git(["-C", repoRoot, "ls-tree", "--full-tree", "-r", "-z", "--name-only", commit, "--", prefix || "."]).split("\0").filter(Boolean);
    const tracked = new Set(names.map((name) => prefix ? name.slice(prefix.length + 1) : name));
    const files = new Map<string, string>();
    let bytes = 0;
    const read = (source: string) => {
      const key = sourceKey(root, source);
      if (files.has(key) || !tracked.has(key)) return;
      if (files.size >= 512) throw new Error("Git baseline exceeds 512 files.");
      const content = git(["show", commit + ":" + (prefix ? prefix + "/" : "") + key]);
      bytes += Buffer.byteLength(content);
      if (bytes > 8 * 1024 * 1024) throw new Error("Git baseline exceeds 8 MiB.");
      files.set(key, content);
    };
    read(".event-modeling/config.yaml");
    const rawConfig = files.get(".event-modeling/config.yaml");
    if (rawConfig === undefined) throw new Error("No model configuration at the baseline commit.");
    const config = normalizedConfig(root, rawConfig);
    read(config.paths.eventsFile);
    if (config.paths.actorsFile) read(config.paths.actorsFile);
    read(businessMapPath(config));
    for (const key of tracked) {
      const isStory = (path.posix.dirname(key) === "." ? "" : path.posix.dirname(key)) === config.paths.storiesDir && !path.posix.basename(key).startsWith(".") && key.endsWith(".yaml");
      const relative = config.paths.featuresDir ? key.slice(config.paths.featuresDir.length + 1) : key;
      const ignored = relative.split("/").some((part) => part.startsWith(".")) || ["node_modules/", "dist/", "build/"].some((directory) => key.startsWith(directory));
      const isSlice = !ignored && (config.paths.featuresDir === "" || key.startsWith(config.paths.featuresDir + "/")) && (key.endsWith(config.paths.sliceExtension) || key.endsWith(".feature.yaml"));
      if (isStory || isSlice) read(key);
    }
    const preliminary = parseFiles(root, projectModelFiles(files, policy, businessMapPath(config))?.modelFiles ?? files, config);
    const discovered = files.size;
    for (const source of preliminary.stories.flatMap((story) => story.slices)) read(source);
    const project = files.size === discovered ? preliminary : parseFiles(root, projectModelFiles(files, policy, businessMapPath(config))?.modelFiles ?? files, config);
    return { project, label: commit, kind: "git", secrets: privateValuesIn(files.values()) };
  } catch (error) {
    const label = policy.mockProjection ? "Startup snapshot (Git baseline unavailable)" :
      "Startup snapshot (Git baseline unavailable: " + (error instanceof Error ? error.message.split("\n")[0] : "unknown error") + ")";
    return { project: structuredClone(snapshot.project), label, kind: "startup", secrets: privateValuesIn(snapshot.files.values()) };
  }
}

function textField(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new FeedbackError(400, name + " must contain 1 to " + max + " characters.");
  return value;
}

function parseBatch(body: Record<string, unknown>): BatchInput {
  const clientBatchId = textField(body.clientBatchId, "clientBatchId", 100);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw new FeedbackError(400, "A batch must contain 1 to 20 items.");
  }
  const ids = new Set<string>();
  let messageLength = 0;
  const items = body.items.map((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new FeedbackError(400, "Expected a feedback item.");
    const item = value as Record<string, unknown>;
    const parsed: FeedbackItem = {
      id: textField(item.id, "item id", 100),
      nodeId: textField(item.nodeId, "nodeId", 500),
      reference: textField(item.reference, "reference", 1000),
      revision: textField(item.revision, "revision", 100),
      message: textField(item.message, "message", 4000)
    };
    if (ids.has(parsed.id)) throw new FeedbackError(400, "Batch item IDs must be unique.");
    ids.add(parsed.id);
    messageLength += parsed.message.length;
    return parsed;
  });
  if (messageLength > 16000) throw new FeedbackError(413, "Batch messages exceed 16000 characters.");
  return { clientBatchId, items };
}

function nodeIdentity(node: EventModelProject["nodes"][number]): string {
  return JSON.stringify([node.type, node.sourcePath, node.sourceName, node.label, node.sliceTitle, node.type === "story" ? node.storyId : undefined]);
}

function uniqueNodeIds(project: EventModelProject): Map<string, string | undefined> {
  const ids = new Map<string, string | undefined>();
  for (const node of project.nodes) {
    const key = nodeIdentity(node);
    ids.set(key, ids.has(key) ? undefined : node.id);
  }
  return ids;
}

function captureNode(snapshot: Snapshot, nodeId: string) {
  const node = snapshot.project.nodes.find((item) => item.id === nodeId);
  if (!node) throw new FeedbackError(409, "This element is no longer in the current model.");
  const reference = "em://" + (snapshot.graphSidecar?.model.id ?? "event_model") + "/" + nodeId;
  const yaml = (node.sourcePath && (snapshot.modelFiles ?? snapshot.files).get(node.sourcePath)) || node.raw || node.fields || node.description || node.label;
  if (yaml.length > 64000) throw new FeedbackError(413, "Selected source exceeds 64000 characters.");
  const related = snapshot.project.edges.filter((edge) => edge.source === nodeId || edge.target === nodeId);
  const context = JSON.stringify({ node, validationFindings: snapshot.validation.findings.filter((finding) => finding.nodeId === nodeId || finding.path === node.sourcePath), connections: related.map((edge) => ({ ...edge, sourceNode: snapshot.project.nodes.find((item) => item.id === edge.source), targetNode: snapshot.project.nodes.find((item) => item.id === edge.target) })) });
  if (context.length > 128000) throw new FeedbackError(413, "Connected context exceeds 128000 characters.");
  return { reference, sourcePath: node.sourcePath, yaml, context };
}

function batchRequest(input: BatchInput, receipt: BatchReceipt): FeedbackRequest {
  const first = input.items[0];
  const message = "Batch feedback for " + input.items.length + " nodes. Address every item below before replying once.\n\n" +
    input.items.map((item, index) => (index + 1) + ". " + item.reference + "\n" + item.message).join("\n\n");
  return {
    id: receipt.id, clientRequestId: input.clientBatchId, clientBatchId: input.clientBatchId,
    items: input.items, message, nodeId: first.nodeId, reference: first.reference, createdAt: receipt.createdAt
  };
}

/** The private values that the `screen.mock` of any of these files keeps. */
export function privateValuesIn(files: Iterable<string>): string[] {
  return [...files].flatMap((content) => [...privateMockValues(content)]);
}

function withoutValues<T>(value: T, secrets: readonly string[]): T {
  if (typeof value === "string") return secrets.reduce((text, secret) => text.split(secret).join("<hidden>"), value as string) as T;
  if (Array.isArray(value)) return value.map((item) => withoutValues(item, secrets)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [withoutValues(key, secrets), withoutValues(item, secrets)])) as T;
}

/** Blanks private values in everything a comparison sends, whichever file or field repeats them. */
export function withoutPrivateValues<T extends { project: { root: string } }>(response: T, secrets: readonly string[]): T {
  if (!secrets.length) return response;
  // Longest first, so that a value holding a shorter one is blanked whole.
  const shown = withoutValues(response, [...new Set(secrets)].sort((a, b) => b.length - a.length));
  // The root names the project to the viewer and is in every view, so it stays as it is.
  return { ...shown, project: { ...shown.project, root: response.project.root } };
}

function directoryIdentity(root: string): string {
  const directory = fs.lstatSync(root, { bigint: true });
  if (!directory.isDirectory()) throw new FeedbackError(422, "The project is not a directory.");
  return `${directory.dev}:${directory.ino}:${directory.birthtimeNs}`;
}

type ChangedFile = { path: string; change: "added" | "removed" | "changed"; before?: string; after?: string; hidden?: "part" | "all" };

export class FeedbackSession {
  readonly id = randomUUID();
  readonly token = randomUUID();
  private current: Snapshot;
  private baseline: ReturnType<typeof gitBaseline>;
  private readonly rootIdentity: string;
  private readonly privateProjectKey?: string;
  private state: RequestState = { status: "idle" };
  private history: FeedbackRequest[] = [];
  private batchReceipts = new Map<string, BatchReceipt>();
  private lastSeen?: number;
  private error?: { message: string; source?: { path: string; line?: number; column?: number } };
  private waiter?: () => void;
  private polling = false;
  private generation = 0;
  private readonly store: DraftStore<RequestContext, FeedbackRequest>;
  private draft?: Draft;
  /** The id of the draft folder while one may exist. It is kept when the folder is rewritten, so there is only one. */
  private copy?: string;
  private recovered: Recovery;
  /** The directory this server opened, with links resolved. Everything is read from it and written to it. */
  private readonly root: string;
  /** The path it was opened by, which a link can later point somewhere else. */
  private readonly named: string;
  /** Apply and Discard are the person's: only the viewer link carries this, never what an Agent polls or replies with. */
  readonly reviewKey = randomUUID();

  constructor(target: string, private policy: SnapshotPolicy = {}, stateDirectory?: string) {
    this.named = policy.mockProjection === "granted" ? target : findProjectRoot(target);
    // A granted path must already be canonical, which the read below checks.
    const projectRoot = policy.mockProjection === "granted" ? target : fs.realpathSync(this.named);
    this.root = projectRoot;
    this.rootIdentity = directoryIdentity(projectRoot);
    if (policy.mockProjection === "granted") {
      // Keep the Viewer namespace stable across restarts without putting a host path into the model.
      this.privateProjectKey = "private-project:" + createHash("sha256").update(this.rootIdentity).digest("hex");
    }
    this.store = new DraftStore(projectRoot, stateDirectory);
    // Before the first read, so that a half-finished Apply is never shown as the model.
    const recovery = recoverChanges(projectRoot, this.store.journalFile);
    this.recovered = recovery.outcome;
    this.current = readSnapshot(projectRoot, policy, {});
    this.baseline = gitBaseline(this.current, policy);
    const saved = this.store.load();
    if (this.recovered === "applied") saved.draft = saved.pending = saved.answered = undefined;
    this.draft = saved.draft;
    this.copy = saved.copy;
    if (saved.answered) this.history = [saved.answered];
    // An Agent holds the token of the server that stopped, so whatever it had claimed waits to be claimed again.
    if (saved.pending) this.state = { status: "queued", context: saved.pending };
    this.save();
    recovery.release();
    if (!this.draft && !saved.pending) this.dropCopy();
    this.store.tidy();
  }

  /** Removes the draft folder first and forgets it after, so a server that stops between the two tries again. */
  private dropCopy(): void {
    if (!this.copy) return;
    this.store.removeDraftFolder(this.copy);
    this.copy = undefined;
    this.save();
    this.store.tidy();
  }

  /** Makes a change only if it could be saved, so that repeating a failed request never finds it half accepted. */
  private commit(change: () => void): void {
    const before = { state: this.state, history: [...this.history], draft: this.draft, recovered: this.recovered, generation: this.generation };
    try {
      change();
      this.save();
    } catch (error) {
      Object.assign(this, before);
      throw error;
    }
  }

  private save(): void {
    const pending = this.state.status === "queued" || this.state.status === "working" ? this.state.context : undefined;
    const answered = this.history.at(-1);
    this.store.save({ pending, draft: this.draft, copy: this.copy, answered: answered?.reply === undefined ? undefined : answered });
  }

  /** The model that feedback is about: the current one with the waiting proposal laid over it. */
  private reviewed(): Snapshot {
    return this.overlay().snapshot;
  }

  private overlay(): { snapshot: Snapshot; unmergeable: boolean } {
    if (!this.draft) return { snapshot: this.current, unmergeable: false };
    const files = withChanges(this.current.files, changesBetween(this.draft.base, this.draft.proposed));
    try { return { snapshot: builtSnapshot(this.current.project.root, files, this.policy), unmergeable: false }; }
    // An edit made beside the proposal can leave the two unable to load together, so the proposal is shown alone.
    catch { return { snapshot: builtSnapshot(this.current.project.root, new Map(this.draft.proposed), this.policy), unmergeable: true }; }
  }

  /** Every file Apply would write, as text the viewer may show: a comment or a hidden value changes no node. */
  private changedFiles(draft: Draft, secrets: ReadonlySet<string>): ChangedFile[] {
    const shown = (content: string | undefined) => content === undefined || !this.policy.mockProjection
      ? { text: content, hidden: false } : maskPrivateMockText(content, secrets);
    return changesBetween(draft.base, draft.proposed).map((change) => {
      const before = shown(change.before);
      const after = shown(change.after);
      const unshown = [[change.before, before], [change.after, after]].some(([content, side]) => content !== undefined && (side as typeof before).text === undefined);
      return {
        path: change.path,
        change: change.before === undefined ? "added" : change.after === undefined ? "removed" : "changed",
        ...(unshown ? { hidden: "all" } : { before: before.text, after: after.text, ...(before.hidden || after.hidden ? { hidden: "part" } : {}) })
      };
    });
  }

  private proposalId(): string | undefined {
    return this.draft && filesRevision(new Map(changesBetween(this.draft.base, this.draft.proposed)
      .map((change) => [change.path, JSON.stringify(change)])));
  }

  publicProject<T extends EventModelProject>(project: T): T {
    return this.privateProjectKey ? { ...project, root: this.privateProjectKey } : project;
  }

  currentPrivateMockReferences(revision: string): ReadonlyMap<string, string> | undefined {
    if (!this.error && this.current.revision === revision) return this.current.privateMockReferences;
  }

  refresh(): Snapshot {
    try {
      if (directoryIdentity(fs.realpathSync(this.named)) !== this.rootIdentity) {
        throw new FeedbackError(422, "The project path no longer leads to the directory this server opened. Restart emviz.");
      }
      this.current = readSnapshot(this.root, this.policy, {});
      this.error = undefined;
      return this.current;
    } catch (error) {
      this.error = this.policy.mockProjection === "granted" && !(error instanceof ProjectionError) ? { message: "The model could not be projected safely." } : {
        message: error instanceof Error ? error.message : String(error),
        source: error instanceof ModelSourceError ? { path: error.sourcePath, line: error.line, column: error.column } : undefined
      };
      throw new FeedbackError(422, this.error.message);
    }
  }

  private archive(request: FeedbackRequest): void {
    this.history = [...this.history.filter((entry) => entry.id !== request.id), { ...request }].slice(-20);
  }

  snapshot(view: string) {
    try { this.refresh(); } catch {}
    let displayed = this.current;
    let project = displayed.project;
    let diff: ReturnType<typeof diffEventModelProjects>["diff"] | undefined;
    let revision = this.current.revision;
    let target = this.current.project;
    // The files of every version this view compares: a value removed on one side can stay behind on the other.
    const versions: Files[] = [this.current.files];
    const overlay = view === "draft" && this.draft ? this.overlay() : undefined;
    if (overlay) {
      displayed = overlay.snapshot;
      versions.push(this.draft!.base, this.draft!.proposed);
      const result = diffEventModelProjects(this.current.project, displayed.project, { base: "Current YAML", target: "Agent draft" });
      project = result.project;
      diff = result.diff;
      revision = displayed.revision;
      target = displayed.project;
    } else if (view === "session") {
      const result = diffEventModelProjects(this.baseline.project, project, { base: this.baseline.label, target: "Working tree (all edits)" });
      project = result.project;
      diff = result.diff;
    } else if (view === "turn" && (this.state.status === "working" || this.state.status === "completed")) {
      const after = this.state.status === "completed" ? this.state.after : this.current;
      displayed = after;
      versions.push(this.state.before.files, after.files);
      const result = diffEventModelProjects(this.state.before.project, after.project, { base: "Request " + this.state.context.request.id + " start", target: this.state.status === "completed" ? "Request reply (all edits)" : "Working tree (all edits)" });
      project = result.project;
      diff = result.diff;
    }
    const currentIds = uniqueNodeIds(target);
    const currentNodeIds: Record<string, string> = Object.fromEntries(project.nodes.flatMap((node) => {
      const id = currentIds.get(nodeIdentity(node));
      return id === undefined || diff?.nodeStatus[node.id] === "removed" ? [] : [[node.id, id]];
    }));
    const secrets = diff && this.policy.mockProjection
      ? [...this.baseline.secrets, ...versions.flatMap((files) => privateValuesIn(files.values()))]
      : [];
    return withoutPrivateValues({
      sessionId: this.id,
      ...(this.policy.mockProjection === "granted" && view !== "current" ? {} : { token: this.token }),
      revision, displayedRevision: displayed.revision, currentNodeIds,
      project: { ...project, graphSidecar: displayed.graphSidecar },
      validation: displayed.validation, diff,
      baseline: { kind: this.baseline.kind, label: this.baseline.label },
      error: this.error?.message, errorSource: this.error?.source, stale: Boolean(this.error),
      draft: this.draft && {
        id: this.proposalId()!,
        conflicts: conflicts(this.current.project.root, changesBetween(this.draft.base, this.draft.proposed)),
        interrupted: this.recovered === "rolled-back",
        unmergeable: overlay?.unmergeable,
        files: overlay && this.changedFiles(this.draft, new Set(secrets))
      },
      feedback: {
        status: this.state.status,
        request: "context" in this.state ? this.state.context?.request : undefined,
        history: this.history,
        agent: { connected: this.lastSeen !== undefined && Date.now() - this.lastSeen < 60000, lastSeen: this.lastSeen }
      }
    }, secrets);
  }

  submit(body: Record<string, unknown>): FeedbackRequest {
    const clientRequestId = textField(body.clientRequestId, "clientRequestId", 100);
    const message = textField(body.message, "message", 4000);
    const nodeId = textField(body.nodeId, "nodeId", 500);
    const revision = textField(body.revision, "revision", 100);
    if (this.batchReceipts.has(clientRequestId)) throw new FeedbackError(409, "Request ID already belongs to a batch.");
    const active = "context" in this.state ? this.state.context?.request : undefined;
    const known = active?.clientRequestId === clientRequestId ? active : this.history.find((item) => item.clientRequestId === clientRequestId);
    if (known?.clientRequestId === clientRequestId) {
      if (known.message !== message || known.nodeId !== nodeId) throw new FeedbackError(409, "Request ID already used with different content.");
      return known;
    }
    if (this.state.status === "stopped") throw new FeedbackError(409, "Feedback is stopped.");
    if (this.state.status === "working" || this.state.status === "queued") throw new FeedbackError(409, "Finish or stop the active request first.");
    this.refresh();
    const snapshot = this.reviewed();
    if (revision !== snapshot.revision) throw new FeedbackError(409, "Model changed. Refresh and select the element again.");
    const captured = captureNode(snapshot, nodeId);
    const request: FeedbackRequest = {
      id: randomUUID(), clientRequestId, message, nodeId, createdAt: Date.now(), reference: captured.reference
    };
    this.commit(() => { this.state = { status: "queued", context: { request, revision, ...captured } }; });
    this.waiter?.();
    return request;
  }

  submitBatch(body: Record<string, unknown>): FeedbackRequest {
    const input = parseBatch(body);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const active = "context" in this.state ? this.state.context?.request : undefined;
    const receipt = this.batchReceipts.get(input.clientBatchId);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw new FeedbackError(409, "Batch ID already used with different content.");
      return active?.id === receipt.id ? active : this.history.find((item) => item.id === receipt.id) ?? batchRequest(input, receipt);
    }
    if (active?.clientRequestId === input.clientBatchId || this.history.some((item) => item.clientRequestId === input.clientBatchId)) {
      throw new FeedbackError(409, "Batch ID already belongs to a request.");
    }
    if (this.state.status === "stopped") throw new FeedbackError(409, "Feedback is stopped.");
    if (this.state.status === "working" || this.state.status === "queued") throw new FeedbackError(409, "Finish or stop the active request first.");
    if (this.batchReceipts.size >= 1000) throw new FeedbackError(429, "This session has accepted 1000 batches. Restart the project server before sending another batch.");
    this.refresh();
    const snapshot = this.reviewed();
    const currentIds = uniqueNodeIds(snapshot.project);
    const items = input.items.map((item): CapturedFeedbackItem => {
      if (item.revision !== snapshot.revision) throw new FeedbackError(409, "Model changed. Review and queue each element again.");
      const captured = captureNode(snapshot, item.nodeId);
      if (item.reference !== captured.reference) throw new FeedbackError(409, "An item reference does not match its current node.");
      const node = snapshot.project.nodes.find((candidate) => candidate.id === item.nodeId)!;
      if (currentIds.get(nodeIdentity(node)) !== node.id) throw new FeedbackError(409, "An item is ambiguous. Select a uniquely named current node.");
      return { ...item, ...captured };
    });
    const context = JSON.stringify({ kind: "batch", revision: snapshot.revision, items });
    if (Buffer.byteLength(context) > 1024 * 1024) throw new FeedbackError(413, "Batch captured context exceeds 1 MiB.");
    const accepted = { fingerprint, id: randomUUID(), createdAt: Date.now() };
    const request = batchRequest(input, accepted);
    const yaml = items.map((item, index) => "# Item " + (index + 1) + " " + item.reference + "\n" + item.yaml).join("\n\n");
    this.commit(() => { this.state = { status: "queued", context: { request, items, revision: snapshot.revision, yaml, context } }; });
    this.batchReceipts.set(input.clientBatchId, accepted);
    this.waiter?.();
    return request;
  }

  async poll(agent: unknown, signal?: AbortSignal, waitMs = 25000) {
    const agentId = textField(agent, "agent", 100);
    if (this.polling) throw new FeedbackError(409, "Only one poll may wait at a time.");
    if (this.state.status === "working" && this.state.agentId !== agentId) throw new FeedbackError(409, "Another agent owns the active request.");
    this.polling = true;
    const generation = this.generation;
    this.lastSeen = Date.now();
    try {
      if (this.state.status !== "queued" && this.state.status !== "working" && this.state.status !== "stopped") {
        await new Promise<void>((resolve) => {
          const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); this.waiter = undefined; resolve(); };
          const timer = setTimeout(finish, Math.min(25000, Math.max(0, waitMs)));
          this.waiter = finish;
          signal?.addEventListener("abort", finish, { once: true });
          if (signal?.aborted) finish();
        });
      }
      if (signal?.aborted) return { status: "disconnected", next_step: "Reconnect only if this session is still wanted." };
      this.lastSeen = Date.now();
      if (generation !== this.generation || this.state.status === "stopped") return { status: "stopped", next_step: "Stop polling and stop editing. The server cannot stop your process." };
      if (this.state.status === "queued") {
        const before = this.refresh();
        if (this.reviewed().revision !== this.state.context.revision) {
          this.archive({ ...this.state.context.request, reply: this.state.context.items ? "Model changed before the agent started. Review every item and send a new batch." : "Model changed before the agent started. Select the element and send again." });
          this.state = { status: "idle" };
          this.save();
          if (!this.draft) this.dropCopy();
          throw new FeedbackError(409, "Model changed before claim. Request cancelled.");
        }
        this.state.context.request.agentId = agentId;
        this.state = { status: "working", context: this.state.context, agentId, before, turn: this.startTurn(before) };
      }
      if (this.state.status === "working") {
        const { context, turn } = this.state;
        return { status: "request", request: { ...context.request, ...(context.items ? { items: context.items } : {}), sourcePath: context.sourcePath, yaml: context.yaml, context: context.context, projectRoot: this.current.project.root, draftRoot: turn.folder, revision: context.revision }, next_step: (context.items ? "Apply all feedback items as one batch using their captured node references and context. Re-read the files before each edit without retargeting an item. Reply once after the whole batch. " : "") + "Edit the model files under draftRoot, a draft copy of projectRoot, and validate it there. Do not edit projectRoot: the person applies or discards your draft in the viewer, which you must not do for them. Then run emviz reply with this request ID and the same --url, --token, and --agent. Do not start a second request or commit/reset files automatically." };
      }
      return { status: "timeout", next_step: "Run emviz poll again with the same --url, --token, and --agent. Wait in the foreground." };
    } finally { this.polling = false; }
  }

  private startTurn(current: Snapshot): Turn {
    const changes = this.draft ? changesBetween(this.draft.base, this.draft.proposed) : [];
    // Files the proposal leaves alone are taken as they are now; the ones it changes keep what it was made from.
    const base = new Map(current.files);
    for (const change of changes) {
      if (change.before === undefined) base.delete(change.path);
      else base.set(change.path, change.before);
    }
    const start = withChanges(current.files, changes);
    const draftId = this.draft?.id ?? this.copy ?? randomUUID();
    // Recorded before the folder exists, so that no folder is ever left that nothing names.
    this.copy = draftId;
    this.save();
    return { draftId, folder: this.store.writeDraftFolder(draftId, start), base, start };
  }

  /** The model files of a draft folder, including ones the Agent's edit took out of the model. */
  private readDraft(turn: Turn): Snapshot {
    let snapshot: Snapshot;
    try { snapshot = readSnapshot(turn.folder, this.policy, { also: turn.start.keys() }); }
    catch (error) {
      if (error instanceof FeedbackError) throw error;
      const message = this.policy.mockProjection === "granted" && !(error instanceof ProjectionError) ? "The draft could not be projected safely."
        : error instanceof Error ? error.message : String(error);
      throw new FeedbackError(422, message);
    }
    return snapshot;
  }

  reply(body: Record<string, unknown>): FeedbackRequest {
    const id = textField(body.id, "id", 100);
    const agentId = textField(body.agent, "agent", 100);
    const reply = textField(body.reply, "reply", 8000);
    const recorded = this.history.find((entry) => entry.id === id && entry.agentId === agentId && entry.reply !== undefined);
    if (recorded) {
      if (recorded.reply !== reply) throw new FeedbackError(409, "Reply already recorded with different content.");
      return recorded;
    }
    if (this.state.status !== "working" || this.state.context.request.id !== id || this.state.agentId !== agentId) throw new FeedbackError(409, "No matching request owned by this agent.");
    const { turn } = this.state;
    const written = this.readDraft(turn).files;
    let after: Snapshot;
    let draft = this.draft;
    let recovered = this.recovered;
    if (changesBetween(turn.start, written).length) {
      draft = changesBetween(turn.base, written).length ? { id: turn.draftId, base: turn.base, proposed: written } : undefined;
      recovered = "none";
      // The proposal stands even while the current model cannot be read.
      try { after = this.refresh(); } catch { after = this.current; }
    } else {
      // An older skill edits the current YAML instead, which Turn diff shows as before.
      after = this.refresh();
    }
    const request = { ...this.state.context.request, reply };
    const completed: RequestState = { status: "completed", context: { ...this.state.context, request }, agentId, before: this.state.before, after };
    this.commit(() => {
      this.draft = draft;
      this.recovered = recovered;
      this.state = completed;
      this.archive(request);
    });
    if (!this.draft) this.dropCopy();
    this.lastSeen = Date.now();
    return request;
  }

  private reviewedProposal(id: unknown): Draft {
    const proposal = textField(id, "draft", 100);
    if (!this.draft || this.proposalId() !== proposal) throw new FeedbackError(409, "The draft changed. Review it again.");
    if (this.store.savedDraftId() !== this.draft.id) throw new FeedbackError(409, "Another emviz server on this project applied or discarded this draft. Restart this server.");
    return this.draft;
  }

  private resolveDraft(): void {
    this.commit(() => {
      this.draft = undefined;
      this.recovered = "none";
      this.generation += this.state.status === "working" ? 1 : 0;
      if (this.state.status !== "stopped") this.state = { status: "idle" };
    });
    this.dropCopy();
  }

  apply(id: unknown): void {
    const draft = this.reviewedProposal(id);
    if (this.state.status === "working" || this.state.status === "queued") throw new FeedbackError(409, "Wait for the Agent's reply, or stop the request, before applying.");
    // Judged against the files as they are now, not as some earlier view read them.
    try { this.refresh(); }
    catch (error) { throw new FeedbackError(409, "The current model cannot be read, so nothing was written. " + (error as Error).message); }
    if (this.overlay().unmergeable) throw new FeedbackError(409, "This proposal cannot be combined with the current model. Discard it and ask again. Nothing was written.");
    let release: () => void;
    try {
      release = writeChanges(this.current.project.root, changesBetween(draft.base, draft.proposed), draft.proposed, this.store.prepareJournal());
    } catch (error) {
      if (error instanceof ApplyRefused) throw new FeedbackError(409, error.message);
      // A file system error names host paths, which a granted viewer is not told.
      const reason = this.policy.mockProjection === "granted" ? "a file could not be written." : error instanceof Error ? error.message : String(error);
      throw new FeedbackError(500, "The draft was not applied: " + reason);
    }
    this.resolveDraft();
    release();
    this.store.tidy();
    try { this.refresh(); } catch {}
  }

  discard(id: unknown): void {
    this.reviewedProposal(id);
    this.resolveDraft();
  }

  stop(): void {
    this.generation += 1;
    const context = "context" in this.state ? this.state.context : undefined;
    this.commit(() => {
      if (context) this.archive(context.request);
      this.state = { status: "stopped", context };
    });
    if (!this.draft) this.dropCopy();
    this.lastSeen = undefined;
    this.waiter?.();
  }

  /** Ends this server without cancelling what waits on disk for the next one. */
  close(): void {
    this.generation += 1;
    this.lastSeen = undefined;
    this.state = { status: "stopped", context: "context" in this.state ? this.state.context : undefined };
    this.waiter?.();
  }

  start(): void {
    if (this.state.status !== "stopped") throw new FeedbackError(409, "Session is already running.");
    this.state = { status: "idle" };
  }
}

export async function readJson(req: IncomingMessage, maxBytes = 32768): Promise<Record<string, unknown>> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new FeedbackError(415, "Use application/json.");
  const content = await new Promise<Buffer>((resolve, reject) => {
    let size = 0;
    let failed = false;
    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        parts.length = 0;
        reject(new FeedbackError(413, "Request exceeds " + (maxBytes / 1024) + " KiB."));
      } else parts.push(chunk);
    });
    req.once("end", () => { if (!failed) resolve(Buffer.concat(parts)); });
    req.once("error", reject);
    req.once("aborted", () => reject(new FeedbackError(400, "Request disconnected.")));
  });
  try {
    const value: unknown = JSON.parse(content.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch { throw new FeedbackError(400, "Expected a JSON object."); }
}

function reviewer(req: IncomingMessage, session: FeedbackSession): void {
  if (!validToken(req, session.reviewKey, "x-emviz-review")) {
    throw new FeedbackError(403, "Only the viewer opened from the link emviz printed can apply or discard. Open the current viewerUrl and try again.");
  }
}

export type CurrentMockProvider = (project: EventModelProject, revision: string, signal: AbortSignal) =>
  ServedMockTable | undefined | Promise<ServedMockTable | undefined>;

export async function handleFeedback(
  req: IncomingMessage, res: ServerResponse, session: FeedbackSession, close: () => void | Promise<void>,
  currentMocks?: CurrentMockProvider
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/api/session" && !url.pathname.startsWith("/api/feedback/")) return false;
  const send = (value: unknown) => { res.setHeader("content-type", "application/json; charset=utf-8"); res.setHeader("cache-control", "no-store"); res.end(JSON.stringify(value)); };
  try {
    if (url.pathname === "/api/session" && req.method === "GET") {
      const view = url.searchParams.get("view") ?? "current";
      if (!["current", "session", "turn", "draft"].includes(view)) throw new FeedbackError(400, "Unknown view.");
      const snapshot = session.snapshot(view);
      const visible = { ...snapshot, project: session.publicProject(snapshot.project) };
      if (currentMocks && view === "current" && !snapshot.stale && validToken(req, session.token)) {
        // The viewer asks for images apart, so neither preparing nor sending them holds back the model.
        if (url.searchParams.get("images") === "omit") {
          const references = session.currentPrivateMockReferences(snapshot.displayedRevision);
          const declared = snapshot.project.slices.some(({ path, screen }) => screen.type === "user" && Boolean(references?.get(path) ?? screen.mock));
          send(declared ? { ...visible, mockImages: true } : visible);
          return true;
        }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        res.once("close", cancel);
        try {
          let mocks: ServedMockTable | undefined;
          try {
            mocks = await currentMocks(snapshot.project, snapshot.displayedRevision, controller.signal);
          } catch {
            // A source failure is not a model failure and may include host paths.
          }
          if (res.destroyed) return true;
          if (mocks) {
            const mockRevision = createHash("sha256").update(JSON.stringify(mocks)).digest("hex");
            send(url.searchParams.get("have") === mockRevision ? { ...visible, mockRevision } : { ...visible, mocks, mockRevision });
            return true;
          }
        } finally {
          res.removeListener("close", cancel);
        }
      }
      send(visible);
      return true;
    }
    if (!validToken(req, session.token)) throw new FeedbackError(403, "Invalid session token.");
    if (url.pathname === "/api/feedback/poll" && req.method === "GET") {
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      const result = await session.poll(url.searchParams.get("agent"), controller.signal);
      if (!res.destroyed) send(result);
      return true;
    }
    if (req.method !== "POST") throw new FeedbackError(405, "Method not allowed.");
    const body = await readJson(req, url.pathname === "/api/feedback/batch" ? 128 * 1024 : 32768);
    switch (url.pathname) {
      case "/api/feedback/request": send(session.submit(body)); break;
      case "/api/feedback/batch": send(session.submitBatch(body)); break;
      case "/api/feedback/reply": send({ request: session.reply(body), next_step: "Run emviz poll with the same connection options." }); break;
      case "/api/feedback/stop": session.stop(); send({ status: "stopped" }); break;
      case "/api/feedback/start": session.start(); send({ status: "idle" }); break;
      case "/api/feedback/apply": reviewer(req, session); session.apply(body.draft); send({ status: "applied" }); break;
      case "/api/feedback/discard": reviewer(req, session); session.discard(body.draft); send({ status: "discarded" }); break;
      case "/api/feedback/close": session.close(); send({ status: "closed" }); await close(); break;
      default: throw new FeedbackError(404, "Unknown feedback endpoint.");
    }
  } catch (error) {
    if (!res.destroyed) { res.statusCode = error instanceof FeedbackError ? error.status : 500; send({ error: error instanceof Error ? error.message : String(error) }); }
  }
  return true;
}
