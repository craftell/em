function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function parseFieldNames(fields?: string): string[] {
  if (!fields?.trim()) return [];

  return unique(
    fields
      .split(/\r?\n/)
      .map((line) => fieldNameFromLine(line))
      .filter((name): name is string => Boolean(name))
  );
}

function fieldNameFromLine(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;

  const withoutBullet = trimmed.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "").trim();
  const match = withoutBullet.match(/^`?([A-Za-z_][A-Za-z0-9_.-]*)`?(?=\s*(?::|-|=|\(|,|$))/);
  return match?.[1];
}
