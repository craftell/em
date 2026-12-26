import { describe, expect, it } from "vitest";
import { jsonForScript, standaloneMocks } from "./standalone";
import type { CurrentMockTable } from "./screenMock";

const table: CurrentMockTable = {
  bindings: { checkout: "checkout.svg", repeated: "checkout.svg" },
  entries: {
    "checkout.svg": { status: "ready", mime: "image/svg+xml", base64: "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" }
  }
};

describe("approved Current mock export", () => {
  it("keeps a shared image once when a Current export is restored", () => {
    const htmlData = jsonForScript({ mocks: standaloneMocks({ kind: "current", mocks: table }) });
    const restored = JSON.parse(htmlData);
    expect(restored.mocks).toEqual(table);
    expect(Object.keys(restored.mocks.entries)).toEqual(["checkout.svg"]);
    expect(restored.mocks.bindings.checkout).toBe(restored.mocks.bindings.repeated);
  });

  it("does not include a mock table in a Diff export", () => {
    const htmlData = jsonForScript({ mocks: standaloneMocks({ kind: "diff" }) });
    expect(JSON.parse(htmlData)).toEqual({});
  });
});
