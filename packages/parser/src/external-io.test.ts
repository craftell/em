import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEventModelProject } from "./index.js";
import { loadEventModelProjectFromFiles } from "./browser.js";

const slicePath = "event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml";
const source = fs.readFileSync(path.resolve("../../", slicePath), "utf8");
const config = "paths:\n  features_dir: event-model/features\n";

function parseBoth(content: string) {
  const files = [
    { path: ".event-modeling/config.yaml", content: config },
    { path: "event-model/events.yaml", content: "events: {}\n" },
    { path: slicePath, content }
  ];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-external-"));
  try {
    for (const file of files) {
      const target = path.join(root, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
    return [loadEventModelProject(root), loadEventModelProjectFromFiles(files)];
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function declare(lines: string): string {
  return source.replace("  name: Welcome Email Processor\n", `  name: Welcome Email Processor\n${lines}`);
}

describe("explicit external I/O (approved Canvas lane design)", () => {
  it("loads the declared output equally in Node and Browser without adding graph nodes or edges", () => {
    const output = { direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" };
    const input = { direction: "in", system: "mail-provider", signal: "DeliveryStatusReceived" };
    const declared = declare("  external_io:\n    - direction: out\n      system: mail-provider\n      signal: SendWelcomeEmailRequest\n    - direction: in\n      system: mail-provider\n      signal: DeliveryStatusReceived\n");
    const originals = parseBoth(source);
    for (const [index, project] of parseBoth(declared).entries()) {
      expect(project.slices[0].screen.externalIO).toEqual([output, input]);
      expect(project.modelIssues).toEqual([]);
      expect(project.nodes.map(({ id }) => id)).toEqual(originals[index].nodes.map(({ id }) => id));
      expect(project.edges).toEqual(originals[index].edges);
    }
  });

  it("leaves the existing Processor without external declarations", () => {
    for (const project of parseBoth(source)) {
      expect(project.slices[0].screen.externalIO).toBeUndefined();
      expect(project.modelIssues).toEqual([]);
    }
  });

  it.each([
    ["  external_io: wrong\n", "must be an array"],
    ["  external_io:\n    - direction: in\n      system: ' '\n      signal: GPSLocationUpdated\n", "requires direction"],
    ["  external_io:\n    - direction: in\n      system: gps-provider\n      signal: ''\n", "requires direction"],
    ["  external_io:\n    - not-a-mapping\n", "must be a mapping"]
  ])("rejects invalid declarations in both parsers", (lines, message) => {
    for (const project of parseBoth(declare(lines))) {
      expect(project.slices[0].screen.externalIO).toBeUndefined();
      expect(project.modelIssues).toEqual([expect.objectContaining({ check: "L11", path: slicePath, message: expect.stringContaining(message) })]);
    }
  });

  it("rejects external declarations on a user screen", () => {
    const declared = declare("  external_io:\n    - direction: in\n      system: gps-provider\n      signal: GPSLocationUpdated\n").replace("  type: system", "  type: user");
    for (const project of parseBoth(declared)) {
      expect(project.slices[0].screen.externalIO).toBeUndefined();
      expect(project.modelIssues).toEqual([expect.objectContaining({ check: "L11", path: slicePath, message: expect.stringContaining("only supported on system") })]);
    }
  });

  it("reports invalid and duplicate declarations without projecting them", () => {
    const declared = declare("  external_io:\n    - direction: out\n      system: mail-provider\n      signal: SendWelcomeEmailRequest\n    - direction: sideways\n      system: mail-provider\n      signal: SendWelcomeEmailRequest\n    - direction: out\n      system: mail-provider\n      signal: SendWelcomeEmailRequest\n");
    for (const project of parseBoth(declared)) {
      expect(project.slices[0].screen.externalIO).toEqual([{ direction: "out", system: "mail-provider", signal: "SendWelcomeEmailRequest" }]);
      expect(project.modelIssues?.map((issue) => [issue.check, issue.path, issue.message])).toEqual([
        ["L11", slicePath, expect.stringContaining("external_io[1]")],
        ["L11", slicePath, expect.stringContaining("external_io[2]")]
      ]);
    }
  });
});
