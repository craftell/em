// Intent: the user's ask that graph.json entries mean the same in every way emviz reads a project. All ways build
// their selectors with one function, so comparing the ways cannot see a wrong selector; these values can.
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { selectorForNode } from "./browser.js";

const slice = (name: string, screen: "user" | "system") => JSON.stringify({
  slice: name,
  screen: { type: screen, name: `${name} page`, reads: [`${name}View`], executes: [`Do${name}`] },
  commands: [{ name: `Do${name}`, fields: "id: uuid", produces: [`${name}Done`] }],
  queries: [{ name: `${name}View`, fields: "id: uuid", from_events: [`${name}Done`] }],
  gwt: [{ name: `${name} works`, given: [], when: [], then: [{ type: "event", name: `${name}Done` }] }]
});

it("selects each kind of node by the names its author wrote", () => {
  const project = loadEventModelProjectFromFiles([
    { path: ".event-modeling/config.yaml", content: "language: en\n" },
    { path: "event-model/events.yaml", content: JSON.stringify({ events: { PlaceDone: {}, ShipDone: {} } }) },
    { path: "event-model/stories/order.yaml", content: JSON.stringify({ name: "Order", slices: ["src/features/place.slice.yaml"] }) },
    { path: "src/features/shop.feature.yaml", content: JSON.stringify({ kind: "feature", schema_version: 1, id: "shop", name: "Shop", timelines: [],
      stories: [{ id: "ship", name: "Ship", slices: ["src/features/ship.slice.yaml"] }] }) },
    { path: "src/features/place.slice.yaml", content: slice("Place", "user") },
    { path: "src/features/ship.slice.yaml", content: slice("Ship", "system") }
  ]);
  const selectors = project.nodes.map((node) => [node.type, selectorForNode(node)]);
  expect(selectors).toEqual(expect.arrayContaining([
    ["story", { name: "Order" }],
    ["story", { name: "Ship", storyId: '["shop","ship"]' }],
    ["slice", { slice: "Place" }],
    ["screen", { slice: "Place" }],
    ["processor", { slice: "Ship" }],
    ["command", { slice: "Place", name: "DoPlace" }],
    ["query", { slice: "Place", name: "PlaceView" }],
    ["gwt", { slice: "Place", name: "Place works" }],
    ["event", { name: "PlaceDone" }]
  ]));
});
