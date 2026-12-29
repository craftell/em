// Intent: a folder opened in Chrome or Edge shows only the images that folder selection listed under the
// model's mocks folder; every other case shows a reason and reads nothing.
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { maxMockBytes } from "../../cli/screen-mock/screen-mock-reader.mjs";
import { checkServedMocks, folderSelection, prepareFolderMocks, type ImageCheck } from "./folderMocks";

const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
const png: ImageCheck = async () => "image/png";

function projectFor(mocks: string[], eventModelDir = "event-model") {
  return loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: `paths:\n  event_model_dir: ${eventModelDir}\n` },
    { path: "event-model/events.yaml", content: "events: {}\n" },
    { path: `${eventModelDir}/events.yaml`, content: "events: {}\n" },
    ...mocks.map((mock, index) => ({
      path: `src/features/s${index}.slice.yaml`,
      content: `slice: S${index}\nscreen:\n  type: user\n  name: S${index}\n  mock: ${JSON.stringify(mock)}\n`
    }))
  ]);
}

function picked(path: string, content: string | Uint8Array, reads: string[] = []): File {
  const file = new File([content as BlobPart], path.split("/").at(-1)!);
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => {
      reads.push(path);
      return Blob.prototype.arrayBuffer.call(file);
    }
  });
  return file;
}

async function shown(project: ReturnType<typeof projectFor>, files: File[], agent = chrome) {
  const table = await prepareFolderMocks(project, folderSelection(files, agent), png, new AbortController().signal);
  return project.slices.map((slice) => {
    const node = project.nodes.find((item) => item.type === "screen" && item.sourcePath === slice.path)!;
    const entry = table!.entries[table!.bindings[node.id]!]!;
    return entry.status === "ready" ? Buffer.from(entry.base64, "base64").toString() : entry.reason;
  });
}

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Screen Mocks from an opened folder", () => {
  it("shows exactly the file listed at the declared path, whatever else the folder holds", async () => {
    const random = seeded(20261227);
    const pick = <T,>(values: T[]) => values[Math.floor(random() * values.length)]!;
    const names = ["a.png", "A.png", "cart.png", "ui/a.png", "ui/cart.png", "mocks/a.png", "画面.png"];
    const places = ["event-model/mocks/", "", "mocks/", "event-model/", "event-model/mocks/ui/",
      "event-model/mocks-old/", "other/event-model/mocks/", "Event-Model/mocks/"];
    for (let run = 0; run < 500; run += 1) {
      const paths = [...new Set(Array.from({ length: Math.floor(random() * 8) }, () => pick(places) + pick(names)))];
      const declared = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(names));
      const reads: string[] = [];
      // Every file's content is its own path, so the shown bytes say which file they came from.
      const results = await shown(projectFor(declared), paths.map((path) => picked(`Picked/${path}`, `Picked/${path}`, reads)));
      const wanted = declared.map((name) => `event-model/mocks/${name}`);
      expect(results).toEqual(wanted.map((path) => paths.includes(path) ? `Picked/${path}` : "missing"));
      expect(reads.every((path) => wanted.includes(path.slice("Picked/".length)))).toBe(true);
    }
  });

  it("does not fall back to a file name when a file has no folder path", async () => {
    expect(await shown(projectFor(["a.png"]), [picked("", "x")])).toEqual(["missing"]);
  });

  it.each([
    ["Firefox", "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "browser-unsupported"],
    ["Safari", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", "browser-unsupported"],
    ["Chrome on iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/149.0.0.0 Mobile/15E148 Safari/604.1", "browser-unsupported"],
    ["Chrome 107", chrome.replace("Chrome/149", "Chrome/107"), "browser-unsupported"],
  ] as const)("reads no image and says why for %s", async (_name, agent, reason) => {
    const reads: string[] = [];
    const files = [picked("Picked/event-model/mocks/a.png", "x", reads)];
    expect(await shown(projectFor(["a.png"]), files, agent)).toEqual([reason]);
    expect(reads).toEqual([]);
  });

  it("shows images in Chrome 108 and in Edge", async () => {
    for (const agent of [chrome.replace("Chrome/149", "Chrome/108"), `${chrome} Edg/149.0.0.0`]) {
      expect(await shown(projectFor(["a.png"]), [picked("P/event-model/mocks/a.png", "x")], agent)).toEqual(["x"]);
    }
  });

  it("refuses a model folder outside the opened folder", async () => {
    const files = [picked("Picked/shared/mocks/a.png", "x")];
    expect(await shown(projectFor(["a.png"], "../shared"), files)).toEqual(["folder-unavailable"]);
  });

  it("applies the CLI's per-image and total size limits", async () => {
    const names = ["a.png", "b.png", "c.png", "d.png", "e.png", "f.png", "g.png"];
    const sizes = [maxMockBytes + 1, maxMockBytes, maxMockBytes, maxMockBytes, maxMockBytes - 1, 2, 1];
    const results = await shown(projectFor(names),
      names.map((name, index) => picked(`P/event-model/mocks/${name}`, new Uint8Array(sizes[index]!))));
    expect(results.map((result) => result.endsWith("limit") ? result : "shown"))
      .toEqual(["file-limit", "shown", "shown", "shown", "shown", "total-limit", "shown"]);
  });
});

