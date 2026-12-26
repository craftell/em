import { Buffer } from "node:buffer";

type ImageMime = "image/png" | "image/jpeg" | "image/svg+xml";
type MockEntry = { status: "ready"; mime: ImageMime; base64: string } |
  { status: "unavailable"; reason: "unreadable" | "invalid-image" | "file-limit" | "total-limit" };

type ScreenReference = { screenId: string; reference: string };
type View = { kind: "current"; managed: boolean; screens: readonly ScreenReference[] } | { kind: "diff" };

type HttpsConnection = {
  url: string;
  // The public endpoint must be used for the connection, not resolved again by the transport.
  publicEndpoint: string;
  tlsServerName: string;
  rejectUnauthorized: true;
  method: "GET";
  redirect: "error";
  credentials: "omit";
  referrerPolicy: "no-referrer";
};

type Dependencies = {
  // There is no default adapter: a real one must establish public reachability and pin the peer.
  transport: {
    selectPublicEndpoint(hostname: string, signal: AbortSignal): Promise<string | undefined>;
    request(connection: HttpsConnection, signal: AbortSignal): Promise<{ status: number; body: AsyncIterable<Uint8Array> }>;
  };
  verifyImage(bytes: Uint8Array, signal: AbortSignal): Promise<ImageMime | undefined>;
};

const fileLimit = 2 * 1024 * 1024;
const totalLimit = 8 * 1024 * 1024;
const unavailable = (reason: Extract<MockEntry, { status: "unavailable" }>["reason"]): MockEntry => ({ status: "unavailable", reason });

function httpsSource(reference: string): URL | undefined {
  if (reference !== reference.trim() || /[\\\u0000-\u001f\u007f]/u.test(reference) || !/^https:\/\//i.test(reference)) return;
  try {
    const url = new URL(reference);
    if (url.hostname && url.protocol === "https:" && !url.username && !url.password && !url.hash) return url;
  } catch {
    return;
  }
}

async function prepareImage(url: URL, dependencies: Dependencies, signal: AbortSignal, remaining: number): Promise<MockEntry> {
  if (!remaining) return unavailable("total-limit");
  try {
    signal.throwIfAborted();
    const publicEndpoint = await dependencies.transport.selectPublicEndpoint(url.hostname, signal);
    if (!publicEndpoint) return unavailable("unreadable");
    signal.throwIfAborted();
    const response = await dependencies.transport.request({
      url: url.href, publicEndpoint, tlsServerName: url.hostname, rejectUnauthorized: true,
      method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"
    }, signal);
    signal.throwIfAborted();
    if (response.status !== 200) return unavailable("unreadable");
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      signal.throwIfAborted();
      length += chunk.byteLength;
      if (length > fileLimit) return unavailable("file-limit");
      if (length > remaining) return unavailable("total-limit");
      if (chunk.byteLength) chunks.push(Buffer.from(chunk));
    }
    signal.throwIfAborted();
    const bytes = Buffer.concat(chunks, length);
    if (!bytes.length) return unavailable("invalid-image");
    const mime = await dependencies.verifyImage(bytes, signal);
    signal.throwIfAborted();
    return mime ? { status: "ready", mime, base64: bytes.toString("base64") } : unavailable("invalid-image");
  } catch {
    // Transport and validator errors can carry source URLs or credentials.
    return unavailable("unreadable");
  }
}

export async function prepareCliViewerMocks(view: View, dependencies: Dependencies, signal: AbortSignal) {
  if (view.kind !== "current" || !view.managed || signal.aborted) return;
  const bySource = new Map<string, { url: URL; screenIds: string[] }>();
  for (const { screenId, reference } of view.screens) {
    const url = httpsSource(reference);
    if (!url) continue;
    const previous = bySource.get(url.href);
    if (previous) previous.screenIds.push(screenId);
    else bySource.set(url.href, { url, screenIds: [screenId] });
  }
  if (!bySource.size) return;

  let remaining = totalLimit;
  const bindings = new Map<string, string>();
  const entries = new Map<string, MockEntry>();
  for (const source of [...bySource.keys()].sort()) {
    const { url, screenIds } = bySource.get(source)!;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const entry = await prepareImage(url, dependencies, deadline, remaining);
    if (signal.aborted) return;
    if (entry.status === "ready") remaining -= Buffer.byteLength(entry.base64, "base64");
    const id = `Image ${entries.size + 1}`;
    entries.set(id, entry);
    for (const screenId of screenIds) bindings.set(screenId, id);
  }
  return { bindings: Object.fromEntries(bindings), entries: Object.fromEntries(entries) };
}
