import { expect, it } from "vitest";
import { prepareCliViewerMocks } from "./screenMockHttps.js";

it("does not start reading a successful Screen Mock response delivered after cancellation", async () => {
  const controller = new AbortController();
  const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48"><text x="8" y="28">Cart</text></svg>');
  let requested!: () => void;
  const requestStarted = new Promise<void>((resolve) => { requested = resolve; });
  let release!: () => void;
  const allowResponse = new Promise<void>((resolve) => { release = resolve; });
  const calls: string[] = [];
  const preparing = prepareCliViewerMocks({
    kind: "current", managed: true, screens: [{ screenId: "cart", reference: "https://cart-assets.invalid/cart.svg" }]
  }, {
    transport: {
      async selectPublicEndpoint() { return "simulated-cart-peer"; },
      async request() {
        requested();
        await allowResponse;
        calls.push("response");
        return { status: 200, body: (async function* () { calls.push("body read"); yield image; })() };
      }
    },
    async verifyImage() { calls.push("image verified"); return "image/svg+xml"; }
  }, controller.signal);
  await requestStarted;
  controller.abort();
  release();
  expect(await preparing).toBeUndefined();
  expect(calls).toEqual(["response"]);
});

it("does not supply ready bytes when the Screen Mock verifier withholds approval", async () => {
  const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48"><text x="8" y="28">Cart</text></svg>');
  const calls: string[] = [];
  const result = await prepareCliViewerMocks({
    kind: "current", managed: true, screens: [{ screenId: "cart", reference: "https://cart-assets.invalid/cart.svg" }]
  }, {
    transport: {
      async selectPublicEndpoint() { return "simulated-cart-peer"; },
      async request() { return { status: 200, body: (async function* () { yield image; })() }; }
    },
    async verifyImage(bytes) {
      calls.push(Buffer.from(bytes).toString());
      return undefined;
    }
  }, new AbortController().signal);
  expect(calls).toEqual([image.toString()]);
  expect(result).toEqual({ bindings: { cart: "Image 1" }, entries: { "Image 1": { status: "unavailable", reason: "invalid-image" } } });
});
