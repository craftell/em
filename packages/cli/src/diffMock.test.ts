// Intent: the user's ask that no private Mock value reaches the viewer of `emviz diff`, whichever version or field repeats it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, expect, it } from "vitest";

const entry = path.resolve(import.meta.dirname, "../dist/index.js");
const roots: string[] = [];
const servers: ChildProcess[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.kill();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** A checkout model whose every free text is `word`. Only the Slice of the Mock itself goes without it. */
function version(word: string, mock?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-diff-mock-"));
  roots.push(root);
  const text = JSON.stringify(word);
  const files = {
    ".event-modeling/config.yaml": `paths: { features_dir: event-model/features }\nslice_statuses: { ${text}: { counts_as: done } }\n`,
    ".event-modeling/graph.json": JSON.stringify({
      schemaVersion: 1, model: { id: word, name: word }, sources: { events: word, stories: [word], slices: [word] },
      nodes: { [word]: { type: "command", selector: { name: word } } }
    }),
    "event-model/actors.yaml": `actors: { shopper: { name: ${text}, color: "#123456" } }\n`,
    "event-model/events.yaml": `events:\n  ? ${text}\n  : { domain: ${text}, fields: ${text}, description: ${text}, field_sources: { total: [${text}] } }\n`,
    "event-model/stories/checkout.yaml": `name: ${text}\ndescription: ${text}\nslices: [event-model/features/pay.slice.yaml, event-model/features/cart.slice.yaml]\n`,
    "event-model/features/cart.slice.yaml": `slice: Cart\nscreen:\n  type: user\n  name: Cart\n${mock ? `  mock: ${JSON.stringify(mock)}\n` : ""}`,
    "event-model/features/pay.slice.yaml": `# ${word}
slice: ${text}
status: ${text}
screen: { type: system, name: ${text}, url: ${text}, actors: [${text}], reads: [${text}], executes: [${text}, Unmatched ${word}], external_io: [{ direction: out, system: ${text}, signal: ${text} }] }
queries: [{ name: ${text}, fields: ${text}, notes: ${text}, from_events: [${text}], field_sources: { ${text}: [${text}] } }]
commands: [{ name: ${text}, fields: ${text}, notes: ${text}, produces: [${text}] }]
gwt: [{ name: ${text}, description: ${text}, given: [{ name: ${text}, type: ${text}, fields: ${text} }], when: [], then: [] }]
`,
    "event-model/features/checkout.feature.yaml": `kind: feature
id: checkout
schema_version: 1
name: ${text}
stories: [{ id: pay, name: ${text}, description: ${text}, slices: [event-model/features/pay.slice.yaml] }]
timelines: [{ id: main, name: ${text}, steps: [{ id: paid, story: pay, slice: event-model/features/pay.slice.yaml, screen_state: { id: paid, name: ${text}, values: { ${text}: ${text} } } }] }]
`
  };
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

async function responses(from: string, to: string) {
  const server = spawn(process.execPath, [entry, "diff", "--from", from, "--to", to], { stdio: ["ignore", "pipe", "pipe"] });
  servers.push(server);
  const url = await new Promise<string>((resolve, reject) => {
    let printed = "";
    const read = (chunk: Buffer) => {
      printed += chunk;
      const ready = /Local:\s+(\S+)/.exec(printed);
      if (ready) resolve(ready[1]!);
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("exit", () => reject(new Error(printed)));
  });
  return Promise.all(["model", "diff", "validation"].map(async (route) => {
    const response = await fetch(new URL("/api/" + route, url));
    expect(response.status).toBe(200);
    return response.text();
  }));
}

const address = (key: string) => `https://mocks.example/checkout.png?signature=${key}`;
const local = (key: string) => `/home/shopper/${key}/checkout.png`;

it.each([
  ["a signed address", "the old version", address("old"), undefined],
  ["a signed address", "the new version", undefined, address("new")],
  ["a signed address", "both versions", address("old"), address("new")],
  ["an absolute path", "the old version", local("old"), undefined],
  ["an absolute path", "the new version", undefined, local("new")],
  ["an absolute path", "both versions", local("old"), local("new")],
  ["a value inside a longer one", "both versions", address("old"), address("old") + "&size=2"]
])("sends no private Mock value: %s in the Mock of %s", async (_, __, before, after) => {
  const values = [before, after].filter((value) => value !== undefined);
  const word = values.join(" then ");
  const [model, diff, validation] = await responses(version("Old " + word, before), version("New " + word, after));
  for (const text of [model, diff, validation]) {
    for (const value of [...values, "&size=2"]) expect(text).not.toContain(value);
  }
  expect(model).toContain("New <hidden>");
  expect(diff).toContain("Old <hidden>");
  expect(validation).toContain("New <hidden>");
}, 20000);

// Intent: review of this change, a value that only the business map keeps private is hidden in both versions of it.
it.each([
  ["the old version", "relative"],
  ["the new version", "relative"],
  ["the old version", "absolute"],
  ["the new version", "absolute"]
])("hides a private Mock value of the business map of %s, the model folder given as a %s path", async (side, folder) => {
  const value = local("map");
  const withMap = (word: string) => {
    const root = version(word);
    if (folder === "absolute") {
      const config = path.join(root, ".event-modeling/config.yaml");
      const paths = `paths: { event_model_dir: ${JSON.stringify(path.join(root, "event-model"))}, features_dir: event-model/features }`;
      fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("paths: { features_dir: event-model/features }", paths));
    }
    // An unknown feature named like the Mock puts the value into a finding, which the comparison lists.
    fs.writeFileSync(path.join(root, "event-model/business-map.yaml"),
      `kind: business-map\nschema_version: 1\nscreen: { mock: ${value} }\nfeatures:\n  - feature: ${value}\n`);
    return root;
  };
  const [from, to] = side === "the old version" ? [withMap("Old"), version("New")] : [version("Old"), withMap("New")];
  const [model, diff, validation] = await responses(from, to);

  expect(model + diff + validation).not.toContain(value);
  expect(diff).toContain('lists unknown feature \\"<hidden>\\"');
});
