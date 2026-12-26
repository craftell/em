import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { EventModelProject } from "@emviz/parser";
import type { CurrentMockTable } from "@emviz/parser/screen-mock-view";

export type ScreenMockFixture = {
  project: string;
  directory: string;
  reader: string;
  digests: Record<string, string>;
};

export function fixtureMockTable(fixture: ScreenMockFixture) {
  let cached: { revision: string; table: CurrentMockTable } | undefined;
  return (project: EventModelProject, revision: string): CurrentMockTable | undefined => {
    if (process.platform !== "linux" || project.root !== fixture.project) return;
    if (cached?.revision === revision) return cached.table;
    const sources = new Map(project.slices.flatMap(({ path, screen }) =>
      screen.type === "user" && screen.mock && Object.hasOwn(fixture.digests, screen.mock) ? [[path, screen.mock] as const] : []));
    const bindings = Object.fromEntries(project.nodes.flatMap(({ type, sourcePath, id }) => {
      const reference = type === "screen" && sourcePath ? sources.get(sourcePath) : undefined;
      return reference ? [[id, reference]] : [];
    }));
    const entries = Object.fromEntries([...new Set(Object.values(bindings))]
      .map((reference) => [reference, readFixture(fixture, reference)]));
    const table = { bindings, entries };
    cached = { revision, table };
    return table;
  };
}

function readFixture(fixture: ScreenMockFixture, reference: string): CurrentMockTable["entries"][string] {
  let fd: number;
  try {
    fd = fs.openSync(fixture.directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  } catch {
    return { status: "unavailable", reason: "unreadable" };
  }
  try {
    const result = spawnSync(fixture.reader, [reference], { stdio: ["ignore", "pipe", "ignore", fd], timeout: 2000, maxBuffer: 2 * 1024 * 1024 });
    if (result.status !== 0 || result.error) return { status: "unavailable", reason: "unreadable" };
    // This checks fixture identity, not whether arbitrary SVG content is safe.
    if (createHash("sha256").update(result.stdout).digest("hex") !== fixture.digests[reference]) {
      return { status: "unavailable", reason: "invalid-image" };
    }
    return { status: "ready", mime: "image/svg+xml", base64: result.stdout.toString("base64") };
  } finally {
    fs.closeSync(fd);
  }
}
