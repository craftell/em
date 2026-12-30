export function privateMockValues(content: string): Set<string>;
export function maskPrivateMockText(content: string, values?: ReadonlySet<string>): { text?: string; hidden: boolean };
export function projectPrivateMockYaml(content: string, allowAbsolute?: boolean):
  | { kind: "model"; modelText: string; privateReference?: string }
  | { kind: "blocked"; reason: "unsupported-mock" }
  | { kind: "blocked"; reason: "invalid-yaml"; cause: string; position?: { line: number; col: number } };
