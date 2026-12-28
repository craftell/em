// Generated emviz projects for the comparison tests: each history is one project folder.
import fc from "fast-check";

/** The last two are never in the Event Registry. */
const EVENTS = ["OrderPlaced", "ShipmentRequested", "PageViewed", "Cart", "PaymentTaken", "HTTPSent", "Unregistered", "Unknown"] as const;
const REGISTERED = 6;

const PLACES = ["features", "nested", "outside", "hidden"] as const;
const FIELDS = ["written", "blank", "absent"] as const;
const REFERENCES = ["own", "missing", "twice"] as const;
const FEATURES_DIRS = ["default", ".", "app/(shop)", "app/[locale]", "build/features", "packages/shop/features"] as const;
const EXTENSIONS = [".slice.yaml", ".slice.yml", ".slice"] as const;
const COPIES = ["none", "node_modules/pkg", "dist", "build"] as const;

export type SliceInput = {
  place: typeof PLACES[number];
  listed: boolean;
  title: "own" | "Shared";
  screen: "user" | "system";
  actors: "none" | "known" | "unknown" | "twice";
  reads: typeof REFERENCES[number];
  executes: typeof REFERENCES[number];
  commands: "one" | "none" | "shared name" | "twice";
  queries: "one" | "none" | "shared name" | "twice";
  produces: typeof EVENTS[number];
  consumes: typeof EVENTS[number];
  fields: typeof FIELDS[number];
  gwt: "none" | "valid" | "bad type" | "no name";
  status: "none" | "known" | "unknown";
};

export type ProjectInput = {
  featuresDir: typeof FEATURES_DIRS[number];
  extension: typeof EXTENSIONS[number];
  /** Where generated output holds a copy of a Slice file. */
  copies: typeof COPIES[number];
  /** The Stories are in one Story file, or in one Feature file. */
  stories: "Story file" | "Feature file";
  /** An entry in the Story that is not a Slice file. */
  badEntry: "none" | "missing" | "folder";
  /** Whether `emviz sync` ran, and whether a Slice changed its name after that. */
  graph: "none" | "synced" | "changed after sync";
  /** 14 more listed Slices, which takes a Story over the 15 that check S4 allows. */
  longStory: boolean;
  events: number;
  eventFields: typeof FIELDS[number];
  eventsFile: "default" | "./event-model/events.yaml";
  /** The Event Registry says it is another kind of document. */
  eventsKind: "absent" | "wrong";
  storiesDir: "default" | "docs/(stories)" | "build/stories";
  slices: Array<SliceInput>;
};

const sliceInput = fc.record<SliceInput>({
  place: fc.constantFrom(...PLACES),
  listed: fc.boolean(),
  title: fc.constantFrom("own", "Shared"),
  screen: fc.constantFrom("user", "system"),
  actors: fc.constantFrom("none", "known", "unknown", "twice"),
  reads: fc.constantFrom(...REFERENCES),
  executes: fc.constantFrom(...REFERENCES),
  commands: fc.constantFrom("one", "none", "shared name", "twice"),
  queries: fc.constantFrom("one", "none", "shared name", "twice"),
  produces: fc.constantFrom(...EVENTS),
  consumes: fc.constantFrom(...EVENTS),
  fields: fc.constantFrom(...FIELDS),
  gwt: fc.constantFrom("none", "valid", "bad type", "no name"),
  status: fc.constantFrom("none", "known", "unknown")
});

export const projects = (
  badEntries: ReadonlyArray<ProjectInput["badEntry"]>, graphs: ReadonlyArray<ProjectInput["graph"]> = ["none", "synced", "changed after sync"]
): fc.Arbitrary<ProjectInput> => fc.record<ProjectInput>({
  featuresDir: fc.constantFrom(...FEATURES_DIRS),
  extension: fc.constantFrom(...EXTENSIONS),
  copies: fc.constantFrom(...COPIES),
  stories: fc.constantFrom("Story file", "Feature file"),
  badEntry: fc.constantFrom(...badEntries),
  graph: fc.constantFrom(...graphs),
  longStory: fc.boolean(),
  events: fc.integer({ min: 0, max: REGISTERED }),
  eventFields: fc.constantFrom(...FIELDS),
  eventsFile: fc.constantFrom("default", "./event-model/events.yaml"),
  eventsKind: fc.constantFrom("absent", "wrong"),
  storiesDir: fc.constantFrom("default", "docs/(stories)", "build/stories"),
  slices: fc.array(sliceInput, { minLength: 1, maxLength: 3 })
});

const plainSlice: SliceInput = {
  place: "features", listed: true, title: "own", screen: "user", actors: "none", reads: "own", executes: "own",
  commands: "one", queries: "one", produces: "OrderPlaced", consumes: "OrderPlaced", fields: "written", gwt: "none", status: "none"
};
/** A project with nothing unusual: default folders, one Slice in one Story, never synced. */
export const plainProject: ProjectInput = {
  featuresDir: "default", extension: ".slice.yaml", copies: "none", stories: "Story file", badEntry: "none", graph: "none",
  longStory: false, events: 1, eventFields: "written", eventsFile: "default", eventsKind: "absent", storiesDir: "default", slices: [plainSlice]
};

// ---------------------------------------------------------------------------------------------------------
// The plan: the files on disk, and what the author meant each one to be. It holds no expected result.

