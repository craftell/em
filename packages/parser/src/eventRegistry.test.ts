import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProject } from "./index.js";
import { loadEventModelProjectFromFiles } from "./browser.js";

const root = new URL("../../..", import.meta.url).pathname;
const registryPath = "event-model/events.yaml";
const registry = fs.readFileSync(path.join(root, registryPath), "utf8");

function withDomain(value: string): string {
  return registry.replace("  PaymentCollected:\n", `  PaymentCollected:\n    domain: ${value}\n`);
}

describe("Event Registry domains", () => {
  it("shares the explicit domain between filesystem and browser parsers without changing the graph", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-registry-"));
    try {
      fs.cpSync(path.join(root, "event-model"), path.join(dir, "event-model"), { recursive: true });
      fs.cpSync(path.join(root, ".event-modeling"), path.join(dir, ".event-modeling"), { recursive: true });
      const original = loadEventModelProject(dir);
      const updated = withDomain("payments");
      expect(updated).not.toBe(registry);
      fs.writeFileSync(path.join(dir, registryPath), updated);
      const disk = loadEventModelProject(dir);
      const browser = loadEventModelProjectFromFiles([{ path: registryPath, content: updated }]);
      expect(disk.events.find((event) => event.name === "PaymentCollected")?.domain).toBe("payments");
      expect(browser.events.find((event) => event.name === "PaymentCollected")?.domain).toBe("payments");
      expect(disk.nodes).toEqual(original.nodes);
      expect(disk.edges).toEqual(original.edges);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads the optional domain in the legacy root-level registry", () => {
    const content = withDomain("payments").split("\n").slice(1).map((line) => line.startsWith("  ") ? line.slice(2) : line).join("\n");
    const project = loadEventModelProjectFromFiles([{ path: registryPath, content }]);
    expect(project.events.find((event) => event.name === "PaymentCollected")?.domain).toBe("payments");
    expect(project.modelIssues).toEqual([]);
  });

  it.each([
    ["null", false], ["\"\"", false], ["42", true], ["[payments]", true], ["{name: payments}", true], ['" payments "', true]
  ])("leaves %s unassigned and diagnoses invalid values", (value, invalid) => {
    const project = loadEventModelProjectFromFiles([{ path: registryPath, content: withDomain(value) }]);
    expect(project.events.find((event) => event.name === "PaymentCollected")?.domain).toBeUndefined();
    expect(project.modelIssues?.some((issue) => issue.message.includes('Event "PaymentCollected" domain'))).toBe(invalid);
  });
});
