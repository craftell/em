// Intent: fixes and features add one change note each, and release preparation builds the version and
// release notes from them while keeping earlier notes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { largestBump, readChanges, releaseNote } from "./release.mjs";

const run = promisify(execFile);

const screens = `---
bump: patch
---
On macOS and Windows, \`emviz serve --screen-mock-dir\` shows every valid image, however many a model
has.

## Compatibility

Some damaged PNG files that the browser accepted before now say **Invalid image**.

## Verification

- On Windows 11, \`serve\` showed all 24 PNG screens of 2880 by 1800 pixels.
`;
const jump = `---
bump: minor
---
Press **/**, type a Slice name, and press **Enter** in the search box to open it.

## Compatibility

The model format and CLI arguments are unchanged.

## Verification

- In Chrome on Linux, Back and Forward restored the recorded places.
`;

async function repository(t, changes) {
  const root = await mkdtemp(path.join(os.tmpdir(), "em-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ["scripts", "packages/cli", "docs/releases", ".changes"]) {
    await mkdir(path.join(root, directory), { recursive: true });
  }
  await cp(new URL("./release.mjs", import.meta.url), path.join(root, "scripts/release.mjs"));
  await writeFile(path.join(root, "packages/cli/package.json"), '{ "name": "emviz", "version": "0.31.0-rc.1" }\n');
  await writeFile(path.join(root, "docs/releases/0.31.0-rc.1.md"), "# emviz 0.31.0-rc.1\n");
  for (const [name, text] of Object.entries(changes)) await writeFile(path.join(root, ".changes", name), text);
  const git = (...args) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root });
  await git("init", "-q");
  await git("add", ".");
  await git("commit", "-qm", "start");
  return {
    read: (file) => readFile(path.join(root, file), "utf8"),
    list: (directory) => readdir(path.join(root, directory)),
    prepare: () => run(process.execPath, [path.join(root, "scripts/release.mjs")]),
    status: async () => (await git("status", "--porcelain")).stdout
  };
}

test("preparing a release turns the change notes into the next version and its release note", async (t) => {
  const repo = await repository(t, { "jump-to-slice.md": jump, "show-every-mock.md": screens });
  await repo.prepare();

  assert.equal(JSON.parse(await repo.read("packages/cli/package.json")).version, "0.31.0");
  assert.equal(
    await repo.read("docs/releases/0.31.0.md"),
    `# emviz 0.31.0

Press **/**, type a Slice name, and press **Enter** in the search box to open it.

On macOS and Windows, \`emviz serve --screen-mock-dir\` shows every valid image, however many a model
has.

This release also includes the changes in [0.31.0-rc.1](0.31.0-rc.1.md).

## Compatibility

The model format and CLI arguments are unchanged.

Some damaged PNG files that the browser accepted before now say **Invalid image**.

## Verification

- In Chrome on Linux, Back and Forward restored the recorded places.

- On Windows 11, \`serve\` showed all 24 PNG screens of 2880 by 1800 pixels.
`
  );
  assert.equal(await repo.read("docs/releases/0.31.0-rc.1.md"), "# emviz 0.31.0-rc.1\n");
  await assert.rejects(repo.list(".changes"), { code: "ENOENT" });
});

test("an unreadable change note stops the release before anything is written", async (t) => {
  const repo = await repository(t, { "jump-to-slice.md": jump, "no-verification.md": "---\nbump: patch\n---\nText.\n" });
  await assert.rejects(repo.prepare(), /no-verification\.md: expected/);
  assert.equal(await repo.status(), "");
});

// A malformed note has to fail on its own pull request, not later when a release is prepared.
test("every pending change note in this repository is readable", () => {
  readChanges(fileURLToPath(new URL("../.changes", import.meta.url)));
});

test("every mix of up to three change notes takes the largest bump and keeps each note once", () => {
  const levels = ["patch", "minor", "major"];
  let mixes = [[]];
  for (let length = 1; length <= 3; length += 1) {
    mixes = mixes.flatMap((mix) => levels.map((level) => [...mix, level]));
    for (const mix of mixes) {
      const changes = mix.map((bump, index) => ({
        bump,
        summary: `summary ${index}.`,
        compatibility: `compatibility ${index}.`,
        verification: `verification ${index}.`
      }));
      assert.equal(largestBump(changes), mix.includes("major") ? "major" : mix.includes("minor") ? "minor" : "patch");
      const note = releaseNote("1.0.0", changes);
      for (const change of changes) {
        for (const text of [change.summary, change.compatibility, change.verification]) {
          assert.equal(note.split(text).length, 2, `${mix}: ${text}`);
        }
      }
    }
  }
});
