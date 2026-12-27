type MockMime = "image/png" | "image/jpeg" | "image/svg+xml";
export type MockFailure = "missing" | "unreadable" | "invalid-image" | "file-limit" | "total-limit" | "reader-unavailable" | "decoder-unavailable" | "folder-unavailable" |
  "browser-unsupported" | "folder-not-given" | "https-not-enabled" | "url-pending" | "url-blocked" | "url-redirected" | "url-failed" |
  "folder-required" | "check-timeout";
export type MockEntry = { status: "ready"; mime: MockMime; base64: string } |
  { status: "unavailable"; reason: MockFailure };
export type CurrentMockTable = { bindings: Record<string, string>; entries: Record<string, MockEntry> };
/**
 * What serve sends. The viewer must check an "unverified" image before it shows or saves it: bytes downloaded from a URL,
 * or read on macOS and Windows. A local file names its type; a download does not, so its content does.
 */
export type ServedMockEntry = MockEntry | { status: "unverified"; mime?: MockMime; base64: string };
export type ServedMockTable = { bindings: Record<string, string>; entries: Record<string, ServedMockEntry> };

/** A Screen Mock URL. Whether its host is public is decided at connection time. */
export function isMockUrl(value: unknown): value is string {
  if (typeof value !== "string" || !/^https:\/\/[^\s\\#\u0000-\u001f\u007f]+$/iu.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

export async function optionalScreenMocks<Table extends ServedMockTable = CurrentMockTable>(
  prepare: (signal: AbortSignal) => Table | undefined | Promise<Table | undefined>,
  parentSignal: AbortSignal
): Promise<Table | undefined> {
  if (parentSignal.aborted) return;
  // Not AbortSignal.any: Chrome and Edge below 116 lack it, and the viewer prepares imported folders here.
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const cancelled = new Promise<undefined>((resolve) => {
    signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  const expiry = setTimeout(cancel, 3000);
  parentSignal.addEventListener("abort", cancel, { once: true });
  try {
    const table = await Promise.race([prepare(signal), cancelled]);
    return signal.aborted ? undefined : table;
  } catch {
    // A source failure is not a model failure and may include host paths.
    return undefined;
  } finally {
    clearTimeout(expiry);
    parentSignal.removeEventListener("abort", cancel);
  }
}