// A browser cannot tell whether a host is public, and a served image is shown only after the folder rules pass.
describe("Screen Mocks from a URL", () => {
  it("downloads nothing for an opened folder and names the CLI flag", async () => {
    const project = projectFor(["https://images.example/cart.png", "cart.png"]);
    expect(await shown(project, [picked("shop/event-model/mocks/cart.png", "local")])).toEqual(["https-not-enabled", "local"]);
  });

  it("publishes only bytes the image check accepted, naming the format from the content", async () => {
    const names: string[] = [];
    const check: ImageCheck = async (name) => {
      names.push(name);
      return name === "mock.svg" ? "invalid-image" : name === "mock.png" ? "image/png" : "image/jpeg";
    };
    const base64 = (bytes: number[]) => Buffer.from(bytes).toString("base64");
    const png = base64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), jpeg = base64([0xff, 0xd8, 0xff]), other = base64([0x3c]);
    const served = {
      bindings: { a: "1", b: "2", c: "3", d: "4" },
      entries: {
        1: { status: "unverified", base64: png }, 2: { status: "unverified", base64: jpeg },
        3: { status: "unverified", base64: other }, 4: { status: "unavailable", reason: "url-pending" }
      }
    } as const;
    const memo = new Map();
    const checked = await checkServedMocks(served, check, memo);
    expect(checked).toEqual({ bindings: served.bindings, entries: {
      1: { status: "ready", mime: "image/png", base64: png }, 2: { status: "ready", mime: "image/jpeg", base64: jpeg },
      3: { status: "unavailable", reason: "invalid-image" }, 4: { status: "unavailable", reason: "url-pending" }
    } });
    expect(await checkServedMocks(served, check, memo)).toEqual(checked);
    expect(names).toEqual(["mock.png", "mock.jpg", "mock.svg"]);
  });
});

