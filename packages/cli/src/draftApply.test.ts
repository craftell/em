import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { ApplyRefused, recoverChanges, writeChanges, type Change } from "./draftApply.js";

// Intent (the person's request): Apply writes only while every changed file is as it was at the request,
// and an interrupted Apply never leaves a mix of old and new files.
const built = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-apply-module-"));
const module = path.join(built, "draftApply.mjs");
buildSync({ entryPoints: [path.join(import.meta.dirname, "draftApply.ts")], outfile: module, platform: "node", format: "esm" });
const roots: string[] = [];
afterAll(() => fs.rmSync(built, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const before = { "events.yaml": "events: {}\n", "features/cart.slice.yaml": "slice: Cart\n", "features/old.slice.yaml": "slice: Old\n" };
const after = { "events.yaml": "events:\n  Added: {}\n", "features/cart.slice.yaml": "slice: Cart total\n", "features/new.slice.yaml": "slice: New\n" };
// One edited file, another edited file, one removed and one created.
const changes: Change[] = [
  { path: "events.yaml", before: before["events.yaml"], after: after["events.yaml"] },
  { path: "features/cart.slice.yaml", before: before["features/cart.slice.yaml"], after: after["features/cart.slice.yaml"] },
  { path: "features/old.slice.yaml", before: before["features/old.slice.yaml"] },
  { path: "features/new.slice.yaml", after: after["features/new.slice.yaml"] }
];

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-apply-"));
  roots.push(root);
  for (const [name, content] of Object.entries(before)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return { root, journal: path.join(root, ".journal") };
}

/** Every file under the project, so that a leftover temporary file shows too. */
function contents(root: string): Record<string, string> {
  return Object.fromEntries(fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name)).sort()
    .map((file) => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file, "utf8")]));
}

/** Runs Apply in its own process and kills it at one point, as a crash or a closed terminal would. */
function applyAndDie(root: string, journal: string, point: number) {
  // The point after the last is between the finished Apply and the caller forgetting the proposal.
  const script = `import { writeChanges } from ${JSON.stringify(pathToFileURL(module).href)};
    const die = () => process.kill(process.pid, "SIGKILL");
    writeChanges(${JSON.stringify(root)}, ${JSON.stringify(changes)}, new Map(${JSON.stringify([...proposed])}), ${JSON.stringify(journal)}, (index) => { if (index === ${point}) die(); });
    die();`;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" });
  expect(result.signal, result.stderr).toBe("SIGKILL");
}

const proposed = new Map(Object.entries(after));

function apply(root: string, journal: string, list: readonly Change[] = changes, hook?: (index: number) => void) {
  writeChanges(root, list, proposed, journal, hook)();
}

function recover(root: string, journal: string) {
  const { outcome, release } = recoverChanges(root, journal);
  release();
  return outcome;
}

const points = Array.from({ length: changes.length + 1 }, (_, index) => index);

