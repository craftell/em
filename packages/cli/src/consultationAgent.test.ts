import { describe, expect, it } from "vitest";
import { parseScenarioAnswer } from "./consultationAgent.js";

describe("scenario Agent answer size", () => {
  it("rejects a Japanese answer whose UTF-8 size exceeds the Agent response limit", () => {
    const answer = JSON.stringify({ kind: "reply", text: "確認".repeat(5500) });
    expect(answer.length).toBeLessThan(16384);
    expect(Buffer.byteLength(answer, "utf8")).toBeGreaterThan(32768);
    expect(parseScenarioAnswer(answer)).toBeNull();
  });

  it("bounds Japanese and ASCII replies around the 16384-byte limit", () => {
    for (const count of [0, 1, 200, 5450, 5451, 5452, 5453, 5454]) {
      for (const suffix of ["", "a", "ab", "abc"]) {
        const text = "あ".repeat(count) + suffix;
        const expected = 26 + count * 3 + suffix.length <= 16384 ? { kind: "reply", text } : null;
        expect(parseScenarioAnswer(JSON.stringify({ kind: "reply", text }))).toEqual(expected);
      }
    }
    expect(parseScenarioAnswer('{"kind":"reply"')).toBeNull();
  });
});
