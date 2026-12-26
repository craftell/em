import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mockForScreen, ScreenMock, type CurrentMockTable } from "./screenMock";

const table: CurrentMockTable = {
  bindings: { checkout: "checkout.png", repeated: "checkout.png" },
  entries: {
    "checkout.png": { status: "ready", mime: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=" }
  }
};

describe("approved screen mock presentation", () => {
  it("uses the same current image for repeated references and never supplies it to a diff", () => {
    expect(mockForScreen({ kind: "current", mocks: table }, "checkout")).toEqual({ path: "checkout.png", entry: table.entries["checkout.png"] });
    expect(mockForScreen({ kind: "current", mocks: table }, "repeated")).toEqual({ path: "checkout.png", entry: table.entries["checkout.png"] });
    expect(mockForScreen({ kind: "current", mocks: table }, "other")).toBeUndefined();
    expect(mockForScreen({ kind: "diff" }, "checkout")).toBeUndefined();
  });

  it("renders the approved fixed frame and a data image", () => {
    const mock = mockForScreen({ kind: "current", mocks: table }, "checkout")!;
    const canvas = renderToStaticMarkup(<ScreenMock mock={mock} />);
    const detail = renderToStaticMarkup(<ScreenMock mock={mock} detail />);
    expect(canvas).toContain('height:84px');
    expect(canvas).toContain('src="data:image/png;base64,');
    expect(detail).toContain('height:112px');
    expect(detail).toContain('checkout.png');
  });

});