// Intent: serve on macOS and Windows sends PNG, JPEG and SVG files without decoding them, so the viewer
// shows only those its own image check accepts.
describe("images served without decoding", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("shows what the check accepts as that type, gives a reason for the rest and keeps other entries", async () => {
    const sent = (mime: "image/png" | "image/jpeg" | "image/svg+xml", content: string) =>
      ({ status: "unverified" as const, mime, base64: Buffer.from(content).toString("base64") });
    const ready = { status: "ready" as const, mime: "image/png" as const, base64: "AA==" };
    const missing = { status: "unavailable" as const, reason: "missing" as const };
    // Stands for the browser's decoder: the file's text names what it decodes as.
    const check: ImageCheck = async (name, bytes) => {
      const decoded = Buffer.from(bytes).toString();
      return decoded === name.slice(name.lastIndexOf(".") + 1) ? `image/${decoded === "jpg" ? "jpeg" : "png"}` : "invalid-image";
    };
    const table = await checkServedMocks({
      bindings: { cart: "a", pay: "b", receipt: "c", done: "d", old: "e", gone: "f" },
      entries: {
        a: sent("image/png", "png"), b: sent("image/jpeg", "jpg"), c: sent("image/png", "damaged"),
        d: sent("image/svg+xml", "svg"), e: ready, f: missing
      }
    }, check, new Map(), new AbortController().signal);
    expect(table?.bindings).toEqual({ cart: "a", pay: "b", receipt: "c", done: "d", old: "e", gone: "f" });
    expect(table?.entries).toEqual({
      a: { status: "ready", mime: "image/png", base64: "cG5n" },
      b: { status: "ready", mime: "image/jpeg", base64: "anBn" },
      c: { status: "unavailable", reason: "invalid-image" },
      // Decoded as another type than the server named.
      d: { status: "unavailable", reason: "invalid-image" },
      e: ready,
      f: missing
    });
  });

  it("leaves out only the image that is not checked in two seconds, and shows it once it is", async () => {
    vi.useFakeTimers();
    let answer!: (type: "image/png") => void;
    const check: ImageCheck = (name) => name.endsWith(".png")
      ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve("image/jpeg");
    const served = {
      bindings: { cart: "a", pay: "b" },
      entries: {
        a: { status: "unverified", mime: "image/png", base64: "cG5n" },
        b: { status: "unverified", mime: "image/jpeg", base64: "anBn" }
      }
    } as const;
    const memo = new Map();
    const first = checkServedMocks(served, check, memo);
    await vi.advanceTimersByTimeAsync(2000);
    const pay = { status: "ready", mime: "image/jpeg", base64: "anBn" };
    expect((await first)?.entries).toEqual({ a: { status: "unavailable", reason: "check-timeout" }, b: pay });
    answer("image/png");
    expect((await checkServedMocks(served, check, memo))?.entries)
      .toEqual({ a: { status: "ready", mime: "image/png", base64: "cG5n" }, b: pay });
  });

  // Intent: public HTTPS images keep their earlier order and wait; only local images have a time limit.
  it("decodes downloads one at a time and waits for them however long they take", async () => {
    vi.useFakeTimers();
    const started: string[] = [];
    const answers: (() => void)[] = [];
    const check: ImageCheck = (name) => {
      started.push(name);
      return new Promise((resolve) => answers.push(() => resolve(name.endsWith(".png") ? "image/png" : "image/jpeg")));
    };
    // PNG and JPEG signatures, from which a download's format is named.
    const png = "iVBORw0KGgo=", jpeg = "/9j/";
    const pending = checkServedMocks({
      bindings: { cart: "a", pay: "b", local: "c" },
      entries: {
        a: { status: "unverified", base64: png },
        b: { status: "unverified", base64: jpeg },
        c: { status: "unverified", mime: "image/jpeg", base64: "anBn" }
      }
    }, check, new Map());
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(["mock.jpg"]);
    answers[0]!();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started).toEqual(["mock.jpg", "mock.png"]);
    answers[1]!();
    await vi.advanceTimersByTimeAsync(60_000);
    answers[2]!();
    expect((await pending)?.entries).toEqual({
      a: { status: "ready", mime: "image/png", base64: png },
      b: { status: "ready", mime: "image/jpeg", base64: jpeg },
      c: { status: "ready", mime: "image/jpeg", base64: "anBn" }
    });
  });

  // Intent: serve on macOS and Windows shows every valid image, however many a model has. Checks run in turn
  // because the pixels of a set within the size limits can take gigabytes.
  it("shows every valid image of every set of up to four, checking each once and in turn", async () => {
    vi.useFakeTimers();
    const kinds = [
      { local: true, valid: true, ms: 100 }, { local: true, valid: true, ms: 3000 },
      { local: true, valid: false, ms: 100 }, { local: false, valid: true, ms: 3000 }
    ];
    let sets: (typeof kinds)[] = [[]];
    let cases = 0;
    for (let size = 1; size <= 4; size += 1) {
      sets = sets.flatMap((set) => kinds.map((kind) => [...set, kind]));
      // A model change drops the viewer's current call and starts another with the same images.
      for (const set of sets) for (const changeAt of [undefined, 50, 1000, 4000]) {
        const base64 = (index: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, index]).toString("base64");
        const served = {
          bindings: {},
          entries: Object.fromEntries(set.map(({ local }, index) => [`image${index}`,
            { status: "unverified" as const, base64: base64(index), ...(local ? { mime: "image/png" as const } : {}) }]))
        };
        const started: { index: number; at: number }[] = [];
        const check: ImageCheck = (_name, bytes) => {
          const index = bytes.at(-1)!;
          started.push({ index, at: Date.now() });
          return new Promise((resolve) => setTimeout(() => resolve(set[index]!.valid ? "image/png" : "invalid-image"), set[index]!.ms));
        };
        const memo = new Map();
        let shown: Awaited<ReturnType<typeof checkServedMocks>>;
        const view = async (signal: AbortSignal) => {
          while (!signal.aborted) {
            const table = await checkServedMocks(served, check, memo, signal);
            if (!signal.aborted) shown = table;
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        };
        const model = new AbortController(), changed = new AbortController();
        void view(model.signal);
        if (changeAt !== undefined) {
          await vi.advanceTimersByTimeAsync(changeAt);
          model.abort();
          void view(changed.signal);
        }
        await vi.advanceTimersByTimeAsync(20_000);
        model.abort();
        changed.abort();
        await vi.advanceTimersByTimeAsync(20_000);

        const label = JSON.stringify({ set, changeAt });
        expect(shown?.entries, label).toEqual(Object.fromEntries(set.map(({ valid }, index) => [`image${index}`,
          valid ? { status: "ready", mime: "image/png", base64: base64(index) } : { status: "unavailable", reason: "invalid-image" }])));
        expect(started.map(({ index }) => index).sort(), label).toEqual(set.map((_kind, index) => index));
        started.slice(1).forEach(({ at }, before) => {
          const { index, at: began } = started[before]!;
          expect(at - began, label).toBeGreaterThanOrEqual(set[index]!.local ? Math.min(set[index]!.ms, 2000) : set[index]!.ms);
        });
        cases += 1;
      }
    }
    expect(cases).toBe((4 + 16 + 64 + 256) * 4);
  });
});
