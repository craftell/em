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
