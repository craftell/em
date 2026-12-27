import YAML, { YAMLError } from "yaml";

export class ModelSourceError extends Error {
  readonly sourcePath: string;
  readonly line?: number;
  readonly column?: number;

  constructor(sourcePath: string, detail: string, position?: { line: number; col: number }) {
    super(`${sourcePath}: ${detail}`);
    this.name = "ModelSourceError";
    this.sourcePath = sourcePath;
    this.line = position?.line;
    this.column = position?.col;
  }
}

export function parseYamlSource(sourcePath: string, content: string, options?: { mapAsMap: boolean }): unknown {
  try {
    return YAML.parse(content, options);
  } catch (error) {
    if (error instanceof YAMLError) throw new ModelSourceError(sourcePath, error.message, error.linePos?.[0]);
    throw error;
  }
}
