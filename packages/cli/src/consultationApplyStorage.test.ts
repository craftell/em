import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import { applyConsultation, isLocalExt4 } from "./consultationApply.js";
import { ConsultationSession } from "./consultation.js";
import { canonicalYamlRevision, consultationDraftDigest, ConsultationDraftStore, type ConsultationDraft } from "./consultationDraft.js";
import { readSnapshot } from "./feedback.js";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const source = "event-model/features/subscription-checkout/view-subscription-status/view-subscription-status.slice.yaml";
const roots: string[] = [];

function setup(form: "absent" | "empty-crlf" | "existing" = "absent") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-apply-"));
  roots.push(root);
  const project = path.join(root, "project");
  fs.mkdirSync(project);
  for (const directory of [".event-modeling", "event-model"]) fs.cpSync(path.join(repo, directory), path.join(project, directory), { recursive: true });
  if (form !== "absent") fs.copyFileSync(path.join(repo, "packages/cli/test-fixtures/consultation-apply", `${form}.slice.yaml`), path.join(project, source));
  const state = path.join(root, "state");
  const store = new ConsultationDraftStore(project, state);
  const query = "SubscriptionStatusForCustomerAccount";
  const draft: ConsultationDraft = {
    version: 1, id: "subscription-c17", project: fs.realpathSync(project), sourcePath: source, query,
    basedOn: canonicalYamlRevision(readSnapshot(project).files),
    cases: [
      { name: "Card declined", before: form === "existing" ? `Given: PaymentCollectionRequested → PaymentFailed (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus: 'pending'` : "", after: `Given: PaymentCollectionRequested → PaymentFailed (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates failure` },
      { name: "Later success", before: form === "existing" ? `Given: PaymentCollectionRequested → PaymentFailed → PaymentCollected (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus: 'pending'` : "", after: `Given: PaymentCollectionRequested → PaymentFailed → PaymentCollected (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates success` }
    ]
  };
  store.save(draft);
  return { project, state, store, draft, filename: path.join(project, source) };
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it("only offers the requested ext4 support when the mounted filesystem type can be checked", () => {
  const { project, state, store, draft, filename } = setup();
  const before = fs.readFileSync(filename);
  expect(isLocalExt4(filename)).toBe(true);
  expect(isLocalExt4("/proc/self/mountinfo")).toBe(false);
  const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
  const tools = path.join(path.dirname(project), "tools");
  fs.mkdirSync(tools);
  fs.symlinkSync(python, path.join(tools, "python3"));
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = tools;
    expect(new ConsultationSession(project, state).view().saved?.applyAvailable).toBe(false);
    expect(() => applyConsultation(project, store, draft.id, consultationDraftDigest(draft))).toThrow();
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  }
  expect(fs.readFileSync(filename)).toEqual(before);
  expect(store.load()).toEqual(draft);
});

it("applies the requested saved C-17 cases once and keeps the draft", () => {
  const { project, store, draft, filename } = setup();
  const before = fs.readFileSync(filename);
  const digest = consultationDraftDigest(draft);
  applyConsultation(project, store, draft.id, digest);
  const after = fs.readFileSync(filename);
  expect(after.subarray(0, before.length)).toEqual(before);
  const snapshot = readSnapshot(project);
  const examples = snapshot.project.slices.find((slice) => slice.path === source)?.gwt;
  expect(examples?.map((example) => example.name)).toEqual(["Card declined", "Later success"]);
  expect(store.load()).toEqual(draft);
  expect(() => applyConsultation(project, store, draft.id, digest)).toThrow();
  expect(fs.readFileSync(filename)).toEqual(after);
});

it("applies the two requested cases to empty CRLF and existing examples while retaining all other bytes", () => {
  for (const form of ["empty-crlf", "existing"] as const) {
    const { project, store, draft, filename } = setup(form);
    const before = fs.readFileSync(filename, "utf8");
    applyConsultation(project, store, draft.id, consultationDraftDigest(draft));
    const after = fs.readFileSync(filename, "utf8");
    if (form === "existing") {
      const expected = before.replace("paymentStatus: 'pending'", "paymentStatus: 'failure'").replace("paymentStatus: 'pending'", "paymentStatus: 'success'");
      expect(after).toBe(expected);
    } else {
      const start = before.indexOf("[]");
      expect(after.startsWith(before.slice(0, start))).toBe(true);
      expect(after.endsWith(before.slice(start + 2))).toBe(true);
      expect(after.replaceAll("\r\n", "")).not.toContain("\n");
    }
    expect(store.load()).toEqual(draft);
  }
});

it("rejects the requested same-ID draft change after review without changing canonical YAML", () => {
  const { project, store, draft, filename } = setup();
  const before = fs.readFileSync(filename);
  const digest = consultationDraftDigest(store.load()!);
  const updatedCase = { ...draft.cases[1], reviewNote: "Revised after the review" };
  const changed: ConsultationDraft = { ...draft, cases: [draft.cases[0], updatedCase] };
  store.save(changed);
  expect(() => applyConsultation(project, store, draft.id, digest)).toThrow("draft changed");
  expect(fs.readFileSync(filename)).toEqual(before);
  expect(store.load()).toEqual(changed);
});

it("rejects another save after review without changing its bytes or the draft", () => {
  const { project, store, draft, filename } = setup();
  const digest = consultationDraftDigest(draft);
  fs.appendFileSync(filename, "\n# Updated independently\n");
  const changed = fs.readFileSync(filename);
  expect(() => applyConsultation(project, store, draft.id, digest)).toThrow("YAML changed");
  expect(fs.readFileSync(filename)).toEqual(changed);
  expect(store.load()).toEqual(draft);
});
