import { describe, expect, it } from "vitest";
import { formatSceneReference } from "./sceneReference";

describe("scenario consultation scene labels", () => {
  it("shows the timeline and scene for a valid occurrence and names All stories", () => {
    expect(formatSceneReference('["cart","shopping","second"]')).toBe("shopping · second");
    expect(formatSceneReference(null)).toBe("All stories");
  });

  it("keeps a damaged saved scene reference from breaking the consultation panel", () => {
    expect(formatSceneReference('["cart","shopping"')).toBe("Unknown scene");
    expect(formatSceneReference('{"timeline":"shopping"}')).toBe("Unknown scene");
    expect(formatSceneReference('["cart","shopping",null]')).toBe("Unknown scene");
  });
});
