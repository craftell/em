// Intent: the user's ask that a Slice's status is shown as written. Loading from a folder, a snapshot or files
// chosen one by one, and the Slice YAML a consultation writes, keep the written status.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEventModelProject } from "@emviz/parser";
import { tallySlices } from "@emviz/parser/slice-status";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { afterAll, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { planConsultationYaml } from "./consultationApply.js";
import type { ConsultationDraft } from "./consultationDraft.js";
import { readSnapshot } from "./feedback.js";

const repo = new URL("../../..", import.meta.url).pathname;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-status-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const sources = [".event-modeling/config.yaml", "event-model", ".event-modeling/graph.json"];
const statusSlice = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";
const query = "SubscriptionStatusForCustomerAccount";
const draft: ConsultationDraft = {
  version: 1, id: "subscription-c17", project: "/project", sourcePath: statusSlice, query, basedOn: "revision",
  cases: [
    { name: "Card declined", before: "", after: `Given: PaymentCollectionRequested → PaymentFailed (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates failure` },
    { name: "Later success", before: "", after: `Given: PaymentCollectionRequested → PaymentFailed → PaymentCollected (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates success` }
  ]
};

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

it("reads back every written status on each load path and from the YAML a consultation writes", () => {
  const random = seeded(20260731);
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
  for (const source of sources) fs.cpSync(repo + source, path.join(root, source), { recursive: true });
  const slices = loadEventModelProject(root).slices.map((slice) => slice.path);
  const originals = new Map(slices.map((slice) => [slice, fs.readFileSync(path.join(root, slice), "utf8")]));
  const config = fs.readFileSync(path.join(root, sources[0]!), "utf8");
  // A value that is not text reads back with a leading space, so that no status key matches it.
  const notText = new Map<string, unknown>([[" (not text: false)", false], [" (not text: 5)", 5], [" (not text)", ["done"]]]);
  const statuses = [undefined, "external", "todo", "doing", "done", "review", "レビュー 中", "done # kept", "true", "a: b", "dnoe", ...notText.keys()];
  const stories = fs.readdirSync(path.join(root, "event-model"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".yaml") && !file.endsWith(".slice.yaml")).map((file) => `event-model/${file.replaceAll(path.sep, "/")}`);

  for (let index = 0; index < 60; index += 1) {
    const written = new Map(slices.map((slice) => [slice, pick(statuses)]));
    // "10" before "2": a plain object would list them the other way round.
    const counts = (counts_as: string) => ({ counts_as });
    const custom = random() < 0.5 ? stringify({ slice_statuses: new Map([["review", counts("in_progress")], ["10", counts("in_progress")], ["2", counts("in_progress")], ["done", counts("done")]]) }) : "";
    const eol = pick(["\n", "\r\n"]);
    fs.writeFileSync(path.join(root, sources[0]!), config + custom);
    for (const [slice, status] of written) {
      const line = status === undefined ? "" : stringify({ status: notText.has(status) ? notText.get(status) : status });
      const text = random() < 0.5 ? line + originals.get(slice)! : originals.get(slice)!.trimEnd() + "\n" + line;
      fs.writeFileSync(path.join(root, slice), text.replace(/\r?\n/g, eol));
    }
    const expected = Object.fromEntries(written);
    const readBack = (loaded: { slices: { path: string; status?: string }[] }) =>
      Object.fromEntries(loaded.slices.map((slice) => [slice.path, slice.status]));
    const label = `case ${index}: ${JSON.stringify(expected)}`;

    const disk = loadEventModelProject(root);
    expect(readBack(disk), label).toEqual(expected);
    const snapshot = readSnapshot(root);
    expect(readBack(snapshot.project), label).toEqual(expected);
    expect(snapshot.project.sliceStatuses, label).toEqual(disk.sliceStatuses);
    const files = [sources[0]!, "event-model/events.yaml", ...slices].map((file) => ({ path: file, content: fs.readFileSync(path.join(root, file), "utf8") }));
    expect(readBack(loadEventModelProjectFromFiles(files)), label).toEqual(expected);
    const chosen = [sources[0]!, ...stories, ...slices].map((file) => ({ path: path.basename(file), content: fs.readFileSync(path.join(root, file), "utf8") }));
    expect(readBack(loadEventModelProjectFromChosenFiles(chosen)), label).toEqual(expected);

    const before = fs.readFileSync(path.join(root, statusSlice), "utf8");
    // The consultation only writes a Slice file without examples yet.
    const withoutExamples = stringify(Object.fromEntries(Object.entries(parse(before) as Record<string, unknown>).filter(([key]) => key !== "gwt"))).replace(/\n/g, eol);
    fs.writeFileSync(path.join(root, statusSlice), planConsultationYaml(withoutExamples, draft).candidate);
    expect(readBack(loadEventModelProject(root)), label).toEqual(expected);
  }
}, 120_000);

it("rejects an empty YAML key in the loaded model and in a Current snapshot, so it completes nothing", () => {
  const project = fs.mkdtempSync(path.join(root, "empty-key-"));
  for (const source of sources) fs.cpSync(repo + source, path.join(project, source), { recursive: true });
  fs.appendFileSync(path.join(project, sources[0]!), "slice_statuses:\n  null: { counts_as: done }\n  todo: { counts_as: not_started }\n");
  const file = path.join(project, statusSlice);
  fs.writeFileSync(file, 'status: "null"\n' + fs.readFileSync(file, "utf8"));

  for (const loaded of [loadEventModelProject(project), readSnapshot(project).project]) {
    expect(loaded.sliceStatuses?.map((status) => status.id)).toEqual(["todo"]);
    expect(loaded.modelIssues?.filter((issue) => issue.check.startsWith("ST")).map((issue) => issue.check)).toEqual(["ST2", "ST1"]);
    expect(tallySlices(loaded.sliceStatuses!, loaded.slices).done).toBe(0);
  }
});
