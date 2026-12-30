import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FeedbackSession } from "./feedback.js";

// Intent (the person's request), checked over every order of events up to a bound:
// the model changes only by the person's own edits and by Apply; Apply writes only while every file the draft
// changes is as the request saw it; a sent request and a draft stay until Apply or Discard, across restarts.
const slice = "event-model/features/register.slice.yaml";
const events = "event-model/events.yaml";
type Files = Readonly<{ slice: string; events: string }>;
const names = ["slice", "events"] as const;

/** What the rules say should be true, worked out from the actions alone. */
type Expected = {
  canonical: Files;
  draft?: { base: Files; proposed: Files };
  /** A sent request: the model it was written about, and once claimed what the Agent started from. */
  request?: { about: Files; turn?: { base: Files; start: Files } };
};

const overlay = (files: Files, draft: Expected["draft"]): Files => ({
  slice: draft && draft.base.slice !== draft.proposed.slice ? draft.proposed.slice : files.slice,
  events: draft && draft.base.events !== draft.proposed.events ? draft.proposed.events : files.events
});
const same = (a: Files, b: Files) => a.slice === b.slice && a.events === b.events;

const actions = ["send", "claim", "reply", "editSlice", "editEvents", "apply", "discard", "restart"] as const;
type Action = (typeof actions)[number];

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-bounded-"));
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));
const seed: Files = {
  slice: "slice: Register\nscreen:\n  name: Register form\n  executes: [Register]\ncommands:\n  - name: Register\n    fields: 'id: string'\n    produces: [Registered]\n",
  events: "events:\n  Registered:\n    fields: 'id: string'\n"
};

async function run(sequence: readonly Action[]) {
  const root = path.join(scratch, "project");
  const state = path.join(scratch, "state");
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(state, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, ".event-modeling"), { recursive: true });
  fs.mkdirSync(path.join(root, "event-model/features"), { recursive: true });
  fs.writeFileSync(path.join(root, ".event-modeling/config.yaml"), "paths:\n  features_dir: event-model/features\n");
  fs.writeFileSync(path.join(root, slice), seed.slice);
  fs.writeFileSync(path.join(root, events), seed.events);
  const file = (name: keyof Files) => path.join(root, name === "slice" ? slice : events);

  let session = new FeedbackSession(root, {}, state);
  const expected: Expected = { canonical: seed };
  let folder = "";
  let requestId = "";
  let count = 0;

  const step = async (action: Action, at: string) => {
    count += 1;
    if (action === "send") {
      const current = session.snapshot("current");
      const submit = () => session.submit({ clientRequestId: "r" + count, nodeId: current.project.nodes.find((node) => node.type === "command")!.id,
        revision: current.draft ? session.snapshot("turn").displayedRevision : current.revision, message: "Change it." });
      if (expected.request) expect(submit, at).toThrow();
      else { requestId = submit().id; expected.request = { about: overlay(expected.canonical, expected.draft) }; }
    } else if (action === "claim") {
      const request = expected.request;
      const poll = session.poll("agent", undefined, 0);
      if (request && !request.turn && !same(overlay(expected.canonical, expected.draft), request.about)) {
        await expect(poll, at).rejects.toThrow("Model changed before claim");
        expected.request = undefined;
        return;
      }
      const polled = await poll;
      if (!request) { expect(polled.status, at).toBe("timeout"); return; }
      if (!("request" in polled) || !polled.request) throw new Error(at + ": no request");
      expect(polled.request.id, at).toBe(requestId);
      folder = polled.request.projectRoot;
      const { canonical, draft } = expected;
      request.turn ??= {
        base: {
          slice: draft && draft.base.slice !== draft.proposed.slice ? draft.base.slice : canonical.slice,
          events: draft && draft.base.events !== draft.proposed.events ? draft.base.events : canonical.events
        },
        start: overlay(canonical, draft)
      };
    } else if (action === "reply") {
      const turn = expected.request?.turn;
      const send = () => session.reply({ id: requestId || "none", agent: "agent", reply: "Done " + count });
      if (!turn) {
        // A repeated reply to an answered request is accepted as the same reply, never as a new one.
        expect(send, at).toThrow();
        return;
      }
      fs.appendFileSync(path.join(folder, slice), "# agent " + count + "\n");
      send();
      const written = { slice: turn.start.slice + "# agent " + count + "\n", events: turn.start.events };
      expected.draft = same(turn.base, written) ? undefined : { base: turn.base, proposed: written };
      expected.request = undefined;
    } else if (action === "editSlice" || action === "editEvents") {
      const name = action === "editSlice" ? "slice" : "events";
      fs.appendFileSync(file(name), "# person " + count + "\n");
      expected.canonical = { ...expected.canonical, [name]: expected.canonical[name] + "# person " + count + "\n" };
    } else if (action === "apply" || action === "discard") {
      const id = session.snapshot("current").draft?.id ?? "none";
      const draft = expected.draft;
      const stale = draft && names.some((name) => draft.base[name] !== draft.proposed[name] && expected.canonical[name] !== draft.base[name]);
      if (!draft || (action === "apply" && (expected.request || stale))) {
        expect(() => session[action](id), at).toThrow();
        return;
      }
      session[action](id);
      if (action === "apply") expected.canonical = overlay(expected.canonical, draft);
      expected.draft = expected.request = undefined;
    } else {
      session.close();
      session = new FeedbackSession(root, {}, state);
      if (expected.request) delete expected.request.turn;
    }
  };

  for (const [index, action] of sequence.entries()) {
    const at = sequence.slice(0, index + 1).join(" > ");
    await step(action, at);
    for (const name of names) expect(fs.readFileSync(file(name), "utf8"), at).toBe(expected.canonical[name]);
    const snapshot = session.snapshot("current");
    expect(Boolean(snapshot.draft), at).toBe(Boolean(expected.draft));
    const status = snapshot.feedback.status;
    if (expected.request) expect(status, at).toBe(expected.request.turn ? "working" : "queued");
    else expect(["idle", "completed"], at).toContain(status);
  }
}

function* sequences(length: number): Generator<Action[]> {
  if (length === 0) { yield []; return; }
  for (const rest of sequences(length - 1)) for (const action of actions) yield [...rest, action];
}

const BOUND = Number(process.env.EMVIZ_DRAFT_BOUND ?? 3);

describe("every order of events", () => {
  // From a fresh server, and from a waiting draft so that the bound reaches what follows a proposal.
  it.each([["a fresh server", [] as Action[]], ["a waiting draft", ["send", "claim", "reply"] as Action[]]])(
    "keeps the draft rules from %s", async (_name, prefix) => {
      for (const sequence of sequences(BOUND)) await run([...prefix, ...sequence]);
    }, 3_000_000);
});
