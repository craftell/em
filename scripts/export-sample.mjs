#!/usr/bin/env node
// Saves the public example as the standalone HTML that the viewer's Export button produces.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const output = path.resolve(process.argv[2] ?? path.join(root, "_site"), "index.html");

// Copying only the model keeps the rest of the checkout, and its path, out of the published file.
const project = mkdtempSync(path.join(os.tmpdir(), "emviz-sample-"));
for (const folder of [".event-modeling", "event-model"]) cpSync(path.join(root, folder), path.join(project, folder), { recursive: true });

const server = spawn(process.execPath, [path.join(root, "packages/cli/dist/index.js"), "serve", project], { stdio: ["ignore", "pipe", "inherit"] });
let browser;
try {
  const url = await new Promise((resolve, reject) => {
    let printed = "";
    server.stdout.on("data", (chunk) => {
      printed += chunk;
      const found = printed.match(/Local:\s+(\S+)/);
      if (found) resolve(found[1]);
    });
    server.once("exit", (code) => reject(new Error(`emviz serve exited with ${code}: ${printed}`)));
  });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  await page.getByRole("button", { name: "Open menu" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export" }).click()]);
  mkdirSync(path.dirname(output), { recursive: true });
  await download.saveAs(output);
  console.log(`Wrote ${path.relative(process.cwd(), output)}`);
} finally {
  await browser?.close();
  server.kill();
  rmSync(project, { recursive: true, force: true });
}
