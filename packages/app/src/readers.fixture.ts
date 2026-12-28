// The production entry points of `npx emviz .`, `emviz diff` and `emviz sync`, Import folder, and Import files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeGraphSidecar } from "@emviz/graph";
import { loadEventModelProject } from "@emviz/parser";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { validateEventModelProject } from "@emviz/validator";
import { validateEventModelProject as validateInBrowser } from "@emviz/validator/browser";
import { filesFromFileList, graphSidecarFromFiles, sidecarFindings, type ImportKind } from "./importFolder";
import type { EventModelProject } from "./types";
import { readSnapshot } from "../../cli/src/feedback.js";

export const ROUTES = ["npx emviz .", "emviz diff", "Import folder"] as const;
export type Route = typeof ROUTES[number];
export type Finding = { check: string; severity: string; message: string; path: string | null };
export type Reading = { slices: string[]; errors: number; warnings: number; findings: Finding[] };

type Report = ReturnType<typeof validateEventModelProject>;
const reading = (project: { slices: ReadonlyArray<{ path: string }> }, report: Report): Reading => ({
  slices: project.slices.map((slice) => slice.path).sort(),
  errors: report.errors,
  warnings: report.warnings,
  findings: report.findings.map(({ check, severity, message, path: file }) => ({ check, severity, message, path: file ?? null }))
});

function filesUnder(root: string, folder = ""): string[] {
  return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(root, file) : [file];
  });
}

/** What a browser hands to the page for a folder input: every file, with the chosen folder's name in front. */
function chosenFolder(root: string): FileList {
  return filesUnder(root).map((file) => Object.defineProperty(
    new File([fs.readFileSync(path.join(root, file))], path.posix.basename(file)), "webkitRelativePath", { value: `project/${file}` }
  )) as unknown as FileList;
}

/** The same calls, in the same order, as importFiles in the viewer. */
async function imported(fileList: FileList, kind: ImportKind): Promise<Reading> {
  const files = await filesFromFileList(fileList, kind);
  const graphSidecar = graphSidecarFromFiles(files, kind);
  const load = kind === "files" ? loadEventModelProjectFromChosenFiles : loadEventModelProjectFromFiles;
  const project = load(files, { root: "browser-import" });
  const base = validateInBrowser(project);
  const extra = sidecarFindings({ ...project, graphSidecar } as unknown as EventModelProject);
  return reading(project, {
    errors: base.errors,
    warnings: base.warnings + extra.filter((finding) => finding.severity === "warning").length,
    findings: [...base.findings, ...extra]
  });
}

/** Reads files chosen one by one with Import files. A browser gives the page their names without the folders. */
export const readChosenFiles = (files: File[]): Promise<Reading> => imported(files as unknown as FileList, "files");

export type ProjectFiles = Record<string, string>;

/** Writes the project, runs `emviz sync` if asked, writes the later edits, and reads it in the three ways. */
export async function readInThreeWays(files: ProjectFiles, options: { sync?: boolean; editedAfterSync?: ProjectFiles } = {}): Promise<Record<Route, Reading>> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-same-"));
  const write = (written: ProjectFiles) => Object.entries(written).forEach(([file, content]) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  });
  try {
    write(files);
    if (options.sync) writeGraphSidecar(loadEventModelProject(root));
    write(options.editedAfterSync ?? {});
    const snapshot = readSnapshot(root, { mockProjection: "public" });
    const diff = loadEventModelProject(root);
    return {
      "npx emviz .": reading(snapshot.project, snapshot.validation),
      "emviz diff": reading(diff, validateEventModelProject(diff)),
      "Import folder": await imported(chosenFolder(root), "folder")
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
