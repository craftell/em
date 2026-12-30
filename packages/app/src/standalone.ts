import { isMockUrl } from "@emviz/parser/screen-mock-view";
import { maskPrivateMockText, projectPrivateMockYaml } from "../../cli/screen-mock/screen-mock-projection.mjs";
import type { CurrentMockTable, MockView } from "./screenMock";
import type { EventModelProject } from "./types";

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function standaloneMocks(view: MockView): CurrentMockTable | undefined {
  return view.kind === "current" ? view.mocks : undefined;
}

function savedYaml(raw: string): string {
  const { text } = maskPrivateMockText(raw);
  if (text !== undefined) return text;
  // Another field repeats the value. serve keeps a repeated URL as authored on purpose, without the file's comments.
  const projected = projectPrivateMockYaml(raw, false);
  return projected.kind === "model" ? projected.modelText : "# <hidden>";
}

/** An imported model never passed the CLI, which keeps private `screen.mock` values out of what serve and diff send. */
export function withoutPrivateMocks(project: EventModelProject): EventModelProject {
  const yaml = new Map(project.slices.map(({ raw }) => [raw, raw && savedYaml(raw)]));
  const masked = <T extends { raw?: string }>(item: T): T => yaml.has(item.raw) ? { ...item, raw: yaml.get(item.raw) } : item;
  return {
    ...project,
    slices: project.slices.map(masked).map((slice) => isMockUrl(slice.screen?.mock) ? { ...slice, screen: { ...slice.screen, mock: undefined } } : slice),
    nodes: project.nodes.map(masked)
  };
}
