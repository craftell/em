import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

// Feedback sessions keep drafts in the user's state folder; a test must never read or leave one in the real one.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-test-home-"));
Object.assign(process.env, { HOME: home, XDG_STATE_HOME: home, LOCALAPPDATA: home });
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
