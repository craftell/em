// Screen Mocks for a folder the person picked in the browser. The image rules repeat the CLI's
// (packages/cli/screen-mock); only the reader and the decoder differ.
import { isMockUrl, type CurrentMockTable, type MockEntry, type MockFailure, type ServedMockTable } from "@emviz/parser/screen-mock-view";
import type { EventModelProject } from "./types";

export const maxMockBytes = 2 * 1024 * 1024;
export const maxTableBytes = 8 * 1024 * 1024;
const maxPixels = 16_777_216;

type MockMime = Extract<MockEntry, { status: "ready" }>["mime"];
export type FolderSelection =
  | { files: ReadonlyMap<string, Blob> }
  | { unavailable: "browser-unsupported" | "folder-required" };
export type ImageCheck = (name: string, bytes: Uint8Array, signal?: AbortSignal) => Promise<MockMime | MockFailure>;

export function folderSelection(files: Iterable<File>, userAgent: string): FolderSelection {
  // A file list proves nothing about where a file is stored. Chromium 108 and later leave symbolic links
  // out of a folder selection; that is the only membership guarantee accepted here.
  if (!(Number(/Chrome\/(\d+)/.exec(userAgent)?.[1]) >= 108)) return { unavailable: "browser-unsupported" };
  // No fallback to the file name: files chosen one by one have no folder path, so none of them counts as inside.
  return { files: new Map(Array.from(files, (file) => [file.webkitRelativePath.replace(/^[^/]*\//, ""), file] as const)
    .filter(([path]) => path !== "")) };
}

// The parser has already refused parent segments in the declared name.
function mockPath(eventModelDir: string, reference: string): string | undefined {
  const base = eventModelDir.split("/").filter((part) => part !== "" && part !== ".");
  if (eventModelDir.startsWith("/") || base.includes("..")) return undefined;
  return [...base, "mocks", reference].join("/");
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

export async function prepareFolderMocks(
  project: EventModelProject,
  selection: FolderSelection,
  check: ImageCheck,
  signal: AbortSignal
): Promise<CurrentMockTable | undefined> {
  const references = new Map(project.slices.flatMap(({ path, screen }) =>
    screen?.type === "user" && screen.mock ? [[path, screen.mock] as const] : []));
  const groups = new Map<string, string[]>();
  const refused: string[] = [], urls: string[] = [];
  for (const node of project.nodes) {
    const reference = node.type === "screen" && node.screenType === "user" && node.sourcePath
      ? references.get(node.sourcePath) : undefined;
    if (!reference) continue;
    // A browser cannot tell whether a host is public, so only the CLI downloads.
    if (isMockUrl(reference)) {
      urls.push(node.id);
      continue;
    }
    const path = "files" in selection ? mockPath(project.config.paths.eventModelDir, reference) : undefined;
    if (path === undefined) refused.push(node.id);
    else groups.set(path, [...groups.get(path) ?? [], node.id]);
  }
  if (!groups.size && !refused.length && !urls.length) return undefined;

  const bindings = new Map<string, string>(), entries = new Map<string, MockEntry>();
  const include = (screens: string[], entry: MockEntry) => {
    const id = `Image ${entries.size + 1}`;
    entries.set(id, entry);
    for (const screen of screens) bindings.set(screen, id);
  };
  let remaining = maxTableBytes;
  const prepare = async (path: string, file: Blob | undefined): Promise<MockEntry> => {
    const unavailable = (reason: MockFailure): MockEntry => ({ status: "unavailable", reason });
    if (!remaining) return unavailable("total-limit");
    if (!file) return unavailable("missing");
    if (file.size > maxMockBytes) return unavailable("file-limit");
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return unavailable("unreadable");
    }
    const result = await check(path, bytes, signal);
    if (!result.startsWith("image/")) return unavailable(result as MockFailure);
    if (bytes.length > remaining) return unavailable("total-limit");
    remaining -= bytes.length;
    return { status: "ready", mime: result as MockMime, base64: base64(bytes) };
  };
  for (const path of [...groups.keys()].sort()) {
    if (signal.aborted) return undefined;
    include(groups.get(path)!, await prepare(path, "files" in selection ? selection.files.get(path) : undefined));
  }
  if (urls.length) include(urls, { status: "unavailable", reason: "https-not-enabled" });
  if (refused.length) {
    include(refused, { status: "unavailable", reason: "unavailable" in selection ? selection.unavailable : "folder-unavailable" });
  }
  return { bindings: Object.fromEntries(bindings), entries: Object.fromEntries(entries) };
}

const svgNamespace = "http://www.w3.org/2000/svg";
const local = "#[A-Za-z_][A-Za-z0-9_.-]*";
const paint = new RegExp(`^(?:[A-Za-z]+|#[0-9a-fA-F]{3,8}|rgba?\\([\\d.,% ]+\\)|url\\(${local}\\))$`);
const clipPath = new RegExp(`^(?:none|url\\(${local}\\))$`);
const localId = new RegExp(`^${local}$`);
// Not \s, which also matches non-ASCII spaces that the CLI's policy refuses.
const geometryValue = /^[-a-zA-Z0-9.,+%() \t\n\r\f\v]*$/;
const words = (text: string) => new Set(text.trim().split(/\s+/));
const shapes = words(`svg g defs title desc rect circle ellipse line polyline polygon path text tspan
  linearGradient radialGradient stop clipPath`);
const geometry = words(`width height viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry fx fy fr
  transform gradientTransform clipPathUnits gradientUnits spreadMethod offset d points
  stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray
  stroke-dashoffset fill-rule clip-rule opacity fill-opacity stroke-opacity stop-opacity
  font-size font-weight text-anchor dominant-baseline`);
const declaration = /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[Uu][Tt][Ff]-8\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?[ \t\r\n]*\?>/;

function allowedAttribute(name: string, value: string): boolean {
  if (["fill", "stroke", "stop-color"].includes(name) && paint.test(value)) return true;
  if (name === "clip-path") return clipPath.test(value);
  if (name === "id") return localId.test(`#${value}`);
  return geometry.has(name) && geometryValue.test(value);
}

// The same static subset as packages/cli/screen-mock/screen-mock-svg.py.
export function isStaticSvg(bytes: Uint8Array): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  if (/^<\?xml[ \t\r\n?]/.test(text) && !declaration.test(text)) return false;
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  if (document.doctype) return false;
  const pending: [Node, number][] = [[document, 0]];
  let count = 0;
  while (pending.length) {
    const [parent, depth] = pending.pop()!;
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) return false;
      if (!(node instanceof Element)) continue;
      count += 1;
      // A parse error arrives as an XHTML element, which the namespace test refuses.
      if (depth >= 48 || count > 8192 || node.namespaceURI !== svgNamespace || !shapes.has(node.localName) ||
          (depth === 0 && node.localName !== "svg")) return false;
      for (const attribute of node.attributes) {
        if (attribute.namespaceURI === "http://www.w3.org/2000/xmlns/") continue;
        // A prefixed name is in none of the allowed lists.
        if (!allowedAttribute(attribute.name, attribute.value)) return false;
      }
      pending.push([node, depth + 1]);
    }
  }
  return true;
}

