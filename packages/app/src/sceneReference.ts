export function formatSceneReference(id: string | null): string {
  if (id === null) return "All stories";
  try {
    const parts: unknown = JSON.parse(id);
    if (Array.isArray(parts) && parts.length === 3 && parts.every((part) => typeof part === "string")) return parts.slice(1).join(" · ");
  } catch { return "Unknown scene"; }
  return "Unknown scene";
}
