import { loadEventModelProject } from "@emviz/parser";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { searchNodes } from "./searchNodes";

// Slice search must reach exact matches even behind a full page of related nodes.
it("keeps every match and ranks the exact Slice first at every insertion point", () => {
  const { nodes } = loadEventModelProject(resolve("../.."));
  const slice = nodes.find((node) => node.type === "slice" && node.label === "View Customer Home")!;
  const rest = nodes.filter((node) => node !== slice).map((node) =>
    node.type === "screen" && node.sourcePath === slice.sourcePath ? { ...node, label: slice.label } : node);
  const related = rest.filter((node) => node.sourcePath === slice.sourcePath);
  expect(related.some((node) => node.label === slice.label)).toBe(true);
  for (let index = 0; index <= rest.length; index++) {
    const input = [...rest.slice(0, index), slice, ...rest.slice(index)];
    expect(searchNodes(input, "  VIEW CUSTOMER HOME ")[0]).toBe(slice);
    expect(searchNodes(input, slice.sourcePath!)).toEqual(input.filter((node) => node.sourcePath === slice.sourcePath));
    const matches = searchNodes(input, "slice");
    expect(matches.length).toBeGreaterThan(8);
    expect(matches).toEqual(input.filter((node) => node.sourcePath?.endsWith(".slice.yaml") || node.type === "slice"));
  }
});
