import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { clickWhereShown, shownText } from "./pointer.mjs";

const story = "CustomerSubscriptionRenewalPaymentAuthorizationTroubleshooting";
const event = "CustomerSubscriptionRenewalPaymentAuthorizationConfirmation";
const command = "AuthorizeOverdueCustomerSubscriptionRenewalPaymentWithSavedCard";
const missingEvent = "OverdueCustomerSubscriptionRenewalPaymentAuthorizationDeclined";
const query = "CustomerSubscriptionRenewalPaymentAuthorizationDetailsForSupport";
const slice = "Authorize renewal payment";

async function assertReadable(panel, rows) {
  const overflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.equal(overflow, 0, `panel has ${overflow}px of horizontal overflow`);
  for (const [row, name] of rows) {
    await row.scrollIntoViewIfNeeded();
    assert.ok((await shownText(row)).includes(name), `the whole name ${name} is visible`);
  }
}

test("Long unbroken model names are readable in Validation and Stories without horizontal scrolling", async (t) => {
  const project = await mkdtemp(join(tmpdir(), "emviz-long-panel-names-"));
  let cli;
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      if (cli && cli.exitCode === null && cli.signalCode === null) {
        const exit = once(cli, "exit");
        cli.kill("SIGTERM");
        await exit;
      }
      await rm(project, { recursive: true, force: true });
    }
  });
  for (const [path, contents] of Object.entries({
    ".event-modeling/config.yaml": "language: en\npaths:\n  features_dir: event-model/features\n",
    "event-model/events.yaml": `events:\n  ${event}:\n    fields: 'id: uuid'\n`,
    "event-model/stories/renewal.yaml": `name: ${story}\nslices: [event-model/features/renewal.slice.yaml]\n`,
    "event-model/features/renewal.slice.yaml": `slice: ${slice}
commands:
  - name: ${command}
    produces: [${event}, ${missingEvent}]
queries:
  - name: ${query}
    from_events: [${event}]
`,
  })) {
    const file = join(project, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }

  cli = fork(new URL("../../cli/dist/index.js", import.meta.url), ["serve", project], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const [{ url }] = await Promise.race([
    once(cli, "message", { signal: AbortSignal.timeout(5000) }),
    once(cli, "exit").then(([code]) => assert.fail(`emviz serve exited before loading the model (${code})`)),
  ]);
  browser = await chromium.launch();
  const evidence = process.env.EMVIZ_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });

  for (const width of [320, 390, 1280, 1440]) {
    for (const surface of ["Validation", "Stories"]) {
      await t.test(`${width}px ${surface}`, async (sub) => {
        const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: "light" });
        sub.after(() => page.close());
        await page.goto(url);
        if (surface === "Validation") {
          await clickWhereShown(page, page.getByTitle("Open validation"));
          const close = page.getByRole("button", { name: "Close validation" });
          await close.waitFor();
          const panel = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Validation", exact: true }) });
          if (evidence) await page.screenshot({ path: join(evidence, `validation-${width}.png`) });
          await assertReadable(panel, [event, command, query].map((name) => [panel.locator(".finding > span").filter({ hasText: name }).first(), name]));
          await panel.evaluate((element) => { element.scrollTop = 0; });
          await clickWhereShown(page, close);
          await close.waitFor({ state: "hidden" });
        } else {
          await page.getByRole("button", { name: "Collapse all stories" }).click();
          await clickWhereShown(page, page.getByText("Stories", { exact: true }));
          const panel = page.locator(".story-navigation-menu");
          const row = panel.getByRole("button", { name: `${story} · 1 slices`, exact: true });
          await row.waitFor();
          if (evidence) await page.screenshot({ path: join(evidence, `stories-${width}.png`) });
          await assertReadable(panel, [[row, `${story} · 1 slices`]]);
          await clickWhereShown(page, row);
          await panel.waitFor({ state: "hidden" });
          await page.getByText(slice, { exact: true }).first().waitFor();
        }
      });
    }
  }
});
