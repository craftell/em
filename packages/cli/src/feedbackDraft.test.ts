import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userStateDirectory } from "./draftStore.js";
import { FeedbackSession, handleFeedback } from "./feedback.js";

// Intent (the person's request): an Agent edits a draft copy, the person applies or discards it, and what
// waits for that choice survives a restart.
const slice = "event-model/features/register.slice.yaml";
const events = "event-model/events.yaml";
const roots: string[] = [];
afterEach(() => vi.restoreAllMocks());
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function temporary(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

function project() {
  const root = temporary("emviz-draft-test-");
  fs.mkdirSync(path.join(root, ".event-modeling"), { recursive: true });
  fs.mkdirSync(path.join(root, "event-model/features"), { recursive: true });
  fs.writeFileSync(path.join(root, ".event-modeling/config.yaml"), "paths:\n  features_dir: event-model/features\n");
  fs.writeFileSync(path.join(root, events), "events:\n  Registered:\n    fields: 'id: string'\n");
  fs.writeFileSync(path.join(root, slice), "slice: Register\nscreen:\n  name: Register form\n  executes: [Register]\ncommands:\n  - name: Register\n    fields: 'id: string'\n    produces: [Registered]\n");
  return root;
}

const draftCopies = (state: string) => fs.readdirSync(state).flatMap((name) => fs.readdirSync(path.join(state, name))).filter((name) => name.startsWith("draft-"));

const read = (root: string, name: string) => fs.readFileSync(path.join(root, name), "utf8");

let sent = 0;
function send(session: FeedbackSession) {
  const current = session.snapshot("current");
  // The model that feedback is about includes the waiting draft, which Turn diff shows.
  const revision = current.draft ? session.snapshot("draft").displayedRevision : current.revision;
  return session.submit({ clientRequestId: "request-" + ++sent, nodeId: current.project.nodes.find((node) => node.type === "command")!.id, revision, message: "Add email." });
}

async function claim(session: FeedbackSession) {
  const polled = await session.poll("agent", undefined, 0);
  if (!("request" in polled) || !polled.request) throw new Error("No request: " + polled.status);
  return polled.request;
}

/** A sent request, answered by an Agent that edits the named files of its draft copy. */
async function propose(session: FeedbackSession, edits: Record<string, string>) {
  send(session);
  const request = await claim(session);
  for (const [name, addition] of Object.entries(edits)) fs.appendFileSync(path.join(request.draftRoot, name), addition);
  session.reply({ id: request.id, agent: "agent", reply: "Proposed." });
  return session.snapshot("current").draft!;
}

const query = "queries:\n  - name: Account\n    fields: 'email: string'\n    from_events: [Registered]\n";

describe("an Agent draft", () => {
  // Intent: the user's ask for a business map, edited like the rest of the model: proposed in the draft, then applied.
  it("shows a business map the Agent writes as a change, and Apply writes the file", async () => {
    const root = project();
    fs.writeFileSync(path.join(root, "event-model/features/signup.feature.yaml"), "kind: feature\nschema_version: 1\nid: signup\nname: Sign up\nstories: []\ntimelines: []\n");
    const session = new FeedbackSession(root, undefined, temporary("emviz-draft-state-"));
    const map = "kind: business-map\nschema_version: 1\nfeatures:\n  - feature: signup\n";
    const draft = await propose(session, { "event-model/business-map.yaml": map });
    expect(session.snapshot("draft").diff!.modelChanges?.map((change) => [change.kind, change.status])).toEqual([["business-map", "added"]]);
    expect(fs.existsSync(path.join(root, "event-model/business-map.yaml"))).toBe(false);
    session.apply(draft.id);
    expect(read(root, "event-model/business-map.yaml")).toBe(map);
  });

  // Intent: only the person chooses Apply or Discard; the Agent holds the session token for poll and reply.
  it("is decided only by a request with both the session token and the review key, whatever else is sent", async () => {
    const root = project();
    const session = new FeedbackSession(root, undefined, temporary("emviz-draft-state-"));
    const server = http.createServer((req, res) => { void handleFeedback(req, res, session, () => {}); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + (server.address() as { port: number }).port + "/api/feedback/";
    const values = { absent: undefined, wrong: "00000000-0000-4000-8000-000000000000", session: session.token, review: session.reviewKey };
    try {
      for (const action of ["apply", "discard"] as const) {
        const draft = await propose(session, { [events]: "  # " + action + "\n" });
        const before = read(root, events);
        const cases = Object.entries(values).flatMap(([token, first]) => Object.entries(values).map(([review, second]) => ({ token, review, first, second })));
        // The accepted pair goes last, because it ends the draft.
        cases.sort((a, b) => Number(a.token === "session" && a.review === "review") - Number(b.token === "session" && b.review === "review"));
        for (const { token, review, first, second } of cases) {
          const headers: Record<string, string> = { "content-type": "application/json" };
          if (first) headers["x-emviz-token"] = first;
          if (second) headers["x-emviz-review"] = second;
          const response = await fetch(url + action, { method: "POST", headers, body: JSON.stringify({ draft: draft.id }) });
          const allowed = token === "session" && review === "review";
          expect(response.status, action + " with token " + token + ", review " + review).toBe(allowed ? 200 : 403);
          if (!allowed) {
            expect(read(root, events)).toBe(before);
            expect(session.snapshot("current").draft?.id).toBe(draft.id);
          }
        }
        expect(read(root, events)).toBe(action === "apply" ? before + "  # apply\n" : before);
        expect(session.snapshot("current").draft).toBeUndefined();
      }
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("shows the proposal without touching the model until Apply, then writes exactly the draft", async () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const session = new FeedbackSession(root, {}, state);
    const original = read(root, slice);
    const draft = await propose(session, { [slice]: query });
    expect(read(root, slice)).toBe(original);
    expect(session.snapshot("draft").diff!.summary.nodes.added).toBe(1);
    session.apply(draft.id);
    expect(read(root, slice)).toBe(original + query);
    expect(session.snapshot("current").draft).toBeUndefined();
    expect(fs.readdirSync(state)).toEqual([]);
  });

  // Root and Windows write through the read-only bit.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("tells a granted viewer a failed Apply without the host path", async () => {
    const root = fs.realpathSync(project());
    const session = new FeedbackSession(root, { mockProjection: "granted" }, temporary("emviz-draft-state-"));
    const draft = await propose(session, { [slice]: query });
    const features = path.join(root, path.dirname(slice));
    fs.chmodSync(features, 0o500);
    try {
      expect(() => session.apply(draft.id)).toThrow(/^The draft was not applied: a file could not be written\.$/);
    } finally { fs.chmodSync(features, 0o700); }
  });

  it("leaves the model byte for byte on Discard", async () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const session = new FeedbackSession(root, {}, state);
    const original = read(root, slice);
    const draft = await propose(session, { [slice]: query });
    session.discard(draft.id);
    expect(read(root, slice)).toBe(original);
    expect(session.snapshot("current").draft).toBeUndefined();
    expect(fs.readdirSync(state)).toEqual([]);
  });

  it("refuses Apply after another edit, names the file and writes nothing", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const draft = await propose(session, { [slice]: query, [events]: "  Closed: {}\n" });
    fs.appendFileSync(path.join(root, events), "# typed meanwhile\n");
    const edited = [read(root, slice), read(root, events)];
    expect(session.snapshot("current").draft!.conflicts).toEqual([events]);
    expect(() => session.apply(draft.id)).toThrow("These files changed after the request: " + events + ". Nothing was written.");
    expect([read(root, slice), read(root, events)]).toEqual(edited);
    expect(session.snapshot("current").draft!.id).toBe(draft.id);
  });

  it("refuses a choice about a proposal the person has not seen, and Apply while the Agent works", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const first = await propose(session, { [slice]: query });
    send(session);
    const request = await claim(session);
    expect(() => session.apply(first.id)).toThrow("Wait for the Agent's reply");
    fs.appendFileSync(path.join(request.draftRoot, events), "  Closed: {}\n");
    session.reply({ id: request.id, agent: "agent", reply: "Added Closed." });
    expect(() => session.apply(first.id)).toThrow("The draft changed. Review it again.");
    expect(read(root, events)).not.toContain("Closed");
    session.apply(session.snapshot("current").draft!.id);
    expect(read(root, events)).toContain("Closed");
    expect(read(root, slice)).toContain(query);
  });

  it("gives an unanswered request and the draft to the next server", async () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const first = new FeedbackSession(root, {}, state);
    const draft = await propose(first, { [slice]: query });
    const waiting = send(first);
    await claim(first);
    first.close();
    const second = new FeedbackSession(root, {}, state);
    expect(second.snapshot("current").draft!.id).toBe(draft.id);
    const resent = await claim(second);
    expect(resent.id).toBe(waiting.id);
    expect(read(resent.draftRoot, slice)).toContain(query);
    expect(read(root, slice)).not.toContain(query);
  });

  it("ends the draft when an edit takes the proposal back", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const original = read(root, slice);
    await propose(session, { [slice]: query });
    send(session);
    const request = await claim(session);
    fs.writeFileSync(path.join(request.draftRoot, slice), original);
    session.reply({ id: request.id, agent: "agent", reply: "Removed it." });
    expect(session.snapshot("current").draft).toBeUndefined();
  });

  it("stays working when the draft cannot be loaded", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    send(session);
    const request = await claim(session);
    fs.writeFileSync(path.join(request.draftRoot, slice), "slice: [unterminated");
    expect(() => session.reply({ id: request.id, agent: "agent", reply: "Done" })).toThrow(slice);
    expect(session.snapshot("current").feedback.status).toBe("working");
    expect(session.snapshot("current").stale).toBe(false);
  });

  it("accepts nothing it could not save, so the same request and reply can be repeated", async () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const session = new FeedbackSession(root, {}, state);
    const current = session.snapshot("current");
    const body = { clientRequestId: "once", nodeId: current.project.nodes.find((node) => node.type === "command")!.id, revision: current.revision, message: "Add email." };
    const failNextSave = () => vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw new Error("disk full"); });
    failNextSave();
    expect(() => session.submit(body)).toThrow("disk full");
    expect(session.snapshot("current").feedback.status).toBe("idle");
    const sentRequest = session.submit(body);
    const request = await claim(session);
    fs.appendFileSync(path.join(request.draftRoot, slice), query);
    const reply = { id: sentRequest.id, agent: "agent", reply: "Proposed." };
    failNextSave();
    expect(() => session.reply(reply)).toThrow("disk full");
    session.reply(reply);
    session.close();
    expect(new FeedbackSession(root, {}, state).snapshot("current").draft).toBeDefined();
  });

  it.each(["apply", "discard"] as const)("removes the draft copy at the next start when the server stops right after %s", async (action) => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const session = new FeedbackSession(root, {}, state);
    const draft = await propose(session, { [slice]: query });
    const rm = fs.rmSync.bind(fs);
    const stopped = vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
      if (path.basename(String(target)).startsWith("draft-")) throw new Error("stopped here");
      rm(target, options);
    });
    expect(() => session[action](draft.id)).toThrow("stopped here");
    stopped.mockRestore();
    expect(draftCopies(state)).toHaveLength(1);
    expect(new FeedbackSession(root, {}, state).snapshot("current").draft).toBeUndefined();
    expect(fs.readdirSync(state)).toEqual([]);
  });

  it("keeps one draft copy across restarts and leaves none once a request is stopped", async () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const first = new FeedbackSession(root, {}, state);
    send(first);
    const { draftRoot } = await claim(first);
    first.close();
    const second = new FeedbackSession(root, {}, state);
    expect((await claim(second)).draftRoot).toBe(draftRoot);
    expect(draftCopies(state)).toHaveLength(1);
    second.stop();
    expect(fs.readdirSync(state)).toEqual([]);
  });

  // Intent: drafts hold copies of the model, private Mock values included, so they never go inside the project.
  it.each(["a folder of the project", "a folder of the project that does not exist yet"])("refuses a project state folder that is a link to %s", (kind) => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const first = new FeedbackSession(root, {}, state);
    const running = new FeedbackSession(root, {}, state);
    send(first);
    first.close();
    const [name] = fs.readdirSync(state);
    fs.rmSync(path.join(state, name!), { recursive: true });
    const target = path.join(root, "kept");
    if (!kind.endsWith("yet")) fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(state, name!));
    expect(() => new FeedbackSession(root, {}, state)).toThrow(kind.endsWith("yet") ? "ENOENT" : "inside this project");
    expect(() => send(running)).toThrow();
    expect(fs.existsSync(target) ? fs.readdirSync(target) : []).toEqual([]);
  });

  it("reports a request as accepted when the saved file is in place but its folder could not be synced", () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const session = new FeedbackSession(root, {}, state);
    const sync = fs.fsyncSync.bind(fs);
    vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
      if (fs.fstatSync(fd).isDirectory()) throw new Error("folder not synced");
      sync(fd);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const request = send(session);
    expect(session.snapshot("current").feedback.status).toBe("queued");
    session.close();
    expect(new FeedbackSession(root, {}, state).snapshot("current").feedback.request?.id).toBe(request.id);
  });

  it.each([
    ["a link out of the draft", "inside the project directory", (file: string) => {
      const secret = path.join(temporary("emviz-outside-"), "secret");
      fs.writeFileSync(secret, "events:\n  Secret: {}\n");
      fs.symlinkSync(secret, file);
    }],
    ["a folder", "no longer a file", (file: string) => fs.mkdirSync(file)],
    ["larger than the limit", "at most 512 files and 8 MiB", (file: string) => fs.writeFileSync(file, "#".repeat(8 * 1024 * 1024 + 1))]
  ])("does not take in a file the model no longer names when it is %s", async (_, message, make) => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    send(session);
    const request = await claim(session);
    const draft = request.draftRoot;
    fs.renameSync(path.join(draft, events), path.join(draft, "event-model/renamed.yaml"));
    fs.writeFileSync(path.join(draft, ".event-modeling/config.yaml"), "paths:\n  features_dir: event-model/features\n  events_file: event-model/renamed.yaml\n");
    make(path.join(draft, events));
    expect(() => session.reply({ id: request.id, agent: "agent", reply: "Moved." })).toThrow(message);
    expect(session.snapshot("current").draft).toBeUndefined();
  });

  it("writes nothing when the model can no longer be read, whatever was read before", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const draft = await propose(session, { [slice]: query });
    const before = read(root, slice);
    fs.writeFileSync(path.join(root, events), "events: [unterminated");
    expect(() => session.apply(draft.id)).toThrow("The current model cannot be read, so nothing was written.");
    expect(read(root, slice)).toBe(before);
  });

  it("keeps a state file it cannot read", () => {
    const root = project();
    const state = temporary("emviz-draft-state-");
    const first = new FeedbackSession(root, {}, state);
    send(first);
    first.close();
    const [folder] = fs.readdirSync(state);
    fs.writeFileSync(path.join(state, folder!, "state.json"), "{ a newer format");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    new FeedbackSession(root, {}, state);
    const kept = fs.readdirSync(path.join(state, folder!)).filter((name) => name.startsWith("state.json.unreadable-"));
    expect(kept.map((name) => read(path.join(state, folder!), name))).toEqual(["{ a newer format"]);
  });

  it("refuses a state folder inside the project, and ignores a relative one", () => {
    const root = project();
    expect(() => new FeedbackSession(root, {}, path.join(root, "state"))).toThrow("inside this project");
    const link = path.join(temporary("emviz-draft-state-"), "link");
    fs.symlinkSync(root, link);
    expect(() => new FeedbackSession(root, {}, path.join(link, "state"))).toThrow("inside this project");
    vi.stubEnv("XDG_STATE_HOME", "state");
    expect(userStateDirectory()).toBe(path.join(os.homedir(), ".local", "state", "emviz", "feedback"));
    vi.unstubAllEnvs();
  });

  it("shows a change that no node has, without the private Mock value", async () => {
    const root = project();
    const mocked = read(root, slice).replace("  name: Register form\n", "  name: Register form\n  mock: https://mocks.example/a.png?key=first-secret\n");
    fs.writeFileSync(path.join(root, slice), mocked + "# old note\n");
    const session = new FeedbackSession(root, { mockProjection: "public" }, temporary("emviz-draft-state-"));
    send(session);
    const request = await claim(session);
    fs.writeFileSync(path.join(request.draftRoot, slice), mocked.replace("first-secret", "second-secret") + "# new note\n");
    fs.appendFileSync(path.join(request.draftRoot, events), "# a comment only\n");
    session.reply({ id: request.id, agent: "agent", reply: "Edited." });
    const snapshot = session.snapshot("draft");
    expect(snapshot.diff!.summary.nodes).toMatchObject({ added: 0, removed: 0, changed: 0 });
    const files = snapshot.draft!.files!;
    expect(files.map((file) => file.path)).toEqual([events, slice]);
    expect(files[0]!.after).toContain("# a comment only");
    expect(JSON.stringify(snapshot)).not.toContain("secret");
    expect(files[1]).toMatchObject({ hidden: "part", change: "changed" });
    expect(files[1]!.before).toBe(mocked.replace("https://mocks.example/a.png?key=first-secret", "<hidden>") + "# old note\n");
    expect(files[1]!.after).toContain("# new note");
  });

  // A comment or an anchor can carry the private value a second time.
  it.each([
    ["an earlier address in a comment", "  mock: https://mocks.example/a.png?key=one-secret\n", "  # was https://mocks.example/old.png?key=two-secret\n"],
    ["an anchor elsewhere", "  mock: *shot\n", ""]
  ])("shows no private Mock value from %s", async (_, mock, comment) => {
    const root = project();
    const anchor = mock.includes("*") ? "note: &shot https://mocks.example/a.png?key=one-secret\n" : "";
    fs.writeFileSync(path.join(root, slice), anchor + read(root, slice).replace("  name: Register form\n", "  name: Register form\n" + mock + comment));
    const session = new FeedbackSession(root, { mockProjection: "public" }, temporary("emviz-draft-state-"));
    await propose(session, { [slice]: query });
    const snapshot = session.snapshot("draft");
    expect(snapshot.draft!.files).toHaveLength(1);
    expect(JSON.stringify(snapshot.draft)).not.toContain("secret");
  });

  // The value leaves one side, or the file, and stays behind as text.
  it.each([
    ["a comment left where the Mock was removed", slice, "# was https://mocks.example/a.png?key=one-secret\n"],
    ["a comment in another file", events, "# was https://mocks.example/a.png?key=one-secret\n"]
  ])("shows no removed private Mock value through %s", async (_, target, comment) => {
    const root = project();
    const mock = "  mock: https://mocks.example/a.png?key=one-secret\n";
    fs.writeFileSync(path.join(root, slice), read(root, slice).replace("  name: Register form\n", "  name: Register form\n" + mock));
    const session = new FeedbackSession(root, { mockProjection: "public" }, temporary("emviz-draft-state-"));
    send(session);
    const request = await claim(session);
    fs.writeFileSync(path.join(request.draftRoot, slice), read(request.draftRoot, slice).replace(mock, ""));
    fs.appendFileSync(path.join(request.draftRoot, target), comment);
    session.reply({ id: request.id, agent: "agent", reply: "Removed the Mock." });
    const snapshot = session.snapshot("draft");
    expect(snapshot.draft!.files!.map((file) => file.path)).toContain(target);
    expect(JSON.stringify(snapshot.draft)).not.toContain("secret");
  });

  /** A project inside a folder that holds a model too, which an upward search would find. */
  function nested() {
    const outer = project();
    const root = path.join(outer, "inner");
    fs.cpSync(path.join(outer, ".event-modeling"), path.join(root, ".event-modeling"), { recursive: true });
    fs.cpSync(path.join(outer, "event-model"), path.join(root, "event-model"), { recursive: true });
    return { outer, root };
  }

  it("does not apply into another model once this project's configuration folder is gone", async () => {
    const { outer, root } = nested();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const draft = await propose(session, { [events]: "  # proposed\n" });
    const before = [read(outer, events), read(root, events)];
    fs.rmSync(path.join(root, ".event-modeling"), { recursive: true });
    expect(() => session.apply(draft.id)).toThrow("nothing was written");
    expect([read(outer, events), read(root, events)]).toEqual(before);
  });

  // The project is opened by a path that can come to mean another directory with the same files.
  it.each([
    ["a link is pointed at a copy", (opened: string, copy: string) => { fs.rmSync(opened); fs.symlinkSync(copy, opened); }],
    ["a copy takes the directory's place", (opened: string, copy: string) => {
      const real = fs.realpathSync(opened);
      fs.renameSync(real, real + "-moved");
      roots.push(real + "-moved");
      fs.cpSync(copy, real, { recursive: true });
    }]
  ])("writes nothing once %s", async (_, replace) => {
    const first = project();
    const copy = project();
    const opened = path.join(temporary("emviz-draft-link-"), "opened");
    fs.symlinkSync(first, opened);
    const session = new FeedbackSession(opened, {}, temporary("emviz-draft-state-"));
    const draft = await propose(session, { [events]: "  # proposed\n" });
    const before = read(copy, events);
    replace(opened, copy);
    expect(() => session.apply(draft.id)).toThrow("nothing was written");
    expect([read(opened, events), read(copy, events)]).toEqual([before, before]);
  });

  // The value leaves the Mock and is repeated where no Mock is, so no file can be blanked by itself.
  it.each(["draft", "turn", "session"] as const)("sends no removed private Mock value anywhere in the %s comparison", async (view) => {
    const root = project();
    const sidecar = ".event-modeling/graph.json";
    const address = "https://mocks.example/a.png?key=one-secret";
    const mock = "  mock: " + address + "\n";
    const graph = (name: string) => JSON.stringify({ schemaVersion: 1, model: { id: "register", name }, sources: {}, nodes: {} });
    fs.writeFileSync(path.join(root, sidecar), graph("Register"));
    fs.writeFileSync(path.join(root, slice), read(root, slice).replace("  name: Register form\n", "  name: Register form\n" + mock));
    const session = new FeedbackSession(root, { mockProjection: "public" }, temporary("emviz-draft-state-"));
    send(session);
    const request = await claim(session);
    // An Agent with the previous skills edits the model itself, which the Turn and session comparisons show.
    const folder = view === "draft" ? request.draftRoot : request.projectRoot;
    fs.writeFileSync(path.join(folder, sidecar), graph(address));
    fs.writeFileSync(path.join(folder, slice), read(folder, slice).replace(mock, ""));
    fs.writeFileSync(path.join(folder, events), read(folder, events).replace("id: string", "id: string, " + address));
    session.reply({ id: request.id, agent: "agent", reply: "Moved " + address });
    const snapshot = session.snapshot(view);
    expect(snapshot.diff).toBeDefined();
    expect(snapshot.project.graphSidecar!.model.name).toBe("<hidden>");
    expect(JSON.stringify(snapshot)).not.toContain("one-secret");
  });

  it("does not take another model for a draft whose configuration folder is gone", async () => {
    const state = path.join(project(), "state");
    const session = new FeedbackSession(project(), {}, state);
    send(session);
    const request = await claim(session);
    fs.rmSync(path.join(request.draftRoot, ".event-modeling"), { recursive: true });
    expect(() => session.reply({ id: request.id, agent: "agent", reply: "Done." })).toThrow(".event-modeling");
  });

  it("does not apply a proposal that could only be shown without the current model", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    const draft = await propose(session, { ".event-modeling/config.yaml": "# agent\n" });
    fs.renameSync(path.join(root, events), path.join(root, "event-model/renamed.yaml"));
    fs.writeFileSync(path.join(root, ".event-modeling/config.yaml"), "paths:\n  features_dir: event-model/features\n  events_file: event-model/renamed.yaml\n");
    expect(session.snapshot("draft").draft!.unmergeable).toBe(true);
    expect(() => session.apply(draft.id)).toThrow("cannot be combined");
  });

  it("keeps projectRoot on the model and shows a direct edit beside the waiting draft", async () => {
    const root = project();
    const session = new FeedbackSession(root, {}, temporary("emviz-draft-state-"));
    await propose(session, { [slice]: query });
    send(session);
    const request = await claim(session);
    expect(request.projectRoot).toBe(fs.realpathSync(root));
    // What an Agent with the previous skills does.
    fs.appendFileSync(path.join(request.projectRoot, events), "  Closed: {}\n");
    session.reply({ id: request.id, agent: "agent", reply: "Added Closed." });
    expect(session.snapshot("turn").diff!.summary.nodes.added).toBe(1);
    expect(session.snapshot("draft").draft).toBeDefined();
  });
});
