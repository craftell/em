type MockMime = "image/png" | "image/jpeg" | "image/svg+xml";
export type MockFailure = "missing" | "unreadable" | "invalid-image" | "file-limit" | "total-limit" | "reader-unavailable" | "decoder-unavailable" | "folder-unavailable" |
  "browser-unsupported" | "folder-required";
export type MockEntry = { status: "ready"; mime: MockMime; base64: string } |
  { status: "unavailable"; reason: MockFailure };
export type CurrentMockTable = { bindings: Record<string, string>; entries: Record<string, MockEntry> };

export async function optionalScreenMocks(
  prepare: (signal: AbortSignal) => CurrentMockTable | undefined | Promise<CurrentMockTable | undefined>,
  parentSignal: AbortSignal
): Promise<CurrentMockTable | undefined> {
  if (parentSignal.aborted) return;
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(3000)]);
  let cancel: (() => void) | undefined;
  const cancelled = new Promise<undefined>((resolve) => {
    cancel = () => resolve(undefined);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    const table = await Promise.race([prepare(signal), cancelled]);
    return signal.aborted ? undefined : table;
  } catch {
    // A source failure is not a model failure and may include host paths.
    return undefined;
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}
