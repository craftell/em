// Intent: the user's ask for a business order with branches, where an unknown feature, a cycle or a repeated id is
// reported by name, and a project without the file is unchanged.
import { describe, expect, it } from "vitest";
import { parseBusinessMap } from "./businessMap.js";

const feature = (id: string) => ({ id, name: id.toUpperCase() });
const read = (content: string, ids: string[]) => parseBusinessMap({ path: "event-model/business-map.yaml", content }, ids.map(feature), []);
const map = (entries: unknown[]) => JSON.stringify({ kind: "business-map", schema_version: 1, features: entries });
const messages = (content: string, ids: string[]) => read(content, ids).issues.map((issue) => issue.message);

describe("business map", () => {
  it("keeps the written order, the branch names and the features it leaves out", () => {
    const { businessMap, issues } = read(map([
      { feature: "checkout", after: ["onboarding"] },
      { feature: "onboarding" },
      { feature: "recovery", after: [{ feature: "checkout", condition: "Payment fails" }] }
    ]), ["admin", "checkout", "onboarding", "recovery"]);
    expect(issues).toEqual([]);
    expect(businessMap?.businesses.map((business) => [business.id, business.onMap, business.after])).toEqual([
      ["checkout", true, [{ feature: "onboarding" }]],
      ["onboarding", true, []],
      ["recovery", true, [{ feature: "checkout", condition: "Payment fails" }]],
      ["admin", false, []]
    ]);
  });

  it.each([
    ["an unknown feature", [{ feature: "ghost" }], 'Business map lists unknown feature "ghost".'],
    ["an unknown predecessor", [{ feature: "a", after: ["ghost"] }], 'Business map feature "a" follows unknown feature "ghost".'],
    ["a predecessor it does not list", [{ feature: "a", after: ["b"] }], 'Business map feature "a" follows "b", which the map does not list.'],
    ["a feature listed twice", [{ feature: "a" }, { feature: "a" }], 'Business map lists feature "a" more than once.'],
    ["a predecessor written twice", [{ feature: "b" }, { feature: "a", after: ["b", "b"] }], 'Business map feature "a" repeats predecessor "b".'],
    ["an empty condition", [{ feature: "b" }, { feature: "a", after: [{ feature: "b", condition: "" }] }], 'Business map feature "a" condition after "b" must be nonempty text.']
  ])("names %s and draws nothing", (_, entries, message) => {
    expect(messages(map(entries), ["a", "b"])).toEqual([message]);
    expect(read(map(entries), ["a", "b"]).businessMap).toBeUndefined();
  });

  it("refuses a file that is not a version 1 business map", () => {
    expect(messages("features: []", ["a"])).toEqual(['Business map requires kind "business-map" and schema_version 1.']);
  });

  // Every set of after links between four features, a feature following itself included.
  it("is accepted exactly when its links make no circle, and otherwise names a real one", () => {
    const ids = ["a", "b", "c", "d"];
    let refused = 0;
    for (let bits = 0; bits < 1 << 16; bits += 1) {
      const after = ids.map((_, to) => ids.filter((_, from) => bits & (1 << (to * 4 + from))));
      // A circle is left over once every feature with nothing left before it has been taken away.
      let left = ids;
      for (;;) {
        const next = left.filter((id) => after[ids.indexOf(id)].some((previous) => left.includes(previous)));
        if (next.length === left.length) break;
        left = next;
      }
      const result = read(map(ids.map((id, index) => ({ feature: id, after: after[index] }))), ids);
      if (!left.length) {
        expect(result.issues).toEqual([]);
        expect(result.businessMap).toBeDefined();
        continue;
      }
      refused += 1;
      expect(result.businessMap).toBeUndefined();
      expect(result.issues).toHaveLength(1);
      const circle = result.issues[0].message.match(/^Business map contains a cycle: (.+)\.$/)![1].split(" -> ");
      expect(circle.length).toBeGreaterThan(1);
      expect(circle.at(-1)).toBe(circle[0]);
      expect(new Set(circle).size).toBe(circle.length - 1);
      for (let step = 1; step < circle.length; step += 1) expect(after[ids.indexOf(circle[step])]).toContain(circle[step - 1]);
    }
    // 543 of the 65,536 are circle-free: the number of labelled directed acyclic graphs on four nodes.
    expect(refused).toBe(65536 - 543);
  }, 120_000);
});
