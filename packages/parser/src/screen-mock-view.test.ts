import { afterEach, describe, expect, it, vi } from "vitest";
import { optionalScreenMocks, type CurrentMockTable } from "./screen-mock-view.js";

const table: CurrentMockTable = {
  bindings: { "event-model/features/cart.slice.yaml#screen": "Image 1" },
  entries: { "Image 1": { status: "unavailable", reason: "missing" } }
};

// Source: README.md says that Import folder works in Chrome and Edge 108 and later.
// Chrome and Edge have AbortSignal.any only from version 116.
describe("Screen Mocks in Chrome 108", () => {
  const { any } = AbortSignal;
  const withoutAny = () => Object.assign(AbortSignal, { any: undefined });
  afterEach(() => {
    Object.assign(AbortSignal, { any });
    vi.useRealTimers();
  });

  it("hands over the images", async () => {
    withoutAny();
    expect(await optionalScreenMocks(() => table, new AbortController().signal)).toEqual(table);
  });

  it("stops waiting for the images after three seconds", async () => {
    withoutAny();
    vi.useFakeTimers();
    const answered = vi.fn();
    let preparing!: AbortSignal;
    void optionalScreenMocks((signal) => {
      preparing = signal;
      return new Promise<never>(() => {});
    }, new AbortController().signal).then(answered);
    await vi.advanceTimersByTimeAsync(2999);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(preparing.aborted).toBe(true);
  });
});
