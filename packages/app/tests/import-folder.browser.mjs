import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

const app = resolve(import.meta.dirname, "..");
const repo = resolve(app, "../..");
const evidence = process.env.EMVIZ_EVIDENCE_DIR;

async function copyProject(project, configured) {
  await mkdir(join(project, ".event-modeling"), { recursive: true });
  await cp(join(repo, "event-model"), join(project, "event-model"), { recursive: true });
  const config = join(project, ".event-modeling/config.yaml");
  if (!configured) {
    await cp(join(repo, ".event-modeling/config.yaml"), config);
    return;
  }
  await mkdir(join(project, "catalog"));
  await rename(join(project, "event-model/events.yaml"), join(project, "catalog/registry.yaml"));
  await rename(join(project, "event-model/stories"), join(project, "catalog/stories"));
  await writeFile(config, `language: en
paths:
  events_file: catalog/registry.yaml
  stories_dir: catalog/stories
`);
}

test("Import folder resolves model paths from the selected project root", async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), "emviz-import-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const server = await preview({ root: app, preview: { host: "127.0.0.1", port: 0, open: false } });
  t.after(() => new Promise((done, fail) => server.httpServer.close((error) => error ? fail(error) : done())));
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  if (evidence) await mkdir(evidence, { recursive: true });
  t.diagnostic(`Chromium ${browser.version()}`);

  for (const configured of [false, true]) {
    const layout = configured ? "configured" : "standard";
    for (const [id, folder] of [["named", "Subscription モデル"], ["matching", "event-model"]]) {
      await t.test(`${layout} paths, selected folder ${folder}`, async (sub) => {
        const project = join(scratch, layout, folder);
        await copyProject(project, configured);
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
        sub.after(() => page.close());
        const search = page.getByRole("textbox", { name: "Search event model" });
        const error = page.locator(".import-error");
        await page.goto(url);
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser", { timeout: 5000 }),
          page.getByText("Import folder", { exact: true }).click({ timeout: 5000 })
        ]);
        await chooser.setFiles(project);
        await search.or(error).waitFor({ timeout: 5000 });
        if (await error.isVisible()) {
          if (evidence) {
            await page.screenshot({ path: join(evidence, `${layout}-${id}.png`) });
            const paths = await chooser.element().evaluate((input) => [...input.files].map((file) => file.webkitRelativePath).sort());
            await writeFile(join(evidence, `${layout}-${id}-paths.json`), JSON.stringify(paths, null, 2));
          }
          assert.fail(await error.innerText());
        }

        const sources = [
          ["event", "CustomerRegistered", configured ? "catalog/registry.yaml" : "event-model/events.yaml"],
          ["story", "Customer Onboarding", `${configured ? "catalog" : "event-model"}/stories/customer-onboarding.yaml`],
          ["slice", "Register Customer", "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml"]
        ];
        const details = page.getByRole("complementary", { name: "Node details" });
        for (const [type, name, path] of sources) {
          await search.fill(name);
          await page.getByRole("button", { name: `${name} ${type}`, exact: true }).click({ timeout: 5000 });
          const source = details.locator(".meta-row").filter({ has: page.getByText("Source", { exact: true }) }).locator("code");
          assert.equal(await source.innerText(), path);
          sub.diagnostic(`${name}: ${path}`);
        }
        if (evidence) await page.screenshot({ path: join(evidence, `${layout}-${id}.png`) });
      });
    }
  }
});
