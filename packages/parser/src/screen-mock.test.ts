import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { loadEventModelProject } from "./index.js";
import { loadEventModelProjectFromFiles } from "./browser.js";

const slicePath = "event-model/features/checkout.slice.yaml";

function parseBoth(screen: Record<string, unknown>) {
  const files = [
    { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
    { path: "event-model/events.yaml", content: "events: {}\n" },
    { path: slicePath, content: YAML.stringify({ slice: "Checkout", screen }) }
  ];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-mock-"));
  try {
    for (const file of files) {
      const target = path.join(root, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
    return [loadEventModelProjectFromFiles(files), loadEventModelProject(root)];
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("approved screen mock declaration", () => {
  it.each(["checkout.svg", "checkout.png", "desktop/checkout.jpeg", "checkout.jpg"])('preserves a user screen mock %s', (mock) => {
    for (const project of parseBoth({ type: "user", name: "Checkout", url: "https://example.com/checkout", mock })) {
      expect(project.slices[0].screen.mock).toBe(mock);
      expect(project.slices[0].screen.url).toBe("https://example.com/checkout");
      expect(project.modelIssues).toEqual([]);
      expect(project.nodes.find((node) => node.type === "screen")).not.toHaveProperty("mock");
    }
  });

  it.each(["https://example.com/checkout.png", "https://cdn.example.com/render?id=1&format=png"])("preserves a public https mock %s", (mock) => {
    for (const project of parseBoth({ type: "user", name: "Checkout", mock })) {
      expect(project.slices[0].screen.mock).toBe(mock);
      expect(project.modelIssues).toEqual([]);
    }
  });

  it("leaves screens without a mock unchanged", () => {
    for (const project of parseBoth({ name: "Checkout" })) {
      expect(project.slices[0].screen).not.toHaveProperty("mock");
      expect(project.modelIssues).toEqual([]);
    }
  });

  it.each([null, 4, "", "/checkout.svg", "../checkout.svg", "a/../checkout.svg", "a//checkout.svg", "./checkout.svg", "a\\checkout.svg", "http://example.com/x.svg", "https://user:secret@example.com/x.svg", "https://example.com:8443/x.svg", "https://example.com/x.svg#part", "https://example.com/a b.svg", "https:example.com/x.svg", "//example.com/x.svg", "checkout%2esvg", "checkout.svg?x", "CON.svg", "a./checkout.svg", "checkout.html"])("rejects an invalid mock declaration %j", (mock) => {
    for (const project of parseBoth({ type: "user", name: "Checkout", mock })) {
      expect(project.slices[0].screen).not.toHaveProperty("mock");
      expect(project.modelIssues).toEqual([expect.objectContaining({ check: "L12", path: slicePath })]);
    }
  });

  it("rejects a Processor mock declaration", () => {
    for (const project of parseBoth({ type: "system", name: "Processor", mock: "checkout.svg" })) {
      expect(project.slices[0].screen).not.toHaveProperty("mock");
      expect(project.modelIssues).toEqual([expect.objectContaining({ check: "L12", message: expect.stringContaining("user screens") })]);
    }
  });
});
