// Intent: the user's ask that a Slice's status is shown as written. Loading through any path, and saving a
// Slice file from a consultation, keeps the written status.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEventModelProject } from "@emviz/parser";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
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

it("reads back every written status on each load path and after a consultation save", () => {
  const random = seeded(20260731);
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
  for (const source of sources) fs.cpSync(repo + source, path.join(root, source), { recursive: true });
  const slices = loadEventModelProject(root).slices.map((slice) => slice.path);
  const originals = new Map(slices.map((slice) => [slice, fs.readFileSync(path.join(root, slice), "utf8")]));
  const config = fs.readFileSync(path.join(root, sources[0]!), "utf8");
  const statuses = [undefined, "external", "todo", "doing", "done", "review", "レビュー 中", "done # kept", "true", "a: b", "dnoe"];

  for (let index = 0; index < 60; index += 1) {
    const written = new Map(slices.map((slice) => [slice, pick(statuses)]));
    const custom = random() < 0.5 ? stringify({ slice_statuses: { review: { counts_as: "in_progress" }, done: { counts_as: "done" } } }) : "";
    const eol = pick(["\n", "\r\n"]);
    fs.writeFileSync(path.join(root, sources[0]!), config + custom);
    for (const [slice, status] of written) {
      const line = status === undefined ? "" : stringify({ status });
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

    const before = fs.readFileSync(path.join(root, statusSlice), "utf8");
    // The consultation only writes a Slice file without examples yet.
    const withoutExamples = stringify(Object.fromEntries(Object.entries(parse(before) as Record<string, unknown>).filter(([key]) => key !== "gwt"))).replace(/\n/g, eol);
    const saved = planConsultationYaml(withoutExamples, draft).candidate;
    expect((parse(saved) as { status?: string }).status, label).toBe(expected[statusSlice]);
  }
}, 120_000);
