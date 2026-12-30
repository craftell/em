import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { ApplyRefused, recoverChanges, writeChanges, type Change } from "./draftApply.js";

// Intent (the person's request): Apply writes only while every changed file is as it was at the request,
// and an interrupted Apply never leaves a mix of old and new files.
const built = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-apply-module-"));
const module = path.join(built, "draftApply.mjs");
buildSync({ entryPoints: [path.join(import.meta.dirname, "draftApply.ts")], outfile: module, platform: "node", format: "esm" });
const roots: string[] = [];
afterAll(() => fs.rmSync(built, { recursive: true, force: true }));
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
  const script = `import { writeChanges } from ${JSON.stringify(pathToFileURL(module).href)};
    writeChanges(${JSON.stringify(root)}, ${JSON.stringify(changes)}, ${JSON.stringify(journal)}, (index) => { if (index === ${point}) process.kill(process.pid, "SIGKILL"); });`;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" });
  expect(result.signal, result.stderr).toBe("SIGKILL");
}

const points = Array.from({ length: changes.length + 1 }, (_, index) => index);

describe("applying a draft", () => {
  it("writes every change and leaves nothing else behind", () => {
    const { root, journal } = project();
    writeChanges(root, changes, journal);
    expect(contents(root)).toEqual(after);
  });

  it.each(changes.map((change) => change.path))("writes nothing when %s is no longer as the request saw it", (name) => {
    const { root, journal } = project();
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.appendFileSync(path.join(root, name), "# typed meanwhile\n");
    const edited = contents(root);
    expect(() => writeChanges(root, changes, journal)).toThrow(new ApplyRefused([name]));
    expect(contents(root)).toEqual(edited);
  });

  it.each(points)("restores what it replaced when an error stops it at point %i", (point) => {
    const { root, journal } = project();
    expect(() => writeChanges(root, changes, journal, (index) => { if (index === point) throw new Error("disk full"); })).toThrow("disk full");
    expect(contents(root)).toEqual(before);
  });

  it.each(points)("finishes an Apply killed at point %i", (point) => {
    const { root, journal } = project();
    applyAndDie(root, journal, point);
    expect(recoverChanges(journal)).toBe("applied");
    expect(contents(root)).toEqual(after);
  });

  it.each(points)("restores the old files around an edit made after a kill at point %i", (point) => {
    const { root, journal } = project();
    applyAndDie(root, journal, point);
    fs.writeFileSync(path.join(root, "events.yaml"), "# someone else's edit\n");
    expect(recoverChanges(journal)).toBe("rolled-back");
    expect(contents(root)).toEqual({ ...before, "events.yaml": "# someone else's edit\n" });
  });

  it("writes through a link inside the project and refuses one that leaves it", () => {
    const { root, journal } = project();
    fs.renameSync(path.join(root, "events.yaml"), path.join(root, "real-events.yaml"));
    fs.symlinkSync("real-events.yaml", path.join(root, "events.yaml"));
    writeChanges(root, [changes[0]!], journal);
    expect(fs.lstatSync(path.join(root, "events.yaml")).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(root, "real-events.yaml"), "utf8")).toBe(after["events.yaml"]);
    const outside = project().root;
    fs.symlinkSync(path.join(outside, "events.yaml"), path.join(root, "outside.yaml"));
    expect(() => writeChanges(root, [{ path: "outside.yaml", before: before["events.yaml"], after: "changed\n" }], journal)).toThrow(ApplyRefused);
    expect(fs.readFileSync(path.join(outside, "events.yaml"), "utf8")).toBe(before["events.yaml"]);
  });
});
