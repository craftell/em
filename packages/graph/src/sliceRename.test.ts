// Intent: the report that a renamed Slice is unreadable in a diff. A Slice file is one Slice in both versions
// whatever its title, so a rename changes that Slice and neither hides nor invents any other change.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { diffEventModelProjects } from "./index.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => fs.readFileSync(repo + file, "utf8");
const register = "event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml";
const welcome = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";
const titles: Record<string, string> = { [register]: "Register Customer", [welcome]: "Send Welcome Email" };

// Each edit of the registration Slice, with what a reader should find in the diff.
const edits = [
  { from: "marketingOptIn: boolean", to: "referralCode: string", shows: ["changed command RegisterCustomer"] },
  { from: "name: Weak password", to: "name: Short password", shows: ["added gwt Short password", "removed gwt Weak password"] },
  { from: "from_events:\n      - CustomerRegistered", to: "from_events: []", shows: ["changed query ExistingCustomerForRegistration"] },
  { from: "name: Sign Up", to: "name: Create Account", shows: ["changed screen Create Account"] }
];

const project = (names: Record<string, string>, made: typeof edits) => loadEventModelProjectFromFiles(
  [".event-modeling/config.yaml", "event-model/events.yaml", "event-model/stories/customer-onboarding.yaml", register, welcome].map((path) => {
    let content = read(path);
    if (path in names) content = content.replace(`slice: ${titles[path]}`, `slice: ${names[path]}`);
    if (path === register) for (const { from, to } of made) content = content.replace(from, to);
    return { path, content };
  }));

it("shows a renamed Slice once, with its old name, beside exactly the other edits", () => {
  const names = ["Register Customer", "Send Welcome Email", "Enroll Customer"];
  for (const first of names) for (const second of names) for (let picked = 0; picked < 2 ** edits.length; picked += 1) {
    const made = edits.filter((_, index) => picked & (1 << index));
    const { project: merged, diff } = diffEventModelProjects(project(titles, []), project({ [register]: first, [welcome]: second }, made));
    const slices = merged.nodes.filter((node) => node.type === "slice");
    const renamed = [first !== titles[register] ? [titles[register], first] : [], second !== titles[welcome] ? [titles[welcome], second] : []].filter((pair) => pair.length);
    const at = `${first} / ${second} / ${made.map((edit) => edit.to)}`;

    expect(slices.map((node) => node.sourcePath), at).toEqual([register, welcome]);
    expect(slices.filter((node) => diff.nodeStatus[node.id] === "changed").map((node) => [diff.previousNodes?.[node.id].label, node.label]), at).toEqual(renamed);
    expect(merged.nodes.filter((node) => node.type !== "slice" && diff.nodeStatus[node.id] !== "unchanged")
      .map((node) => `${diff.nodeStatus[node.id]} ${node.type} ${node.label}`).sort(), at).toEqual(made.flatMap((edit) => edit.shows).sort());
  }
});
