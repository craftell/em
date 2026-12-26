import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { materializeGitRef } from "./gitSources.js";

it.each(["event-model", "models/checkout"])("does not read mock blobs when comparing Git refs with model directory %s", (eventModelDir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-git-mocks-"));
  let copied: string | undefined;
  try {
    const put = (name: string, content: string | Buffer) => {
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    };
    put(".event-modeling/config.yaml", JSON.stringify({ paths: { event_model_dir: eventModelDir, features_dir: eventModelDir } }));
    put("event-model/events.yaml", "events: {}\n");
    put(`${eventModelDir}/mocks/checkout.slice.yaml`, Buffer.alloc(21 * 1024 * 1024));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
    git("init");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Checkout model");
    copied = materializeGitRef("HEAD", root);
    expect(fs.existsSync(path.join(copied, eventModelDir, "mocks", "checkout.slice.yaml"))).toBe(false);
    expect(fs.readFileSync(path.join(copied, "event-model/events.yaml"), "utf8")).toBe("events: {}\n");
  } finally {
    if (copied) fs.rmSync(copied, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
