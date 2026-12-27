import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { describe, expect, it } from "vitest";
import { diffEventModelProjects } from "./index.js";

// Intent (approved plan): adding or removing a name under produces, from_events, reads or
// executes never leaves the existing node that writes it unchanged, and changes no other node.
// Bounded check: every list holds any subset of two names; every before/after pair is diffed.
const LISTS = [
  { writer: "command:Save", names: ["First", "Second"] },
  { writer: "query:View", names: ["Third", "Fourth"] },
  { writer: "screen", names: ["View", "Other"] },
  { writer: "screen", names: ["Save", "Skip"] }
];
const STATES = 2 ** (LISTS.length * 2);

const listed = (state: number, list: number) => LISTS[list].names.filter((_, name) => state & (1 << (list * 2 + name)));

function project(state: number, screenType: "user" | "system") {
  const events = ["First", "Second", "Third", "Fourth"].map((name) => `  ${name}: {}\n`).join("");
  return loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: `events:\n${events}` },
    {
      path: "src/features/example.slice.yaml",
      content: [
        "slice: Example",
        "screen:",
        `  type: ${screenType}`,
        `  reads: [${listed(state, 2)}]`,
        `  executes: [${listed(state, 3)}]`,
        "queries:",
        "  - name: View",
        `    from_events: [${listed(state, 1)}]`,
        "  - name: Other",
        "commands:",
        "  - name: Save",
        `    produces: [${listed(state, 0)}]`,
        "  - name: Skip",
        ""
      ].join("\n")
    }
  ]);
}

describe("written connections in a diff", () => {
  it.each(["user", "system"] as const)("marks exactly the writers whose lists differ (%s screen)", (screenType) => {
    const states = Array.from({ length: STATES }, (_, state) => project(state, screenType));
    const writers = states[0].nodes.map((node) => [node.id, node.type === "screen" || node.type === "processor" ? "screen" : `${node.type}:${node.label}`]);
    expect(writers.map(([, writer]) => writer)).toEqual(expect.arrayContaining(LISTS.map((list) => list.writer)));
    const wrong: string[] = [];
    for (let before = 0; before < STATES; before += 1) {
      for (let after = 0; after < STATES; after += 1) {
        const { nodeStatus } = diffEventModelProjects(states[before], states[after]).diff;
        for (const [id, writer] of writers) {
          const differs = LISTS.some((list, index) => list.writer === writer && ((before ^ after) >> (index * 2)) % 4 !== 0);
          if (nodeStatus[id] !== (differs ? "changed" : "unchanged")) wrong.push(`${before}->${after} ${writer} ${nodeStatus[id]}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 240_000);
});