export type AuthoredSlice = { path: string; listed: boolean; generatedCopy: boolean; hidden: boolean };
export type ProjectPlan = {
  input: ProjectInput;
  /** "" is the project folder itself. */
  featuresDir: string;
  slices: Array<AuthoredSlice>;
  story: string;
  badEntries: Array<string>;
  files: Record<string, string>;
  /** Written after `emviz sync`. */
  changed: Record<string, string>;
};

const fieldsOf = (fields: typeof FIELDS[number]) => fields === "written" ? { fields: "id: uuid" } : fields === "blank" ? { fields: " " } : {};
const references = (kind: typeof REFERENCES[number], own: string) => kind === "own" ? [own] : kind === "twice" ? [own, own] : ["Missing"];

function sliceFile(input: SliceInput, index: number, title = input.title === "own" ? `Slice ${index}` : "Shared"): string {
  const command = input.commands === "shared name" ? "Save" : `Save${index}`;
  const query = input.queries === "shared name" ? "Orders" : `OrdersForScreen${index}`;
  const count = { one: 1, none: 0, "shared name": 1, twice: 2 };
  const example = { valid: { type: "event", name: "OrderPlaced" }, "bad type": { type: "oops", name: "OrderPlaced" }, "no name": { type: "command" } };
  // JSON is valid YAML.
  return JSON.stringify({
    slice: title,
    ...(input.status === "none" ? {} : { status: input.status === "known" ? "done" : "waiting" }),
    screen: {
      type: input.screen,
      actors: { none: [], known: ["buyer"], unknown: ["stranger"], twice: ["buyer", "buyer"] }[input.actors],
      reads: references(input.reads, query),
      executes: references(input.executes, command)
    },
    commands: Array.from({ length: count[input.commands] }, () => ({ name: command, ...fieldsOf(input.fields), produces: [input.produces] })),
    queries: Array.from({ length: count[input.queries] }, () => ({ name: query, ...fieldsOf(input.fields), from_events: [input.consumes] })),
    ...(input.gwt === "none" ? {} : { gwt: [{ name: "Example", given: [example[input.gwt]], when: [], then: [{ type: "event", name: "OrderPlaced" }] }] })
  });
}

export function planOf(input: ProjectInput): ProjectPlan {
  const featuresDir = { default: "src/features", ".": "" }[input.featuresDir as string] ?? input.featuresDir;
  const within = (file: string) => featuresDir ? `${featuresDir}/${file}` : file;
  const folder = { features: within(""), nested: within("order/place/"), outside: "lib/", hidden: within(".draft/") };
  const files: Record<string, string> = {};
  const slices: Array<AuthoredSlice> = [];
  const add = (slice: AuthoredSlice, content: string) => { slices.push(slice); files[slice.path] = content; };

  input.slices.forEach((slice, index) => add(
    { path: `${folder[slice.place]}s${index}${input.extension}`, listed: slice.listed, generatedCopy: false, hidden: slice.place === "hidden" },
    sliceFile(slice, index)));
  if (input.longStory) for (let index = 10; index < 24; index += 1) add(
    { path: within(`more/s${index}${input.extension}`), listed: true, generatedCopy: false, hidden: false }, sliceFile(plainSlice, index));
  if (input.copies !== "none") add(
    { path: `${input.copies}/copy${input.extension}`, listed: false, generatedCopy: true, hidden: false }, sliceFile(plainSlice, 30));

  const badEntries = input.badEntry === "none" ? [] : [input.badEntry === "missing" ? `docs/gone${input.extension}` : "docs/notes"];
  if (input.badEntry === "folder") files["docs/notes/readme.md"] = "Notes\n";
  const entries = [...slices.filter((slice) => slice.listed).map((slice) => slice.path), ...badEntries];
  if (input.stories === "Story file") files[`${input.storiesDir === "default" ? "event-model/stories" : input.storiesDir}/order.yaml`] = JSON.stringify({ name: "Order", slices: entries });
  else files[within("shop.feature.yaml")] = JSON.stringify({
    kind: "feature", schema_version: 1, id: "shop", name: "Shop", stories: [{ id: "order", name: "Order", slices: entries }], timelines: []
  });

  const paths = {
    ...(input.featuresDir === "default" ? {} : { features_dir: input.featuresDir }),
    ...(input.extension === ".slice.yaml" ? {} : { slice_extension: input.extension }),
    ...(input.eventsFile === "default" ? {} : { events_file: input.eventsFile }),
    ...(input.storiesDir === "default" ? {} : { stories_dir: input.storiesDir })
  };
  files[".event-modeling/config.yaml"] = JSON.stringify({ language: "en", paths });
  files["event-model/events.yaml"] = JSON.stringify({
    ...(input.eventsKind === "wrong" ? { kind: "story" } : {}),
    events: Object.fromEntries(EVENTS.slice(0, input.events).map((name) => [name, { description: "Event", ...fieldsOf(input.eventFields) }]))
  });
  files["event-model/actors.yaml"] = JSON.stringify({ actors: { buyer: { name: "Buyer" } } });
  const changed = input.graph === "changed after sync" ? { [slices[0]!.path]: sliceFile(input.slices[0]!, 0, "Renamed") } : {};
  return { input, featuresDir, slices, story: "Order", badEntries, files, changed };
}
