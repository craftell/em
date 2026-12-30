import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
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

async function openViewer(t) {
  const scratch = await mkdtemp(join(tmpdir(), "emviz-import-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const server = await preview({ root: app, preview: { host: "127.0.0.1", port: 0, open: false } });
  t.after(() => new Promise((done, fail) => server.httpServer.close((error) => error ? fail(error) : done())));
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  if (evidence) await mkdir(evidence, { recursive: true });
  t.diagnostic(`Chromium ${browser.version()}`);
  const newPage = () => browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  return { scratch, url, newPage };
}

async function choose(page, control, paths) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 5000 }),
    page.getByText(control, { exact: true }).click({ timeout: 5000 })
  ]);
  await chooser.setFiles(paths);
  return chooser;
}

test("Import folder resolves model paths from the selected project root", async (t) => {
  const { scratch, url, newPage } = await openViewer(t);

  for (const configured of [false, true]) {
    const layout = configured ? "configured" : "standard";
    for (const [id, folder] of [["named", "Subscription モデル"], ["matching", "event-model"]]) {
      await t.test(`${layout} paths, selected folder ${folder}`, async (sub) => {
        const project = join(scratch, layout, folder);
        await copyProject(project, configured);
        const page = await newPage();
        sub.after(() => page.close());
        const search = page.getByRole("textbox", { name: "Search event model" });
        const error = page.locator(".import-error");
        await page.goto(url);
        const chooser = await choose(page, "Import folder", project);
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

// Intent: Import files opens a model from the files a person chooses. It used to end in an error for every choice.
// HTML saved from it holds no Mock URL, because a signed one would work for everyone who gets the file.
test("Import files opens a model from individually chosen files", async (t) => {
  const { scratch, url, newPage } = await openViewer(t);
  const model = join(scratch, "event-model");
  await cp(join(repo, "event-model"), model, { recursive: true });
  const slice = "features/customer-onboarding/register-customer/register-customer.slice.yaml";
  await writeFile(join(model, slice), (await readFile(join(model, slice), "utf8")).replace("  name: Sign Up\n", "  name: Sign Up\n  mock: sign-up.png\n"));
  const signedUrl = "https://design.example/home.png?signature=made-up";
  const home = join(model, "features/customer-onboarding/view-customer-home/view-customer-home.slice.yaml");
  await writeFile(home, (await readFile(home, "utf8")).replace("  name: Customer Home\n", `  name: Customer Home\n  mock: ${signedUrl}\n`));
  const files = (await readdir(model, { recursive: true })).filter((file) => file.endsWith(".yaml")).map((file) => join(model, file));
  const page = await newPage();
  const search = page.getByRole("textbox", { name: "Search event model" });
  const error = page.locator(".import-error");
  await page.goto(url);

  await choose(page, "Import files", files.filter((file) => !file.endsWith("events.yaml")));
  await error.getByText("do not include an Event Registry").waitFor({ timeout: 5000 });
  if (evidence) await page.screenshot({ path: join(evidence, "files-without-registry.png") });

  await choose(page, "Import files", files);
  await search.waitFor({ timeout: 5000 });
  for (const count of ["3 stories", "7 slices", "11 events"]) await page.getByText(count, { exact: true }).waitFor({ timeout: 5000 });

  await search.fill("Sign Up");
  await page.getByRole("button", { name: "Sign Up screen", exact: true }).click({ timeout: 5000 });
  const details = page.getByRole("complementary", { name: "Node details" });
  await details.getByText(`event-model/${slice}`, { exact: true }).waitFor({ timeout: 5000 });
  await details.getByText("Images are shown only for a model opened with Import folder").waitFor({ timeout: 5000 });
  if (evidence) await page.screenshot({ path: join(evidence, "files-opened.png") });

  await search.fill("Customer Home");
  await page.getByRole("button", { name: "Customer Home screen", exact: true }).click({ timeout: 5000 });
  await details.getByText(signedUrl).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Open menu", exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /Export/ }).click()]);
  const saved = await readFile(await download.path(), "utf8");
  assert.ok(saved.includes("Customer Home"));
  assert.equal(saved.split(signedUrl).length - 1, 0, "copies of the Mock URL in the saved HTML");
});

// Intent: the user's ask of 2026-12-28 that Import files keeps Slice files with a custom slice_extension, such as .slice.
test("Import files offers and opens Slice files with a custom extension", async (t) => {
  const { scratch, url, newPage } = await openViewer(t);
  const flat = join(scratch, "download");
  await mkdir(flat);
  for (const file of (await readdir(join(repo, "event-model"), { recursive: true })).filter((name) => name.endsWith(".yaml"))) {
    const content = await readFile(join(repo, "event-model", file), "utf8");
    await writeFile(join(flat, basename(file).replace(".slice.yaml", ".slice")), content.replaceAll(".slice.yaml", ".slice"));
  }
  await writeFile(join(flat, "README.md"), "# Subscriptions\n");
  const files = await readdir(flat);
  const page = await newPage();
  await page.goto(url);

  const chooser = await choose(page, "Import files", files.map((file) => join(flat, file)));
  // Playwright chooses any file, but a person's dialog first lists only what the control accepts.
  const accepted = (await chooser.element().getAttribute("accept"))?.split(",");
  assert.deepEqual(files.filter((file) => file.endsWith(".slice") && accepted && !accepted.some((ending) => file.endsWith(ending))), []);
  await page.getByRole("textbox", { name: "Search event model" }).waitFor({ timeout: 5000 });
  for (const count of ["3 stories", "7 slices", "11 events"]) await page.getByText(count, { exact: true }).waitFor({ timeout: 5000 });
  if (evidence) await page.screenshot({ path: join(evidence, "files-custom-extension.png") });
});
