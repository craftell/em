// Intent: in a diff a changed status reads as "before → after" and is counted apart from changed items.
import fs from "node:fs";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { diffEventModelProjects } from "./index.js";

const repo = new URL("../../..", import.meta.url).pathname;
const read = (file: string) => fs.readFileSync(repo + file, "utf8");
const register = "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml";
const welcome = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";

const project = (statuses: Record<string, string>) => loadEventModelProjectFromFiles(
  [".event-modeling/config.yaml", "event-model/events.yaml", "event-model/stories/customer-onboarding.yaml", register, welcome]
    .map((path) => ({ path, content: (statuses[path] === undefined ? "" : `status: ${statuses[path]}\n`) + read(path) })));

it("lists status changes by name without marking any item changed", () => {
  const { diff } = diffEventModelProjects(project({ [register]: "todo" }), project({ [register]: "done", [welcome]: "doing" }));
  expect(diff.statusChanges).toEqual([
    { path: register, title: "Register Customer", before: "todo", after: "done" },
    { path: welcome, title: "Send Welcome Email", before: "未設定", after: "doing" }
  ]);
  expect(diff.summary.nodes).toMatchObject({ added: 0, removed: 0, changed: 0 });
});

it("keeps the old version's status name for a Slice it no longer holds or a version without statuses", () => {
  const removed = diffEventModelProjects(project({ [register]: "done", [welcome]: "doing" }), project({}));
  expect(removed.diff.previousStatusNames).toMatchObject({ [register]: "done", [welcome]: "doing" });
  expect(removed.project).not.toHaveProperty("sliceStatuses");
});

it("shows a removed last status, and nothing for models without statuses", () => {
  expect(diffEventModelProjects(project({ [register]: "done" }), project({})).diff.statusChanges)
    .toEqual([{ path: register, title: "Register Customer", before: "done", after: "未設定" }]);
  expect(diffEventModelProjects(project({}), project({})).diff).not.toHaveProperty("statusChanges");
});
