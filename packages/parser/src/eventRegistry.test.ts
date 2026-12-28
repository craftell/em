import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadEventModelProject } from "./index.js";
import { loadEventModelProjectFromChosenFiles, loadEventModelProjectFromFiles } from "./browser.js";
import type { EventModelProject } from "./types.js";

const root = new URL("../../..", import.meta.url).pathname;
const registryPath = "event-model/events.yaml";
const registry = fs.readFileSync(path.join(root, registryPath), "utf8");

function withDomain(value: string): string {
  return registry.replace("  PaymentCollected:\n", `  PaymentCollected:\n    domain: ${value}\n`);
}

// Intent (emviz 0.12.0): an Event may name its domain, a missing one stays unassigned, and an invalid one is diagnosed.
describe("Event Registry domains", () => {
  it("shares the explicit domain between filesystem and browser parsers and changes only that Event's node", () => {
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
      expect(disk.nodes).toEqual(original.nodes.map((node) => node.id === "evt_payment_collected" ? { ...node, domain: "payments" } : node));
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

// Intent: a model that has no Event yet, or whose Events were all deleted, shows no Event however it is opened.
// The spellings are every way YAML 1.2 writes a null, and the empty mapping.
describe("Event Registry with nothing under the events key", () => {
  const empty = ["", " # none yet", " null", " Null", " NULL", " ~", " {}"].flatMap((value) =>
    ["", "kind: events\nschema_version: 1\n"].map((header) => `${header}events:${value}\n`));
  const eventsShown = (project: EventModelProject) => [
    ...project.events.map((event) => event.name),
    ...project.nodes.filter((node) => node.type === "event").map((node) => node.label)
  ];

  it.each(empty)("holds no Event: %j", (content) => {
    const slicePath = "src/features/catalog/browse-catalog.slice.yaml";
    const files = [
      { path: ".event-modeling/config.yaml", content: "language: en\n" },
      { path: registryPath, content },
      { path: slicePath, content: "slice: Browse catalog\nscreen:\n  type: user\n  name: Catalog\n" }
    ];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-empty-registry-"));
    try {
      for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(dir, file.path)), { recursive: true });
        fs.writeFileSync(path.join(dir, file.path), file.content);
      }
      const opened = {
        cli: loadEventModelProject(dir),
        folder: loadEventModelProjectFromFiles(files),
        files: loadEventModelProjectFromChosenFiles(files.map((file) => ({ ...file, path: path.basename(file.path) })))
      };
      for (const [route, project] of Object.entries(opened)) {
        expect({ route, events: eventsShown(project), slices: project.slices.map((slice) => slice.title) })
          .toEqual({ route, events: [], slices: ["Browse catalog"] });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
