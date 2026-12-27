export function projectPrivateMockYaml(content: string):
  | { kind: "model"; modelText: string; privateReference?: string }
  | { kind: "blocked"; reason: string };
