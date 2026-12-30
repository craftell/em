// Intent: HTML saved from an imported model holds no private Mock value, as in HTML saved from serve, and keeps
// everything else that the person wrote.
import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { describe, expect, it } from "vitest";
import { withoutPrivateMocks } from "./standalone";

const signedUrl = "https://design.example/cart.png?signature=made-up";

function saved(slice: string) {
  const project = loadEventModelProjectFromFiles([
    { path: "event-model/events.yaml", content: "events: {}\n" },
    { path: "src/features/cart.slice.yaml", content: slice }
  ]);
  const before = structuredClone(project);
  const result = withoutPrivateMocks(project);
  expect(project).toEqual(before);
  return { project, result, html: JSON.stringify(result), source: result.slices[0]!.raw! };
}

const cart = (mock: string, { type = "user", rest = "" } = {}) => `# Agreed with design
slice: Cart

screen:
  type: ${type}
  name: Cart
  mock: ${mock}
${rest}`;

describe("The project in saved HTML", () => {
  it.each([
    ["a signed URL", signedUrl, signedUrl],
    ["a URL with a password", "https://me:made-up@design.example/cart.png", "made-up"],
    ["an http URL", "http://design.example/cart.png?signature=made-up", "made-up"],
    ["an absolute path", "/srv/design/cart.png", "/srv/design"],
    ["a Windows path", "'C:\\design\\cart.png'", "design\\\\cart"],
    ["a list", `[${signedUrl}]`, signedUrl],
    ["a map", `{ url: ${signedUrl} }`, signedUrl]
  ])("hides %s and keeps the other lines", (_kind, mock, secret) => {
    const { project, html, source } = saved(cart(mock));
    expect(JSON.stringify(project)).toContain(secret);
    expect(html).not.toContain(secret);
    expect(source).toBe(cart("<hidden>"));
  });

  it("hides a URL on a system screen", () => {
    expect(saved(cart(signedUrl, { type: "system" })).html).not.toContain(signedUrl);
  });

  it("hides an earlier URL left in a comment beside a private Mock, and keeps other comments", () => {
    const { source } = saved(cart(signedUrl, { rest: `  # was https://design.example/old.png?signature=older\n  # Shown after login\n` }));
    expect(source).toBe(cart("<hidden>", { rest: "  # <hidden>\n  # Shown after login\n" }));
  });

  it("keeps a URL that the person also wrote in another field", () => {
    const { result, source } = saved(cart(signedUrl, { rest: `notes: See ${signedUrl}\n` }));
    expect(source).toContain(`notes: See ${signedUrl}\n`);
    expect(source).not.toContain("mock:");
    expect(result.slices[0]!.screen!.mock).toBeUndefined();
  });

  it("shows none of a Slice file that repeats an absolute Mock path", () => {
    expect(saved(cart("/srv/design/cart.png", { rest: "notes: See /srv/design/cart.png\n" })).source).toBe("# <hidden>");
  });

  it.each(["cart.png", "https-notes/cart.png"])("changes nothing for the relative Mock %s", (mock) => {
    const { project, result } = saved(cart(mock, { rest: `  url: https://design.example/cart\n  # See https://design.example/cart\n` }));
    expect(result).toEqual(project);
  });
});
