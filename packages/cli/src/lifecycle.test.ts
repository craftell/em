import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const execute = promisify(execFile);
const entry = path.resolve(import.meta.dirname, "../dist/index.js");
const roots: string[] = [];
const connections: { url: string; token: string }[] = [];

async function cli(...args: string[]) {
  return execute(process.execPath, [entry, ...args], { timeout: 20000 });
}

function modelStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.get(new URL("/api/model", url), { headers }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.once("error", reject);
    request.setTimeout(5000, () => request.destroy(new Error("HTTP test request timed out.")));
  });
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-host-test-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".event-modeling"), { recursive: true });
  fs.mkdirSync(path.join(root, "event-model/features"), { recursive: true });
  fs.writeFileSync(path.join(root, ".event-modeling/config.yaml"), "paths:\n  features_dir: event-model/features\n");
  fs.writeFileSync(path.join(root, "event-model/events.yaml"), "events:\n  Saved: {}\n");
  fs.writeFileSync(path.join(root, "event-model/features/save.slice.yaml"), "slice: Save\ncommands:\n  - name: Save\n    produces: [Saved]\n");
  return root;
}

async function open(args: string[]) {
  const result = await cli("open", ...args);
  const ready = JSON.parse(result.stdout) as { url: string; viewerUrl: string; token: string; pid: number };
  connections.push(ready);
  return ready;
}

afterEach(async () => {
  const failures: unknown[] = [];
  for (const connection of connections.splice(0)) {
    try { await cli("close", "--url", connection.url, "--token", connection.token); }
    catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, "Could not close owned test server.");
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("built CLI listener lifecycle", () => {
  it("keeps the default listener and legacy stop, poll, and close commands", async () => {
    const ready = await open([fixture()]);
    expect(new URL(ready.url).hostname).toBe("127.0.0.1");
    // A loopback link needs no session token, only the key that lets the person apply or discard a draft.
    expect(ready.viewerUrl.split("#")[0]).toBe(ready.url);
    expect(new URL(ready.viewerUrl).hash).toMatch(/^#review=[0-9a-f-]{36}$/);
    expect(ready.pid).toBeGreaterThan(0);
    const snapshot = await fetch(new URL("/api/session", ready.url)).then((response) => response.json()) as { token: string };
    expect(snapshot.token).toBe(ready.token);
    const stopped = await cli("stop", "--url", ready.url, "--token", ready.token);
    expect(JSON.parse(stopped.stdout).status).toBe("stopped");
    const polled = await cli("poll", "--url", ready.url, "--token", ready.token, "--agent", "host-test");
    expect(JSON.parse(polled.stdout).status).toBe("stopped");
  }, 30000);

  it("propagates an explicit host into the detached child and returned lifecycle origin", async () => {
    const ready = await open([fixture(), "--host", "::1"]);
    expect(new URL(ready.url).hostname).toBe("[::1]");
    // A loopback link needs no session token, only the key that lets the person apply or discard a draft.
    expect(ready.viewerUrl.split("#")[0]).toBe(ready.url);
    expect(new URL(ready.viewerUrl).hash).toMatch(/^#review=[0-9a-f-]{36}$/);
    expect((await fetch(new URL("/api/model", ready.url))).status).toBe(200);
    expect(await modelStatus(ready.url, { Host: "localhost:" + new URL(ready.url).port })).toBe(403);
    expect(await modelStatus(ready.url, { Origin: "http://evil.example" })).toBe(403);
    const stopped = await cli("stop", "--url", ready.url, "--token", ready.token);
    expect(JSON.parse(stopped.stdout).status).toBe("stopped");
  }, 30000);

  it("documents the opt-in host and rejects invalid hosts before sidecar creation", async () => {
    expect((await cli("--help")).stdout).toContain("--host");
    const root = fixture();
    await expect(cli("open", root, "--host", "0.0.0.0")).rejects.toThrow();
    await expect(cli("serve", root, "--host", "device.example")).rejects.toThrow();
    expect(fs.existsSync(path.join(root, ".event-modeling/graph.json"))).toBe(false);
  }, 30000);
});

// Reported on 0.29.6: `serve --help`, a mistyped command, and a missing folder each opened or rewrote the model around them.
describe("built CLI arguments", () => {
  async function run(root: string, args: string[]) {
    const ran = await execute(process.execPath, [entry, ...args], { cwd: root, timeout: 5000 }).then(
      (result) => ({ ...result, code: 0 }),
      (error: { stdout: string; stderr: string; code: number | null }) => error
    );
    // On a regression, `open` leaves its detached server running.
    if (args[0] === "open" && ran.stdout.startsWith("{")) connections.push(JSON.parse(ran.stdout));
    return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr, wrote: fs.existsSync(path.join(root, ".event-modeling/graph.json")) };
  }

  it.each([
    ["open", "emviz open [project-dir]"],
    ["serve", "emviz serve [project-dir]"],
    ["sync", "emviz sync [project-dir]"],
    ["init", "emviz init [project-dir]"],
    ["diff", "emviz diff [base-ref-or-dir]"],
    ["poll", "emviz poll --url"],
    ["reply", "emviz reply <request-id>"],
    ["stop", "emviz stop --url"],
    ["close", "emviz close --url"]
  ])("emviz %s --help prints only its own usage", async (command, usage) => {
    const result = await run(fixture(), [command, "--help"]);
    expect(result).toMatchObject({ code: 0, stderr: "", wrote: false });
    expect(result.stdout.startsWith("Usage: " + usage)).toBe(true);
    const lines = result.stdout.trim().split("\n");
    expect(lines.filter((line) => !line.includes(`emviz ${command} `))).toEqual([]);
  }, 10000);

  it.each([
    "sreve", "validate .", "sreve --help", "./missing",
    "open missing", "serve missing", "sync missing", "init missing", "diff missing",
    "serve missing --screen-mock-https", "sync --dry-run", "sync . --dry-run"
  ])("emviz %s ends with usage and leaves the model alone", async (line) => {
    const result = await run(fixture(), line.split(" "));
    expect(result).toMatchObject({ code: 1, stdout: "", wrote: false });
    expect(result.stderr).toContain("Usage: emviz");
    expect(result.stderr).toMatch(/sreve|validate|missing|--dry-run/);
  }, 10000);

  // Intent (the ask): a folder without a model tells a newcomer where to try emviz and how to create a model.
  it.each([".", "serve", "open", "sync"])("emviz %s in a folder without a model names what is missing, the sample and how to create one", async (line) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-empty-test-"));
    roots.push(root);
    const result = await run(root, line.split(" "));
    expect(result).toMatchObject({ code: 1, stdout: "", wrote: false });
    expect(result.stderr).toContain(".event-modeling/config.yaml");
    expect(result.stderr).toContain("https://craftell.github.io/em/");
    expect(result.stderr).toContain("gh skill install craftell/em");
    expect(result.stderr).toContain("Usage: emviz");
  }, 10000);
});
