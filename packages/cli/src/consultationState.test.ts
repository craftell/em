import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { canonicalYamlRevision, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";
const operations = ["save-failure", "save-success", "discard", "restart", "edit", "late-save"] as const;
type Operation = typeof operations[number];

it("checks the requested draft recovery, discard, stale warning, and canonical preservation rules across bounded operation sequences", () => {
  const sequences: Operation[][] = [[]];
  for (let length = 1; length <= 4; length++) {
    const previous = sequences.filter((sequence) => sequence.length === length - 1);
    for (const sequence of previous) for (const operation of operations) sequences.push([...sequence, operation]);
  }
  // "restart" opens a new store in this process, so no check here can see whether a save reached the disk.
  // Real flushes wait for every other writer on the disk and exceed the time limit on a busy computer.
  vi.spyOn(fs, "fsyncSync").mockReturnValue(undefined);
  const original = fs.readFileSync(path.join(repo, source), "utf8");
  for (const sequence of sequences) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consultation-state-"));
    try {
      const project = path.join(root, "project");
      const filename = path.join(project, source);
      const state = path.join(root, "state");
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      fs.writeFileSync(filename, original);
      let store = new ConsultationDraftStore(project, state);
      let expected: ConsultationDraft | undefined;
      let discarded: ConsultationDraft | undefined;
      let serial = 0;
      let edits = 0;
      let savedAt = 0;
      const revision = () => canonicalYamlRevision(new Map([[source, fs.readFileSync(filename, "utf8")]]));
      for (const operation of sequence) {
        if (operation === "save-failure" || operation === "save-success") {
          const draft: ConsultationDraft = {
            version: 1, id: expected?.id ?? `consultation-${++serial}`, project: fs.realpathSync(project), sourcePath: source,
            query: "SubscriptionStatusForCustomerAccount", basedOn: revision(),
            cases: [
              { name: "Card declined", before: "", after: "PaymentCollectionRequested → PaymentFailed: payment failed" },
              { name: "Later success", before: "", after: operation === "save-success" ? "PaymentCollected: payment succeeded" : "PaymentFailed: payment failed" }
            ]
          };
          store.save(draft);
          expected = draft;
          savedAt = edits;
        } else if (operation === "discard") {
          if (expected) discarded = expected;
          store.discard();
          expected = undefined;
        } else if (operation === "restart") {
          store = new ConsultationDraftStore(project, state);
        } else if (operation === "edit") {
          fs.appendFileSync(filename, "\n# Independently edited\n");
          edits++;
        } else if (discarded) {
          expect(() => store.save(discarded!), sequence.join(" → ")).toThrow("was discarded");
        }
        const observed = store.review(revision());
        if (expected) {
          expect(observed, sequence.join(" → ")).toEqual({ draft: expected, basedOnOlderRevision: savedAt !== edits });
        } else {
          expect(observed, sequence.join(" → ")).toBeUndefined();
        }
        expect(fs.readFileSync(filename, "utf8"), sequence.join(" → ")).toBe(original + "\n# Independently edited\n".repeat(edits));
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  expect(sequences).toHaveLength(1555);
}, 30_000);