describe("applying a draft", () => {
  it("writes every change and leaves nothing else behind", () => {
    const { root, journal } = project();
    apply(root, journal);
    expect(contents(root)).toEqual(after);
  });

  it.each(changes.map((change) => change.path))("writes nothing when %s is no longer as the request saw it", (name) => {
    const { root, journal } = project();
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.appendFileSync(path.join(root, name), "# typed meanwhile\n");
    const edited = contents(root);
    expect(() => apply(root, journal)).toThrow(new ApplyRefused([name]));
    expect(contents(root)).toEqual(edited);
  });

  it("leaves a file that someone else set to the proposed content before it was replaced", () => {
    const { root, journal } = project();
    const open = fs.openSync.bind(fs);
    let edited = false;
    vi.spyOn(fs, "openSync").mockImplementation((...args: Parameters<typeof fs.openSync>) => {
      if (!edited && String(args[0]).includes(".emviz-")) {
        fs.writeFileSync(path.join(root, "events.yaml"), after["events.yaml"]);
        fs.rmSync(path.join(root, "features/old.slice.yaml"));
        edited = true;
      }
      return open(...args);
    });
    expect(() => apply(root, journal)).toThrow(new ApplyRefused(["events.yaml", "features/old.slice.yaml"]));
    expect(contents(root)).toEqual({ "events.yaml": after["events.yaml"], "features/cart.slice.yaml": before["features/cart.slice.yaml"] });
  });

  it("leaves such a file alone when the process died before replacing anything", () => {
    const { root, journal } = project();
    applyAndDie(root, journal, 0);
    fs.writeFileSync(path.join(root, "events.yaml"), after["events.yaml"]);
    fs.rmSync(path.join(root, "features/old.slice.yaml"));
    fs.writeFileSync(path.join(root, "features/cart.slice.yaml"), "slice: Theirs\n");
    expect(recover(root, journal)).toBe("rolled-back");
    expect(contents(root)).toEqual({ "events.yaml": after["events.yaml"], "features/cart.slice.yaml": "slice: Theirs\n" });
  });

  it.each(points)("restores what it replaced when an error stops it at point %i", (point) => {
    const { root, journal } = project();
    expect(() => apply(root, journal, changes, (index) => { if (index === point) throw new Error("disk full"); })).toThrow("disk full");
    expect(contents(root)).toEqual(before);
  });

  it.each(points)("finishes an Apply killed at point %i", (point) => {
    const { root, journal } = project();
    applyAndDie(root, journal, point);
    expect(recover(root, journal)).toBe("applied");
    expect(contents(root)).toEqual(after);
  });

  it.each(points)("restores the old files around an edit made after a kill at point %i", (point) => {
    const { root, journal } = project();
    applyAndDie(root, journal, point);
    fs.writeFileSync(path.join(root, "events.yaml"), "# someone else's edit\n");
    expect(recover(root, journal)).toBe("rolled-back");
    expect(contents(root)).toEqual({ ...before, "events.yaml": "# someone else's edit\n" });
  });

  it("still knows a finished Apply was applied after a later edit, until it is released", () => {
    const { root, journal } = project();
    applyAndDie(root, journal, changes.length + 1);
    fs.writeFileSync(path.join(root, "events.yaml"), "# edited after the Apply\n");
    expect(recover(root, journal)).toBe("applied");
    expect(contents(root)).toEqual({ ...after, "events.yaml": "# edited after the Apply\n" });
  });

  it.each(["cart.slice.yaml", "old.slice.yaml"])(
    "restores %s when its replacement failed after the file had already changed", (name) => {
      const { root, journal } = project();
      const rename = fs.renameSync.bind(fs);
      let failed = false;
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        rename(from, to);
        if (!failed && [from, to].some((file) => String(file).endsWith(name))) { failed = true; throw new Error("sync failed"); }
      });
      expect(() => apply(root, journal)).toThrow("sync failed");
      expect(contents(root)).toEqual(before);
    });

  it("stays applied when only syncing the record of its end failed, so no restore can be cut short", () => {
    const { root, journal } = project();
    const rename = fs.renameSync.bind(fs);
    const sync = fs.fsyncSync.bind(fs);
    let fail = false;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      const done = to === journal && fs.readFileSync(from, "utf8").includes('"done":true');
      rename(from, to);
      fail = fail || done;
    });
    vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
      if (fail) { fail = false; throw new Error("sync failed"); }
      sync(fd);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    writeChanges(root, changes, proposed, journal);
    expect(recover(root, journal)).toBe("applied");
    expect(contents(root)).toEqual(after);
  });

  it("restores the old files when the record of its end could not be written", () => {
    const { root, journal } = project();
    const rename = fs.renameSync.bind(fs);
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === journal && fs.readFileSync(from, "utf8").includes('"done":true')) throw new Error("disk full");
      rename(from, to);
    });
    expect(() => apply(root, journal)).toThrow("disk full");
    expect(Object.fromEntries(Object.entries(contents(root)).filter(([name]) => !name.endsWith(".tmp")))).toEqual(before);
  });

  // Windows has no owner-only mode bits.
  it.skipIf(process.platform === "win32")("gives back the files with their permissions, a removed one too", () => {
    const modes = (root: string) => Object.keys(before).map((name) => fs.statSync(path.join(root, name)).mode & 0o777);
    const failed = project();
    const killed = project();
    for (const { root } of [failed, killed]) for (const name of Object.keys(before)) fs.chmodSync(path.join(root, name), 0o600);
    expect(() => apply(failed.root, failed.journal, changes, (index) => { if (index === changes.length) throw new Error("disk full"); })).toThrow("disk full");
    expect(modes(failed.root)).toEqual([0o600, 0o600, 0o600]);
    applyAndDie(killed.root, killed.journal, changes.length);
    fs.writeFileSync(path.join(killed.root, "events.yaml"), "# someone else's edit\n");
    expect(recover(killed.root, killed.journal)).toBe("rolled-back");
    expect(modes(killed.root)).toEqual([0o600, 0o600, 0o600]);
    expect(contents(killed.root)).toEqual({ ...before, "events.yaml": "# someone else's edit\n" });
  });

  it("writes through a link inside the project and refuses one that leaves it", () => {
    const { root, journal } = project();
    fs.renameSync(path.join(root, "events.yaml"), path.join(root, "real-events.yaml"));
    fs.symlinkSync("real-events.yaml", path.join(root, "events.yaml"));
    apply(root, journal, [changes[0]!]);
    expect(fs.lstatSync(path.join(root, "events.yaml")).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(root, "real-events.yaml"), "utf8")).toBe(after["events.yaml"]);
    const outside = project().root;
    fs.symlinkSync(path.join(outside, "events.yaml"), path.join(root, "outside.yaml"));
    expect(() => apply(root, journal, [{ path: "outside.yaml", before: before["events.yaml"], after: "changed\n" }])).toThrow(ApplyRefused);
    expect(fs.readFileSync(path.join(outside, "events.yaml"), "utf8")).toBe(before["events.yaml"]);
  });

  it("refuses two names for one file that the draft would give different content", () => {
    const { root, journal } = project();
    fs.symlinkSync("cart.slice.yaml", path.join(root, "features/alias.slice.yaml"));
    const draft = new Map([["features/cart.slice.yaml", after["features/cart.slice.yaml"]], ["features/alias.slice.yaml", before["features/cart.slice.yaml"]]]);
    expect(() => writeChanges(root, [changes[1]!], draft, journal)).toThrow("features/cart.slice.yaml");
    expect(fs.readFileSync(path.join(root, "features/cart.slice.yaml"), "utf8")).toBe(before["features/cart.slice.yaml"]);
  });

  it("refuses to remove a link, which would leave it broken", () => {
    const { root, journal } = project();
    fs.symlinkSync("old.slice.yaml", path.join(root, "features/alias.slice.yaml"));
    expect(() => apply(root, journal, [{ path: "features/alias.slice.yaml", before: before["features/old.slice.yaml"] }])).toThrow(ApplyRefused);
    expect(fs.readFileSync(path.join(root, "features/old.slice.yaml"), "utf8")).toBe(before["features/old.slice.yaml"]);
  });

  it("leaves a file alone during recovery when its link now points elsewhere", () => {
    const { root, journal } = project();
    fs.renameSync(path.join(root, "events.yaml"), path.join(root, "real-events.yaml"));
    fs.symlinkSync("real-events.yaml", path.join(root, "events.yaml"));
    applyAndDie(root, journal, 0);
    fs.writeFileSync(path.join(root, "other.yaml"), before["events.yaml"]);
    fs.rmSync(path.join(root, "events.yaml"));
    fs.symlinkSync("other.yaml", path.join(root, "events.yaml"));
    expect(recover(root, journal)).toBe("rolled-back");
    expect(fs.readFileSync(path.join(root, "other.yaml"), "utf8")).toBe(before["events.yaml"]);
    expect(fs.readFileSync(path.join(root, "real-events.yaml"), "utf8")).toBe(before["events.yaml"]);
  });
});
