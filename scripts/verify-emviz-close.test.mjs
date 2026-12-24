import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspect, promisify } from "node:util";
import { closeVerificationSession } from "./verify-emviz-session.mjs";

const execute = promisify(execFile);
const token = "97657033-28ec-40ed-9b59-d299975b5f4a";
const closeArgs = ["close", "--url", "http://127.0.0.1:5173/", "--token", token];

test("verify-emviz reports close failures without the credential-bearing command", async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), "emviz-close-test-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const missingCli = join(scratch, "dist", "index.js");
  const cases = [
    ["nonzero exit", process.execPath, [missingCli, ...closeArgs], "exit 1"],
    ["launch failure", missingCli, closeArgs, "no exit status"],
    ["signal", process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')", "--", ...closeArgs], "signal SIGTERM"],
  ];

  for (const [name, command, args, status] of cases) {
    await t.test(name, { skip: name === "signal" && process.platform === "win32" }, async () => {
      await assert.rejects(closeVerificationSession(process.pid, () => execute(command, args)), (error) => {
        const output = inspect(error);
        assert.equal(output.includes(token), false, "the failure exposes the session token");
        assert.equal(output.includes("--token"), false, "the failure includes the close command");
        assert.equal(error.message, `emviz close failed for pid ${process.pid}: ${status}`);
        return true;
      });
    });
  }
});
