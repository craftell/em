import { parseScreenMock } from "./screen-mock.js";
import type { EventModelProject } from "./types.js";

type MockMime = "image/png" | "image/jpeg" | "image/svg+xml";
export type MockFailure = "missing" | "unreadable" | "invalid-image" | "file-limit" | "total-limit";
export type MockEntry = { status: "ready"; mime: MockMime; base64: string } |
  { status: "unavailable"; reason: MockFailure };
export type CurrentMockTable = { bindings: Record<string, string>; entries: Record<string, MockEntry> };

type VerifiedImage = { mime: MockMime; bytes: Uint8Array };
type SourceFailure = "missing" | "unreadable" | "invalid-image" | "file-limit";
// The source owns physical access and image validation. A model reference grants neither.
export type VerifiedScreenMockSource = (path: string, limit: number, signal: AbortSignal) =>
  Promise<VerifiedImage | SourceFailure>;

const fileLimit = 2 * 1024 * 1024;
const totalLimit = 8 * 1024 * 1024;

function mockDirectory(directory: string): string | undefined {
  if (directory === ".") return "mocks";
  const candidate = `${directory}/mocks/image.png`;
  return parseScreenMock({ mock: candidate }).mock.mock === candidate ? `${directory}/mocks` : undefined;
}

function base64Image(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let start = 0; start < bytes.byteLength; start += 32_768) {
    chunks.push(String.fromCharCode(...bytes.subarray(start, start + 32_768)));
  }
  return btoa(chunks.join(""));
}

export async function prepareScreenMockTable(
  project: EventModelProject, source: VerifiedScreenMockSource | undefined, signal: AbortSignal
): Promise<CurrentMockTable | undefined> {
  if (!source || signal.aborted) return;
  const directory = mockDirectory(project.config.paths.eventModelDir);
  if (!directory) return;
  const references = new Map(project.slices.flatMap(({ path, screen }) =>
    screen.type === "user" && screen.mock && parseScreenMock(screen).mock.mock ? [[path, screen.mock] as const] : []));
  const bindings = new Map<string, string>();
  for (const { id, type, screenType, sourcePath } of project.nodes) {
    const reference = type === "screen" && screenType === "user" && sourcePath ? references.get(sourcePath) : undefined;
    if (reference) bindings.set(id, reference);
  }
  if (!bindings.size) return;

  const entries = new Map<string, MockEntry>();
  let remaining = totalLimit;
  for (const reference of [...new Set(bindings.values())].sort()) {
    if (signal.aborted) return;
    let image: VerifiedImage | MockFailure = "total-limit";
    if (remaining) {
      try {
        image = await source(`${directory}/${reference}`, fileLimit, signal);
      } catch {
        image = "unreadable";
      }
    }
    if (signal.aborted) return;
    if (typeof image === "string") {
      entries.set(reference, { status: "unavailable", reason: image });
      continue;
    }
    const size = image.bytes.byteLength;
    const reason = size > fileLimit ? "file-limit" : size > remaining ? "total-limit" : size === 0 ? "invalid-image" : undefined;
    if (reason) {
      entries.set(reference, { status: "unavailable", reason });
      continue;
    }
    entries.set(reference, { status: "ready", mime: image.mime, base64: base64Image(image.bytes) });
    remaining -= size;
  }
  return { bindings: Object.fromEntries(bindings), entries: Object.fromEntries(entries) };
}
