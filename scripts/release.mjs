#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const bumps = ["patch", "minor", "major"];
const headings = ["Compatibility", "Verification"];

export function parseChange(name, text) {
  const match = /^---\nbump: (patch|minor|major)\n---\n([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"));
  const parts = match?.[2].split(/^## (.*)$/m).map((part) => part.trim());
  const [summary, first, compatibility, second, verification] = parts ?? [];
  if (parts?.length !== 5 || String([first, second]) !== String(headings) || !summary || !compatibility || !verification) {
    throw new Error(
      `${name}: expected "bump: patch|minor|major" between --- lines, a summary, ` +
        `then "## Compatibility" and "## Verification", each with text.`
    );
  }
  return { bump: match[1], summary, compatibility, verification };
}

export function readChanges(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory)
    .filter((file) => !file.startsWith("."))
    .sort()
    .map((file) => {
      // Skipping an unexpected file would drop its change from the release without a word.
      if (!file.endsWith(".md")) throw new Error(`${file}: change notes are .md files`);
      return parseChange(file, fs.readFileSync(path.join(directory, file), "utf8"));
    });
}

export function largestBump(changes) {
  return bumps[Math.max(...changes.map((change) => bumps.indexOf(change.bump)))];
}

export function releaseNote(version, changes, candidates = []) {
  const join = (key) => changes.map((change) => change[key]).join("\n\n");
  const links = candidates.map((candidate) => `[${candidate}](${candidate}.md)`).join(", ");
  const earlier = candidates.length ? [`This release also includes the changes in ${links}.`] : [];
  return [
    `# emviz ${version}`,
    join("summary"),
    ...earlier,
    "## Compatibility",
    join("compatibility"),
    "## Verification",
    join("verification")
  ].join("\n\n") + "\n";
}

function prepare() {
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim();
  if (status) throw new Error(`Release requires a clean worktree.\n\n${status}`);

  const changesDir = path.join(root, ".changes");
  const changes = readChanges(changesDir);
  if (!changes.length) throw new Error("No change notes in .changes/, so there is nothing to release.");

  const cliDir = path.join(root, "packages/cli");
  const packagePath = path.join(cliDir, "package.json");
  const original = fs.readFileSync(packagePath, "utf8");
  const current = JSON.parse(original).version;
  execFileSync("npm", ["version", largestBump(changes), "--no-git-tag-version"], { cwd: cliDir, stdio: "ignore" });
  const version = JSON.parse(fs.readFileSync(packagePath, "utf8")).version;

  const notesDir = path.join(root, "docs/releases");
  // Prereleases of the current version were never the release, so this note points to theirs.
  const candidates = current.includes("-")
    ? fs
        .readdirSync(notesDir)
        .filter((file) => file.startsWith(`${current.split("-")[0]}-`))
        .map((file) => path.basename(file, ".md"))
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    : [];
  try {
    fs.writeFileSync(path.join(notesDir, `${version}.md`), releaseNote(version, changes, candidates), { flag: "wx" });
  } catch (error) {
    fs.writeFileSync(packagePath, original);
    throw error;
  }
  fs.rmSync(changesDir, { recursive: true });

  console.log(`Prepared emviz ${version} in packages/cli/package.json and docs/releases/${version}.md.`);
  console.log("Review them, run `pnpm release:dry`, and open a release pull request.");
  console.log(`After it is merged, follow docs/releasing.md to tag emviz-v${version}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    prepare();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
