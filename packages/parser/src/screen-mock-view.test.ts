import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles } from "./browser.js";
import { prepareScreenMockTable, type VerifiedScreenMockSource } from "./screen-mock-view.js";

const cart = "models/checkout/features/cart.slice.yaml";
const review = "models/checkout/features/review.slice.yaml";
const signIn = "models/checkout/features/sign-in.slice.yaml";
const mock = "cart/summary.svg";
const bytes = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#eef4ff"/><text x="24" y="48">Review your cart</text></svg>'
);

function checkout(directory = "models/checkout") {
  return loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: `paths:
  event_model_dir: '${directory}'
  events_file: models/checkout/events.yaml
  stories_dir: models/checkout/stories
  features_dir: models/checkout/features
` },
    { path: "models/checkout/events.yaml", content: 'events:\n  CartUpdated:\n    fields: "items: string[]"\n' },
    { path: "models/checkout/stories/checkout.yaml", content: `name: Checkout\nslices: [${cart}, ${review}, ${signIn}]\n` },
    { path: cart, content: `slice: Update cart\nscreen: {type: user, name: Cart, mock: ${mock}}\n` },
    { path: review, content: `slice: Review order\nscreen: {type: user, name: Review, mock: ${mock}}\n` },
    { path: signIn, content: "slice: Sign in\nscreen: {type: user, name: Sign in}\n" },
  ]);
}

// The Screen Mock retrieval contract defines a relative namespace shared by both inputs.
describe("prepare Screen Mocks from a verified source", () => {
  it.each(["models/checkout", "./models/checkout", "models//./checkout/"])("resolves %s and stores shared images once without adding undeclared bindings", async (directory) => {
    const project = checkout(directory);
    const paths: string[] = [];
    const source: VerifiedScreenMockSource = async (path) => {
      paths.push(path);
      return { mime: "image/svg+xml", bytes };
    };
    const table = await prepareScreenMockTable(project, source, new AbortController().signal);
    const screens = new Map(project.nodes.filter((node) => node.type === "screen").map((node) => [node.id, node.label]));
    expect(paths).toEqual([`models/checkout/mocks/${mock}`]);
    expect(Object.entries(table?.bindings ?? {}).map(([id, path]) => [screens.get(id), path]).sort())
      .toEqual([["Cart", mock], ["Review", mock]]);
    expect(table?.entries).toEqual({ [mock]: { status: "ready", mime: "image/svg+xml", base64: Buffer.from(bytes).toString("base64") } });
  });

  it("does not supply images for absolute or parent directories", async () => {
    for (const directory of ["/models/checkout", "C:/models/checkout", "models/ignored/../checkout"]) {
      const paths: string[] = [];
      const table = await prepareScreenMockTable(checkout(directory), async (path) => {
        paths.push(path);
        return { mime: "image/svg+xml", bytes };
      }, new AbortController().signal);
      expect(table).toBeUndefined();
      expect(paths).toEqual([]);
    }
  });

  it("does not carry source failures or attach a result after the request is cancelled", async () => {
    const project = checkout();
    const unavailable = await prepareScreenMockTable(project, async () => {
      throw new Error("The source rejected this image");
    }, new AbortController().signal);
    expect(unavailable?.entries).toEqual({ [mock]: { status: "unavailable", reason: "unreadable" } });

    const controller = new AbortController();
    const cancelled = await prepareScreenMockTable(project, async () => {
      controller.abort();
      return { mime: "image/svg+xml", bytes };
    }, controller.signal);
    expect(cancelled).toBeUndefined();
  });
});
