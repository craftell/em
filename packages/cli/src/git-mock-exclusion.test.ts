import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadEventModelProject } from "@emviz/parser";
import { expect, it } from "vitest";
import { materializeGitRef } from "./gitSources.js";

it.each(["event-model", "models/checkout"])("keeps the historical model but excludes Screen Mock images under %s", (eventModelDir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-git-mocks-"));
  const mocks = `${eventModelDir}/mocks`;
  const features = `${mocks}/${eventModelDir === "event-model" ? "features" : ".features"}`;
  const discoveredSlice = `${features}/cart.slice.svg`;
  const featureSlice = `${mocks}/review.jpeg`;
  const legacySlice = `${mocks}/stories/.archive/payment.png`;
  const image = `${features}/cart.svg`;
  const absoluteImage = "event-model/design/cart.png";
  const hiddenImage = `${features}/.archive/cart.slice.svg`;
  let copied: string | undefined;
  try {
    const put = (name: string, content: string) => {
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    };
    put(".event-modeling/config.yaml", JSON.stringify({ paths: {
      event_model_dir: eventModelDir, features_dir: features, stories_dir: `${mocks}/stories`,
      slice_extension: ".slice.svg",
      events_file: `${mocks}/events.yaml`, actors_file: `${mocks}/actors.yaml`
    } }));
    put(`${mocks}/events.yaml`, 'events:\n  CartUpdated:\n    fields: "items: string[]"\n');
    put(`${mocks}/actors.yaml`, 'actors:\n  customer:\n    name: Customer\n    color: "#123456"\n');
    put(`${features}/cart.feature.yaml`, `kind: feature\nid: cart\nschema_version: 1\nname: Cart\nstories:\n  - id: cart\n    name: View cart\n    slices: [${featureSlice}]\n`);
    put(`${mocks}/stories/payment.yaml`, `name: Checkout\nslices: [${legacySlice}]\n`);
    put(discoveredSlice, `slice: Cart\nscreen:\n  name: Cart\n  actors: [customer]\n  mock: ${image.slice(mocks.length + 1)}\n  executes: [UpdateCart]\ncommands:\n  - name: UpdateCart\n    produces: [CartUpdated]\n`);
    put(featureSlice, "slice: Review cart\nscreen:\n  name: Review cart\n");
    put(legacySlice, "slice: Payment\nscreen:\n  name: Payment\n");
    const cartImage = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48"><text x="8" y="28">Cart</text></svg>';
    put(image, cartImage);
    put(hiddenImage, cartImage);
    put(absoluteImage, "PNG checkout preview");
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
    git("init");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Checkout model");
    copied = materializeGitRef("HEAD", root);
    const historical = loadEventModelProject(copied);
    expect(historical.events.map(({ name }) => name)).toEqual(["CartUpdated"]);
    expect(historical.actors).toEqual([{ id: "customer", name: "Customer", color: "#123456" }]);
    expect(historical.stories.map(({ name }) => name).sort()).toEqual(["Checkout", "View cart"]);
    expect(historical.slices.map(({ path: source }) => source).sort()).toEqual([discoveredSlice, featureSlice, legacySlice]);
    expect(historical.nodes.filter(({ type }) => type === "screen").map(({ label }) => label).sort()).toEqual(["Cart", "Payment", "Review cart"]);
    expect(fs.existsSync(path.join(copied, image)), image).toBe(false);
    expect(fs.existsSync(path.join(copied, hiddenImage)), hiddenImage).toBe(false);
    expect(fs.existsSync(path.join(copied, absoluteImage)), absoluteImage).toBe(false);
  } finally {
    if (copied) fs.rmSync(copied, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
