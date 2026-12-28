// Intent: the user's ask that a saved HTML file shows the same statuses as the Current view.
import fs from "node:fs";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { jsonForScript } from "./standalone";

const repo = new URL("../../..", import.meta.url).pathname;
const slice = "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml";

it("keeps every written status through the script payload of a saved HTML file", () => {
  const statuses = ["todo", "done", "レビュー 中", "</script><script>", "a\u2028b\u2029c", "<!--", 'q"uote\\', "true"];
  for (const status of statuses) {
    const project = loadEventModelProjectFromFiles([".event-modeling/config.yaml", "event-model/events.yaml", slice]
      .map((path) => ({ path, content: (path === slice ? `status: ${JSON.stringify(status)}\n` : "") + fs.readFileSync(repo + path, "utf8") })));
    const payload = jsonForScript({ project });
    expect(payload, status).not.toContain("</script");
    const saved = (JSON.parse(payload) as { project: typeof project }).project;
    expect(saved.slices[0]?.status, status).toBe(status);
    expect(saved.sliceStatuses, status).toEqual(project.sliceStatuses);
  }
});
