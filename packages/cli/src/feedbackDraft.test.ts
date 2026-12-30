import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userStateDirectory } from "./draftStore.js";
import { FeedbackSession } from "./feedback.js";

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
