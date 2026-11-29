import { describe, expect, it } from "vitest";
import { loadEventModelProjectFromFiles, ModelSourceError } from "./browser.js";

const files = (slice: string) => [
  { path: ".event-modeling/config.yaml", content: "paths:\n  event_model_dir: event-model\n  features_dir: event-model/features\n" },
  { path: "event-model/events.yaml", content: "events:\n  UserRegistered:\n    fields: id\n" },
  { path: "event-model/features/signup/register.slice.yaml", content: slice }
];

describe("YAML source errors", () => {
  it("names the file, line, and column of a broken slice", () => {
    let thrown: unknown;
    try {
      loadEventModelProjectFromFiles(files("slice: Register\ncommands:\n  - name: Register\n    produces: [UserRegistered\n"));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ModelSourceError);
    const error = thrown as ModelSourceError;
    expect(error.sourcePath).toBe("event-model/features/signup/register.slice.yaml");
    expect(error.line).toBeGreaterThan(1);
    expect(error.column).toBeGreaterThan(0);
    expect(error.message.startsWith("event-model/features/signup/register.slice.yaml: ")).toBe(true);
  });

  it("loads valid YAML unchanged", () => {
    const project = loadEventModelProjectFromFiles(files("slice: Register\ncommands:\n  - name: Register\n    produces: [UserRegistered]\n"));
    expect(project.slices.map((slice) => slice.title)).toEqual(["Register"]);
  });
});
