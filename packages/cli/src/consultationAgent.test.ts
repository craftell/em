import { describe, expect, it } from "vitest";
import { parseScenarioAnswer, scenarioAgentInput } from "./consultationAgent.js";

it("sends only the immediately preceding clarification exchange with a short answer", () => {
  const example = { name: "Remove one of two lines", scene: { occurrenceId: '["cart","shopping","second"]' }, items: [] };
  const previous = { question: "Remove one of the cart lines.", clarification: "Which line should be removed?" };
  const payload = (input: string) => JSON.parse(input.slice(input.lastIndexOf("\n\n") + 2)) as Record<string, unknown>;
  expect(payload(scenarioAgentInput("L2", example, previous))).toEqual({ question: "L2", example, previous });
  expect(payload(scenarioAgentInput("Explain why", example))).toEqual({ question: "Explain why", example });
});

it("rejects non-finite numbers before serializing the Agent answer", () => {
  expect(parseScenarioAnswer('{"kind":"proposal","changes":[{"after":1e400}]}')).toBeNull();
  expect(parseScenarioAnswer('{"kind":"proposal","changes":[{"after":null}]}')).toEqual({ kind: "proposal", changes: [{ after: null }] });
});

describe("scenario Agent answer size", () => {
  it("rejects a Japanese answer whose UTF-8 size exceeds the Agent response limit", () => {
    const answer = JSON.stringify({ kind: "reply", text: "確認".repeat(5500) });
    expect(answer.length).toBeLessThan(16384);
    expect(Buffer.byteLength(answer, "utf8")).toBeGreaterThan(32768);
    expect(parseScenarioAnswer(answer)).toBeNull();
  });

  it("bounds Japanese and ASCII replies around the 16384-byte limit", () => {
    for (let count = 0; count <= 5454; count++) {
      for (const suffix of ["", "a", "ab", "abc"]) {
        const text = "あ".repeat(count) + suffix;
        const expected = 26 + count * 3 + suffix.length <= 16384 ? { kind: "reply", text } : null;
        expect(parseScenarioAnswer(JSON.stringify({ kind: "reply", text }))).toEqual(expected);
      }
    }
    expect(parseScenarioAnswer('{"kind":"reply"')).toBeNull();
  });
});
