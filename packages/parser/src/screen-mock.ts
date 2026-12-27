import { isMockUrl } from "./screen-mock-view.js";
import type { ModelIssue, ScreenModel } from "./types.js";

export function parseScreenMock(raw: unknown, path = ""): {
  mock: Pick<ScreenModel, "mock">;
  issues: ModelIssue[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, "mock")) return { mock: {}, issues: [] };
  const screen = raw as Record<string, unknown>;
  const value = screen.mock;
  const valid = isMockUrl(value) || typeof value === "string" &&
    !/[\\:%?#\u0000-\u001f\u007f]/u.test(value) &&
    /\.(?:png|jpe?g|svg)$/i.test(value) &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== ".." &&
      !/[ .]$/u.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
  if (screen.type !== "system" && valid) return { mock: { mock: value }, issues: [] };
  const message = screen.type === "system"
    ? "screen.mock is only supported on user screens."
    : "screen.mock must be a relative PNG, JPEG, or SVG path without ambiguous or parent path segments, or an https URL without credentials, port, or fragment.";
  return { mock: {}, issues: [{ check: "L12", path, message }] };
}
