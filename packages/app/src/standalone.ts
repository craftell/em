import type { CurrentMockTable, MockView } from "./screenMock";

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function standaloneMocks(view: MockView): CurrentMockTable | undefined {
  return view.kind === "current" ? view.mocks : undefined;
}
