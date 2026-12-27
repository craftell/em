import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import { materializeGitRef } from "./gitSources.js";

// Use the host’s Git executable while exercising Windows semantics in the native path guard.
vi.mock("node:path", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:path") & { default: typeof path }>();
  return { ...actual, default: { ...actual.default, isAbsolute: actual.win32.isAbsolute } };
});

it.each([
  ["features_dir", "Model directories"], ["stories_dir", "Model directories"],
  ["actors_file", "Actor registry"], ["events_file", "Event registry"],
  ["event_model_dir", "Model directories"]
])("rejects a native absolute %s when opening a Git ref", (key, label) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-git-windows-path-"));
  let copied: string | undefined;
  try {
    fs.mkdirSync(path.join(root, ".event-modeling"));
    const value = key.endsWith("_file") ? `Q:/checkout/models/${key.replace("_file", ".yaml")}` : "Q:/checkout/models";
    fs.writeFileSync(path.join(root, ".event-modeling/config.yaml"), JSON.stringify({ paths: { [key]: value } }));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
    git("init");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Checkout configuration");
    expect(() => { copied = materializeGitRef("HEAD", root); }).toThrow(`${label} must stay inside the project directory.`);
  } finally {
    if (copied) fs.rmSync(copied, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
