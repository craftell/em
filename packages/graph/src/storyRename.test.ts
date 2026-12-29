// Intent: the report that a renamed Story without an ID is unreadable in a diff, and that all its Slices count as changed.
// A Story is one Story in both versions whatever its name, so a rename changes that Story and neither hides nor invents
// any other change.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { diffEventModelProjects } from "./index.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => ({ path, content: fs.readFileSync(repo + path, "utf8") });
const onboardingFile = "event-model/stories/customer-onboarding.yaml";
const checkoutFile = "event-model/stories/subscription-checkout.yaml";
const slice = (story: string, name: string) => `event-model/features/${story}/${name}/${name}.slice.yaml`;
const register = slice("customer-onboarding", "register-customer");
const home = slice("customer-onboarding", "view-customer-home");
const status = slice("subscription-checkout", "view-subscription-status");
const onboarding = [register, slice("customer-onboarding", "send-welcome-email"), home];
const checkout = [slice("subscription-checkout", "start-subscription"), slice("subscription-checkout", "collect-payment"), status];

type Edit = "change a field" | "rename a Slice" | "delete a Slice" | "move a Slice to the other Story";
const edits: Edit[] = ["change a field", "rename a Slice", "delete a Slice", "move a Slice to the other Story"];

function project(names: [string, string], made: Edit[], withIds: boolean) {
  const deleted = made.includes("delete a Slice");
  const moved = made.includes("move a Slice to the other Story");
  const stories = [
    { id: "onboarding", path: onboardingFile, name: names[0], slices: [...onboarding.filter((path) => !deleted || path !== home), ...(moved ? [status] : [])] },
    { id: "checkout", path: checkoutFile, name: names[1], slices: checkout.filter((path) => !moved || path !== status) }
  ];
  return loadEventModelProjectFromFiles([
    read(".event-modeling/config.yaml"),
    read("event-model/events.yaml"),
    ...(withIds
      ? [{ path: "event-model/features/sample.feature.yaml", content: JSON.stringify({ kind: "feature", schema_version: 1, id: "sample", name: "Sample", stories: stories.map(({ id, name, slices }) => ({ id, name, slices })) }) }]
      : stories.map(({ path, name, slices }) => ({ path, content: JSON.stringify({ name, slices }) }))),
    ...[...onboarding, ...checkout].filter((path) => !deleted || path !== home).map(read).map(({ path, content }) => {
      if (path === register && made.includes("change a field")) content = content.replace("marketingOptIn: boolean", "referralCode: string");
      if (path === register && made.includes("rename a Slice")) content = content.replace("slice: Register Customer", "slice: Enroll Customer");
      return { path, content };
    })
  ]);
}

it.each([["without IDs", false], ["with IDs", true]])("shows a renamed Story once, with its old name, beside exactly the other edits, for Stories %s", (_, withIds) => {
  const names = ["Customer Onboarding", "Subscription Checkout", "Customer Sign Up"];
  const before = project(["Customer Onboarding", "Subscription Checkout"], [], withIds);
  for (const first of names) for (const second of names) for (let picked = 0; picked < 2 ** edits.length; picked += 1) {
    const made = edits.filter((_, index) => picked & (1 << index));
    const { project: merged, diff } = diffEventModelProjects(before, project([first, second], made, withIds));
    const at = `${first} / ${second} / ${made}`;
    const stories = merged.nodes.filter((node) => node.type === "story");
    const shows = {
      "change a field": ["changed command RegisterCustomer"],
      "rename a Slice": ["changed slice Enroll Customer"],
      "delete a Slice": ["removed query CustomerHomeForCustomer", "removed screen Customer Home", "removed slice View Customer Home"],
      // Two Stories of one name read the same on every item, so only the arrows show that a Slice moved between them.
      "move a Slice to the other Story": withIds || first !== second
        ? ["changed query SubscriptionStatusForCustomerAccount", "changed screen Subscription Status", "changed slice View Subscription Status"] : []
    };

    expect(stories.map((node) => node.label), at).toEqual([first, second]);
    expect(merged.stories.map((story) => story.name), at).toEqual([first, second]);
    expect(stories.filter((node) => diff.nodeStatus[node.id] !== "unchanged").map((node) => [diff.nodeStatus[node.id], diff.previousNodes?.[node.id].label, node.label]), at)
      .toEqual([["Customer Onboarding", first], ["Subscription Checkout", second]].filter(([before, after]) => before !== after).map((pair) => ["changed", ...pair]));
    expect(merged.nodes.filter((node) => node.type !== "story" && diff.nodeStatus[node.id] !== "unchanged")
      .map((node) => `${diff.nodeStatus[node.id]} ${node.type} ${node.label}`).sort(), at).toEqual(made.flatMap((edit) => shows[edit]).sort());
    // The viewer places a Slice in the Story it names, so a deleted one has to name a Story that is still drawn.
    expect(merged.slices.filter((entry) => entry.path === home).map((entry) => entry.storyName), at).toEqual([first]);
    if (!made.length) expect(diff.summary.edges, at).toMatchObject({ added: 0, removed: 0, changed: 0 });
  }
});