const codecs = {
  png: { mime: "image/png", start: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], end: [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82] },
  jpeg: { mime: "image/jpeg", start: [0xff, 0xd8, 0xff], end: [0xff, 0xd9] }
} as const;

export const checkBrowserImage: ImageCheck = async (name, bytes, signal) => {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "svg") return isStaticSvg(bytes) ? "image/svg+xml" : "invalid-image";
  const codec = extension === "png" ? codecs.png : extension === "jpg" || extension === "jpeg" ? codecs.jpeg : undefined;
  if (!codec || bytes.length < codec.end.length || !codec.start.every((byte, at) => bytes[at] === byte) ||
      !codec.end.every((byte, at) => bytes[bytes.length - codec.end.length + at] === byte)) return "invalid-image";
  if (signal?.aborted) return "check-timeout";
  const image = new Image();
  // Emptying the source is how a page drops a load or decode that nobody waits for.
  const cancel = () => { image.src = ""; };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = `data:${codec.mime};base64,${base64(bytes)}`;
    });
    // The size is known from the header, before the pixels are decoded.
    if (image.naturalWidth * image.naturalHeight > maxPixels) return "invalid-image";
    await image.decode();
  } catch {
    return "invalid-image";
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  return codec.mime;
};

const extensions: Record<MockMime, string> = { "image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg" };

/**
 * Checks served bytes with the rules folder images get. The memo keeps a poll from decoding them again.
 *
 * A local file names its type. These are checked together, and one the check has not answered for when the signal
 * ends is cancelled and left out, so a stalled decode holds back neither the model nor the other images.
 * A download names no type. These are decoded one at a time and waited for, which keeps one decoded image of the
 * set in the making at any moment.
 */
export async function checkServedMocks(
  table: ServedMockTable,
  check: ImageCheck,
  memo: Map<string, MockEntry>,
  signal?: AbortSignal
): Promise<CurrentMockTable> {
  const stopped = new Promise<MockFailure>((resolve) => {
    if (signal?.aborted) resolve("check-timeout");
    else signal?.addEventListener("abort", () => resolve("check-timeout"), { once: true });
  });
  const current = new Set<string>();
  const checkOne = async (entry: { mime?: MockMime; base64: string }): Promise<MockEntry> => {
    const key = `${entry.mime ?? ""}:${entry.base64}`;
    current.add(key);
    const known = memo.get(key);
    if (known) return known;
    const bytes = Uint8Array.from(atob(entry.base64), (character) => character.charCodeAt(0));
    // A URL is not sent to the viewer and servers mislabel types, so the content names a download's format.
    const name = entry.mime ? `mock.${extensions[entry.mime]}`
      : codecs.png.start.every((byte, at) => bytes[at] === byte) ? "mock.png"
        : codecs.jpeg.start.every((byte, at) => bytes[at] === byte) ? "mock.jpg" : "mock.svg";
    const result = await (entry.mime ? Promise.race([stopped, check(name, bytes, signal)]) : check(name, bytes));
    const checked: MockEntry = result.startsWith("image/") && (!entry.mime || result === entry.mime)
      ? { status: "ready", mime: result as MockMime, base64: entry.base64 }
      : { status: "unavailable", reason: result.startsWith("image/") ? "invalid-image" : result as MockFailure };
    // An answer cut off by the time limit says nothing about the image.
    if (result !== "check-timeout") memo.set(key, checked);
    return checked;
  };
  const entries = new Map<string, MockEntry>();
  const local: Promise<unknown>[] = [];
  const downloads: [string, { base64: string }][] = [];
  for (const [id, entry] of Object.entries(table.entries)) {
    if (entry.status !== "unverified") entries.set(id, entry);
    else if (entry.mime) local.push(checkOne(entry).then((checked) => entries.set(id, checked)));
    else downloads.push([id, entry]);
  }
  // Local checks finish first, so waiting for a download cannot use up their time.
  await Promise.all(local);
  for (const [id, entry] of downloads) entries.set(id, await checkOne(entry));
  for (const key of memo.keys()) if (!current.has(key)) memo.delete(key);
  return { bindings: table.bindings, entries: Object.fromEntries(entries) };
}
