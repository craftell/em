import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadEventModelProjectFromFiles, findProjectRoot, parseConfig, ModelSourceError, type EventModelProject, type ModelConfig } from "@emviz/parser";
import { diffEventModelProjects, type GraphSidecar } from "@emviz/graph";
import { validateEventModelProject } from "@emviz/validator";
import { projectPrivateMockYaml } from "../screen-mock/screen-mock-projection.mjs";
import { validToken } from "./network.js";
import { stringify } from "yaml";
import type { ServedMockTable } from "@emviz/parser/screen-mock-view";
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

function projectModelFiles(files: Map<string, string>, policy: SnapshotPolicy) {
  if (!policy.mockProjection) return;
  const modelFiles = new Map<string, string>();
  const privateMockReferences = new Map<string, string>();
  for (const [name, content] of files) {
    if (name === ".event-modeling/graph.json") {
      modelFiles.set(name, content);
      continue;
    }
    const projected = projectPrivateMockYaml(content, policy.mockProjection === "granted");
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

type RequestState =
  | { status: "idle" }
  | { status: "queued"; context: RequestContext }
  | { status: "working"; context: RequestContext; agentId: string; before: Snapshot }
  | { status: "completed"; context: RequestContext; agentId: string; before: Snapshot; after: Snapshot }
  | { status: "stopped"; context?: RequestContext };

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

export function readSnapshot(target: string, policy: SnapshotPolicy = {}): Snapshot {
  const pinned = policy.mockProjection === "granted";
  const root = pinned ? target : findProjectRoot(target);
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
  const preliminary = parseFiles(root, projectModelFiles(files, policy)?.modelFiles ?? files, config);
  const discovered = files.size;
  for (const source of preliminary.stories.flatMap((story) => story.slices)) {
    const key = sourceKey(root, source);
    // Not sourceExists: its lstat throws for a path below a file, and a folder cannot be read.
    if (fs.statSync(path.resolve(root, key), { throwIfNoEntry: false })?.isFile()) read(key);
  }
  const complete = files.size === discovered;
  if (sourceExists(root, ".event-modeling/graph.json")) read(".event-modeling/graph.json");
  const projected = projectModelFiles(files, policy);
  const project = complete ? preliminary : parseFiles(root, projected?.modelFiles ?? files, config);
  const sidecarText = files.get(".event-modeling/graph.json");
  const graphSidecar = sidecarText === undefined ? undefined : JSON.parse(sidecarText) as GraphSidecar;
  if (graphSidecar !== undefined && (
    !graphSidecar || typeof graphSidecar !== "object" ||
    typeof graphSidecar.model?.id !== "string" ||
    !graphSidecar.nodes || typeof graphSidecar.nodes !== "object" || Array.isArray(graphSidecar.nodes) ||
    Object.values(graphSidecar.nodes).some((node) => !node || typeof node.type !== "string" || !node.selector || typeof node.selector !== "object" || Object.values(node.selector).some((value) => typeof value !== "string"))
  )) throw new FeedbackError(422, "Invalid .event-modeling/graph.json.");
  const validation = validateEventModelProject(project, { sourcePaths: new Set(files.keys()), sidecar: graphSidecar });
  const hash = createHash("sha256");
  for (const [source, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const actual = withinRoot(root, source);
    if (fs.statSync(actual).size > 8 * 1024 * 1024 || fs.readFileSync(actual, "utf8") !== content) throw new FeedbackError(409, "Model changed while reading. Try again.");
    hash.update(JSON.stringify([source, content]));
  }
  return { project, revision: hash.digest("hex"), files, ...projected, graphSidecar, validation };
}

function gitBaseline(snapshot: Snapshot, policy: SnapshotPolicy): { project: EventModelProject; label: string; kind: "git" | "startup" } {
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
    for (const key of tracked) {
      const isStory = (path.posix.dirname(key) === "." ? "" : path.posix.dirname(key)) === config.paths.storiesDir && !path.posix.basename(key).startsWith(".") && key.endsWith(".yaml");
      const relative = config.paths.featuresDir ? key.slice(config.paths.featuresDir.length + 1) : key;
      const ignored = relative.split("/").some((part) => part.startsWith(".")) || ["node_modules/", "dist/", "build/"].some((directory) => key.startsWith(directory));
      const isSlice = !ignored && (config.paths.featuresDir === "" || key.startsWith(config.paths.featuresDir + "/")) && (key.endsWith(config.paths.sliceExtension) || key.endsWith(".feature.yaml"));
      if (isStory || isSlice) read(key);
    }
    const preliminary = parseFiles(root, projectModelFiles(files, policy)?.modelFiles ?? files, config);
    const discovered = files.size;
    for (const source of preliminary.stories.flatMap((story) => story.slices)) read(source);
    const project = files.size === discovered ? preliminary : parseFiles(root, projectModelFiles(files, policy)?.modelFiles ?? files, config);
    return { project, label: commit, kind: "git" };
  } catch (error) {
    const label = policy.mockProjection ? "Startup snapshot (Git baseline unavailable)" :
      "Startup snapshot (Git baseline unavailable: " + (error instanceof Error ? error.message.split("\n")[0] : "unknown error") + ")";
    return { project: structuredClone(snapshot.project), label, kind: "startup" };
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

function privateDirectoryIdentity(root: string): string {
  const directory = fs.lstatSync(root, { bigint: true });
  if (!directory.isDirectory()) throw new FeedbackError(422, "The private project is not a directory.");
  return `${directory.dev}:${directory.ino}:${directory.birthtimeNs}`;
}

export class FeedbackSession {
  readonly id = randomUUID();
  readonly token = randomUUID();
  private current: Snapshot;
  private baseline: ReturnType<typeof gitBaseline>;
  private readonly privateProjectIdentity?: string;
  private readonly privateProjectKey?: string;
  private state: RequestState = { status: "idle" };
  private history: FeedbackRequest[] = [];
  private batchReceipts = new Map<string, BatchReceipt>();
  private lastSeen?: number;
  private error?: { message: string; source?: { path: string; line?: number; column?: number } };
  private waiter?: () => void;
  private polling = false;
  private generation = 0;

  constructor(private target: string, private policy: SnapshotPolicy = {}) {
    if (policy.mockProjection === "granted") {
      this.privateProjectIdentity = privateDirectoryIdentity(target);
      // Keep the Viewer namespace stable across restarts without putting a host path into the model.
      this.privateProjectKey = "private-project:" + createHash("sha256").update(this.privateProjectIdentity).digest("hex");
    }
    this.current = readSnapshot(target, policy);
    this.baseline = gitBaseline(this.current, policy);
  }

  publicProject<T extends EventModelProject>(project: T): T {
    return this.privateProjectKey ? { ...project, root: this.privateProjectKey } : project;
  }

  currentPrivateMockReferences(revision: string): ReadonlyMap<string, string> | undefined {
    if (!this.error && this.current.revision === revision) return this.current.privateMockReferences;
  }

  refresh(): Snapshot {
    try {
      if (this.privateProjectIdentity !== undefined && privateDirectoryIdentity(this.target) !== this.privateProjectIdentity) {
        throw new FeedbackError(422, "The private project directory changed.");
      }
      this.current = readSnapshot(this.target, this.policy);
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
    if (view === "session") {
      const result = diffEventModelProjects(this.baseline.project, project, { base: this.baseline.label, target: "Working tree (all edits)" });
      project = result.project;
      diff = result.diff;
    } else if (view === "turn" && (this.state.status === "working" || this.state.status === "completed")) {
      const after = this.state.status === "completed" ? this.state.after : this.current;
      displayed = after;
      const result = diffEventModelProjects(this.state.before.project, after.project, { base: "Request " + this.state.context.request.id + " start", target: this.state.status === "completed" ? "Request reply (all edits)" : "Working tree (all edits)" });
      project = result.project;
      diff = result.diff;
    }
    const currentIds = uniqueNodeIds(this.current.project);
    const currentNodeIds: Record<string, string> = Object.fromEntries(project.nodes.flatMap((node) => {
      const id = currentIds.get(nodeIdentity(node));
      return id === undefined || diff?.nodeStatus[node.id] === "removed" ? [] : [[node.id, id]];
    }));
    return {
      sessionId: this.id,
      ...(this.policy.mockProjection === "granted" && view !== "current" ? {} : { token: this.token }),
      revision: this.current.revision, displayedRevision: displayed.revision, currentNodeIds,
      project: { ...project, graphSidecar: displayed.graphSidecar },
      validation: displayed.validation, diff,
      baseline: { kind: this.baseline.kind, label: this.baseline.label },
      error: this.error?.message, errorSource: this.error?.source, stale: Boolean(this.error),
      feedback: {
        status: this.state.status,
        request: "context" in this.state ? this.state.context?.request : undefined,
        history: this.history,
        agent: { connected: this.lastSeen !== undefined && Date.now() - this.lastSeen < 60000, lastSeen: this.lastSeen }
      }
    };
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
    const snapshot = this.refresh();
    if (revision !== snapshot.revision) throw new FeedbackError(409, "Model changed. Refresh and select the element again.");
    const captured = captureNode(snapshot, nodeId);
    const request: FeedbackRequest = {
      id: randomUUID(), clientRequestId, message, nodeId, createdAt: Date.now(), reference: captured.reference
    };
    this.state = { status: "queued", context: { request, revision, ...captured } };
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
    const snapshot = this.refresh();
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
    this.batchReceipts.set(input.clientBatchId, accepted);
    this.state = { status: "queued", context: { request, items, revision: snapshot.revision, yaml, context } };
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
        if (before.revision !== this.state.context.revision) {
          this.archive({ ...this.state.context.request, reply: this.state.context.items ? "Model changed before the agent started. Review every item and send a new batch." : "Model changed before the agent started. Select the element and send again." });
          this.state = { status: "idle" };
          throw new FeedbackError(409, "Model changed before claim. Request cancelled.");
        }
        this.state.context.request.agentId = agentId;
        this.state = { status: "working", context: this.state.context, agentId, before };
      }
      if (this.state.status === "working") {
        return { status: "request", request: { ...this.state.context.request, ...(this.state.context.items ? { items: this.state.context.items } : {}), sourcePath: this.state.context.sourcePath, yaml: this.state.context.yaml, context: this.state.context.context, projectRoot: this.current.project.root, revision: this.state.context.revision }, next_step: (this.state.context.items ? "Apply all feedback items as one batch using their captured node references and context. Re-read current files before each edit without retargeting an item. Reply once after the whole batch. " : "") + "Edit canonical YAML directly, validate it, then run emviz reply with this request ID and the same --url, --token, and --agent. Do not start a second request or commit/reset files automatically." };
      }
      return { status: "timeout", next_step: "Run emviz poll again with the same --url, --token, and --agent. Wait in the foreground." };
    } finally { this.polling = false; }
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
    const after = this.refresh();
    const request = { ...this.state.context.request, reply };
    this.state = { ...this.state, status: "completed", context: { ...this.state.context, request }, after };
    this.lastSeen = Date.now();
    this.archive(request);
    return request;
  }

  stop(): void {
    this.generation += 1;
    const context = "context" in this.state ? this.state.context : undefined;
    if (context) this.archive(context.request);
    this.state = { status: "stopped", context };
    this.lastSeen = undefined;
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
      if (!["current", "session", "turn"].includes(view)) throw new FeedbackError(400, "Unknown view.");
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
      case "/api/feedback/close": session.stop(); send({ status: "closed" }); await close(); break;
      default: throw new FeedbackError(404, "Unknown feedback endpoint.");
    }
  } catch (error) {
    if (!res.destroyed) { res.statusCode = error instanceof FeedbackError ? error.status : 500; send({ error: error instanceof Error ? error.message : String(error) }); }
  }
  return true;
}
