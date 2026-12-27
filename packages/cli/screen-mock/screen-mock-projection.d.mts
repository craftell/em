export function projectPrivateMockYaml(content: string, allowAbsolute?: boolean):
  | { kind: "model"; modelText: string; privateReference?: string }
  | { kind: "blocked"; reason: string; position?: { line: number; col: number } };
