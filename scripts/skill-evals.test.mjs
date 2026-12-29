// Intent: each emviz eval case is its own file, so that parallel branches cannot collide on a number.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";

const run = promisify(execFile);
const script = fileURLToPath(new URL("./skill-evals.mjs", import.meta.url));

test("every emviz eval case file is assembled for an evaluation run", async () => {
  const files = await readdir(new URL("../skills/emviz/evals/cases/", import.meta.url));
  const { stdout } = await run(process.execPath, [script, "emviz"], { maxBuffer: 16 * 1024 * 1024 });
  const { skill_name, evals } = JSON.parse(stdout);
  assert.equal(skill_name, "emviz");
  assert.deepEqual(evals.map(({ name }) => `${name}.json`).sort(), files.sort());
});
