import { loadEventModelProjectFromFiles } from "@emviz/parser/browser";
import { expect, it } from "vitest";
import { diffEventModelProjects } from "./index.js";
import { MODEL_FIELDS } from "./modelFields.js";

const EVENTS = "event-model/events.yaml", ACTORS = "event-model/actors.yaml", CONFIG = ".event-modeling/config.yaml";
const ASK = "src/features/ask.slice.yaml", HINT = "src/features/hint.slice.yaml", SEND = "src/features/send.slice.yaml";
const TODAY = "src/features/today.feature.yaml", LATER = "src/features/later.feature.yaml";
const MAP = "event-model/business-map.yaml";

const files: Record<string, string> = {
  [MAP]: `kind: business-map
schema_version: 1
features:
  - feature: today
  - feature: later
    after:
      - { feature: today, condition: Tomorrow }
`,
  [CONFIG]: "slice_statuses:\n  todo: { counts_as: not_started }\n  done: { counts_as: done }\n",
  [EVENTS]: "events:\n  AnswerStarted:\n    domain: study\n    fields: \"runId: uuid\\nprovider: string\"\n    field_sources: { runId: generated, provider: [StartRun.provider, StartRun] }\n    description: a run started\n  HintRevealed:\n    fields: \"cardId: uuid\\nlevel: int\"\n",
  [ACTORS]: "actors:\n  child: { name: Child, color: \"#112233\" }\n  parent: { name: Parent }\n",
  [ASK]: `slice: Ask question
status: todo
screen:
  type: user
  name: Question
  url: https://example.test/question
  actors: [child, parent]
  executes: [StartRun, CancelRun]
  reads: [Answer, History]
commands:
  - { name: StartRun, fields: "provider: string", notes: count first, produces: [AnswerStarted] }
  - { name: CancelRun }
queries:
  - { name: Answer, fields: "answer: string", notes: poll, from_events: [AnswerStarted], field_sources: { answer: [AnswerStarted.runId, AnswerStarted], level: [AnswerStarted] } }
  - { name: History }
gwt:
  - name: Daily limit
    description: up to 30
    given: [{ type: event, name: AnswerStarted, fields: "count: 30" }, { type: event, name: HintRevealed }]
    when: [{ type: command, name: StartRun }]
    then: [{ type: error, name: TooMany }]
  - name: First run
`,
  [HINT]: "slice: Reveal hint\nstatus: done\nscreen:\n  executes: [RevealHint]\ncommands:\n  - { name: RevealHint, produces: [HintRevealed] }\n",
  [SEND]: "slice: Send summary\nscreen:\n  type: system\n  external_io: [{ direction: out, system: mail, signal: Summary }]\n",
  [TODAY]: `kind: feature
schema_version: 1
id: today
name: Today
stories:
  - { id: problem, name: Work on a problem, description: Remember the version, slices: [${ASK}, ${HINT}] }
  - { id: summary, name: Summary, slices: [${SEND}] }
timelines:
  - id: main
    name: Problem to answer
    steps:
      - { id: ask, story: problem, slice: ${ASK}, screen_state: { id: asking, name: Asking, values: { open: true } } }
      - id: hint
        story: problem
        slice: ${HINT}
        after: [ask]
        examples: []
        event_values: { HintRevealed: { level: 2 } }
        value_sources:
          - to: { command: RevealHint, field: cardId }
            from: [{ step: ask, event: AnswerStarted, field: runId }]
      - id: check
        story: problem
        slice: ${ASK}
        after: [hint]
        examples: [Daily limit]
        value_sources:
          - to: { query: Answer, field: answer }
            from: [{ step: hint, event: HintRevealed, field: cardId }]
        branches:
          - condition: correct
            to: { step: ask }
            basis: [{ step: hint, event: HintRevealed, field: level }]
  - id: short
    name: Short way
    steps:
      - { id: only, story: summary }
`,
  [LATER]: `kind: feature
schema_version: 1
id: later
name: Later
stories: []
timelines: []
`
};

const SEED = 484, CASES = 200;

type Edit = [file: string, from: string, to: string];
const load = (edits: Edit[] = []) => {
  const next = { ...files };
  for (const [file, from, to] of edits) {
    // An empty `from` for a file the model lacks writes a new one.
    if (from === "" && !(file in next)) { next[file] = to; continue; }
    expect(next[file], `${from} is not in ${file}`).toContain(from);
    next[file] = next[file].replace(from, to);
    // An edit that leaves nothing removes the file.
    if (!next[file]) delete next[file];
  }
  return loadEventModelProjectFromFiles(Object.entries(next).map(([path, content]) => ({ path, content })));
};

/** Every place the diff names: a node, or an entry of Timeline changes and Other changes. */
function named(...edits: Edit[]): string[] {
  const { project, diff } = diffEventModelProjects(load(), load(edits));
  const nodes = Object.entries(diff.nodeStatus).filter(([, status]) => status !== "unchanged")
    .flatMap(([id, status]) => {
      const node = project.nodes.find((item) => item.id === id)!;
      const previous = diff.previousNodes?.[id];
      const keys = previous && status === "changed" ? Object.keys(node).concat(Object.keys(previous)).filter((key) => JSON.stringify(node[key as keyof typeof node]) !== JSON.stringify(previous[key as keyof typeof node])) : [];
      return [`${status} ${node.label}`, ...keys.map((key) => `${node.label}.${key}`)];
    });
  const listed = (diff.modelChanges ?? []).flatMap((change) => [
    `${change.status} ${change.name}`,
    ...change.items.map((item) => [change.name, item.place, item.title].filter(Boolean).join(" > "))
  ]);
  return [...nodes, ...listed];
}

const ask = "Problem to answer > ask · Ask question", hint = "Problem to answer > hint · Reveal hint", check = "Problem to answer > check · Ask question";
const source = `${check} > Value source of query Answer.answer`;

type ShownField = { [Key in keyof typeof MODEL_FIELDS]: (typeof MODEL_FIELDS)[Key] extends "node" | "list" ? Key : never }[keyof typeof MODEL_FIELDS];

const fromRef: Edit = [TODAY, "from: [{ step: hint, event: HintRevealed, field: cardId }]", "from: [{ step: hint, event: HintRevealed, field: level }]"];
const basisRef: Edit = [TODAY, "basis: [{ step: hint, event: HintRevealed, field: level }]", "basis: [{ step: ask, event: AnswerStarted, field: runId }]"];
const branchStep: Edit = [TODAY, "to: { step: ask }", "to: { step: hint }"];
const otherTimeline: Edit = [TODAY, "to: { step: ask }", "to: { feature: today, timeline: short, step: only }"];
const eventValue: Edit = [TODAY, "level: 2", "level: 3"];
const exampleName: Edit = [TODAY, "examples: [Daily limit]", "examples: [First run]"];
const malformed: Edit = [TODAY, "condition: correct", "condition: \"\""];
const malformedBasis: Edit = [TODAY, "basis: [{ step: hint, event: HintRevealed, field: level }]", "basis: [{ step: hint, event: HintRevealed }]"];
const moveHint: Edit[] = [[TODAY, `slices: [${ASK}, ${HINT}]`, `slices: [${ASK}]`], [TODAY, `slices: [${SEND}]`, `slices: [${SEND}, ${HINT}]`]];

/** One edit per field that the table says the diff shows, with the place the diff names for it. */
const probes: Record<ShownField, [names: string, ...edits: Edit[]]> = {
  "EventModelProject.businessMap": ["removed Business map", [MAP, files[MAP], ""]],
  "EventModelProject.invalidBusinessMap": ["Business map > Check result", [MAP, "schema_version: 1", "schema_version: 2"]],
  "BusinessMapModel.businesses": ["Business map > Business removed", [MAP, "  - feature: later\n    after:\n      - { feature: today, condition: Tomorrow }\n", ""]],
  "BusinessMapModel.businesses[order]": ["Business map > Business order", [MAP, "  - feature: today\n", ""], [MAP, "Tomorrow }\n", "Tomorrow }\n  - feature: today\n"]],
  "Business.after": ["Business map > Later > After", [MAP, "    after:\n      - { feature: today, condition: Tomorrow }\n", ""]],
  "Business.onMap": ["Business map > Business removed", [MAP, "  - feature: later\n    after:\n      - { feature: today, condition: Tomorrow }\n", ""]],
  "BusinessLink.feature": ["Business map > Today > After", [MAP, "  - feature: today\n  - feature: later\n    after:\n      - { feature: today, condition: Tomorrow }\n", "  - feature: later\n  - feature: today\n    after:\n      - { feature: later, condition: Tomorrow }\n"]],
  "BusinessLink.condition": ["Business map > Later > After", [MAP, "condition: Tomorrow", "condition: Next week"]],
  "EventModelProject.events": ["added Extra", [EVENTS, "  HintRevealed:", "  Extra: {}\n  HintRevealed:"]],
  "EventModelProject.events[order]": ["Model > Event order", [EVENTS, "events:\n", "events:\n  HintRevealed:\n    fields: \"cardId: uuid\\nlevel: int\"\n"], [EVENTS, "    description: a run started\n  HintRevealed:\n    fields: \"cardId: uuid\\nlevel: int\"\n", "    description: a run started\n"]],
  "EventModelProject.actors": ["added Teacher", [ACTORS, "actors:\n", "actors:\n  teacher: { name: Teacher }\n"]],
  "EventModelProject.actors[order]": ["Model > Actor order", [ACTORS, "  child: { name: Child, color: \"#112233\" }\n  parent: { name: Parent }\n", "  parent: { name: Parent }\n  child: { name: Child, color: \"#112233\" }\n"]],
  "EventModelProject.stories": ["added Extra story", [TODAY, "timelines:\n", "  - { id: extra, name: Extra story, slices: [] }\ntimelines:\n"]],
  "EventModelProject.stories[order]": ["Model > Story order", [TODAY, `  - { id: summary, name: Summary, slices: [${SEND}] }\n`, ""], [TODAY, "stories:\n", `stories:\n  - { id: summary, name: Summary, slices: [${SEND}] }\n`]],
  "EventModelProject.timelines": ["removed Short way", [TODAY, "  - id: short\n    name: Short way\n    steps:\n      - { id: only, story: summary }\n", ""]],
  "EventModelProject.timelines[order]": ["Model > Timeline order", [TODAY, "  - id: short\n    name: Short way\n    steps:\n      - { id: only, story: summary }\n", ""], [TODAY, "timelines:\n", "timelines:\n  - id: short\n    name: Short way\n    steps:\n      - { id: only, story: summary }\n"]],
  "EventModelProject.sliceStatuses": ["added blocked", [CONFIG, "  done:", "  blocked: { counts_as: in_progress }\n  done:"]],
  "EventModelProject.sliceStatuses[order]": ["Model > Status order", [CONFIG, "  todo: { counts_as: not_started }\n  done: { counts_as: done }\n", "  done: { counts_as: done }\n  todo: { counts_as: not_started }\n"]],
  "EventModelProject.slices": ["added Extra slice", ["src/features/extra.slice.yaml", "", "slice: Extra slice\n"]],
  "EventRegistryEntry.domain": ["AnswerStarted.domain", [EVENTS, "domain: study", "domain: learning"]],
  "EventRegistryEntry.fields": ["AnswerStarted.fields", [EVENTS, "provider: string\"", "provider: int\""]],
  "EventRegistryEntry.description": ["AnswerStarted.description", [EVENTS, "a run started", "a run began"]],
  "EventRegistryEntry.fieldSources": ["AnswerStarted.fieldSources", [EVENTS, "runId: generated, ", ""]],
  "EventRegistryEntry.fieldSources[order]": ["AnswerStarted.fieldSources", [EVENTS, "runId: generated, provider: [StartRun.provider, StartRun]", "provider: [StartRun.provider, StartRun], runId: generated"]],
  "ActorDefinition.name": ["Learner > Name", [ACTORS, "name: Child", "name: Learner"]],
  "ActorDefinition.color": ["Child > Color", [ACTORS, "#112233", "#445566"]],
  "StoryModel.featureName": ["Work on a problem.featureName", [TODAY, "name: Today", "name: Every day"]],
  "StoryModel.name": ["Solve.label", [TODAY, "name: Work on a problem", "name: Solve"]],
  "StoryModel.description": ["Work on a problem.description", [TODAY, "Remember the version", "Forget the version"]],
  "StoryModel.slices": ["Reveal hint.storyName", ...moveHint],
  "StoryModel.slices[order]": ["Work on a problem > Slice order", [TODAY, `[${ASK}, ${HINT}]`, `[${HINT}, ${ASK}]`]],
  "TimelineModel.name": ["Question to answer > Name", [TODAY, "name: Problem to answer", "name: Question to answer"]],
  "TimelineModel.steps": ["Problem to answer > extra · Send summary > Step added", [TODAY, "  - id: short", `      - { id: extra, story: summary, slice: ${SEND} }\n  - id: short`]],
  "TimelineModel.steps[order]": ["Problem to answer > Step order", [TODAY, `      - { id: ask, story: problem, slice: ${ASK}, screen_state: { id: asking, name: Asking, values: { open: true } } }\n`, ""], [TODAY, "  - id: short", `      - { id: ask, story: problem, slice: ${ASK}, screen_state: { id: asking, name: Asking, values: { open: true } } }\n  - id: short`]],
  "TimelineStep.storyId": ["Short way > only · Work on a problem > Story", [TODAY, "{ id: only, story: summary }", "{ id: only, story: problem }"]],
  "TimelineStep.after": [`${check} > After`, [TODAY, "after: [hint]", "after: [ask]"]],
  "TimelineStep.slice": [`Short way > only · Send summary > Slice`, [TODAY, "{ id: only, story: summary }", `{ id: only, story: summary, slice: ${SEND} }`]],
  "TimelineStep.screenState": [`${hint} > Screen state name`, [TODAY, "after: [ask]", "after: [ask]\n        screen_state: { id: opened, name: Opened }"]],
  "TimelineStep.links": [`${hint} > Examples`, [TODAY, "examples: []\n        ", ""]],
  "ScreenState.id": [`${ask} > Screen state ID`, [TODAY, "id: asking", "id: typing"]],
  "ScreenState.name": [`${ask} > Screen state name`, [TODAY, "name: Asking", "name: Asked"]],
  "ScreenState.values": [`${ask} > Screen state values`, [TODAY, "open: true", "open: false"]],
  "SceneDeclarations.valueSources": [`${hint} > Value source of command RevealHint.cardId`, [TODAY, "        value_sources:\n          - to: { command: RevealHint, field: cardId }\n            from: [{ step: ask, event: AnswerStarted, field: runId }]\n", ""]],
  "SceneDeclarations.valueSources.to": [`${check} > Value source of command StartRun.provider`, [TODAY, "to: { query: Answer, field: answer }", "to: { command: StartRun, field: provider }"]],
  "SceneDeclarations.valueSources.from": [source, fromRef],
  "SceneDeclarations.branches": [`${check} > Branches`, [TODAY, "        branches:\n          - condition: correct\n            to: { step: ask }\n            basis: [{ step: hint, event: HintRevealed, field: level }]\n", ""]],
  "SceneDeclarations.branches.condition": [`${check} > Branches`, [TODAY, "condition: correct", "condition: wrong"]],
  "SceneDeclarations.branches.to": [`${check} > Branches`, branchStep],
  "SceneDeclarations.branches.basis": [`${check} > Branches`, basisRef],
  "SceneDeclarations.branches.basisMalformed": [`${check} > Branches`, malformedBasis],
  "SceneDeclarations.eventValues": [`${hint} > Event value HintRevealed.level`, [TODAY, "        event_values: { HintRevealed: { level: 2 } }\n", ""]],
  "SceneDeclarations.eventValues.event": [`${hint} > Event value AnswerStarted.level`, [TODAY, "event_values: { HintRevealed:", "event_values: { AnswerStarted:"]],
  "SceneDeclarations.eventValues.field": [`${hint} > Event value HintRevealed.cardId`, [TODAY, "{ level: 2 }", "{ cardId: 2 }"]],
  "SceneDeclarations.eventValues.value": [`${hint} > Event value HintRevealed.level`, eventValue],
  "SceneDeclarations.examples": [`${check} > Examples`, [TODAY, "        examples: [Daily limit]\n", ""]],
  "SceneDeclarations.examples.name": [`${check} > Examples`, exampleName],
  "SceneDeclarations.malformed": [`${check} > Unreadable entries`, malformed],
  "ValueTarget.kind": [`${check} > Value source of command Answer.answer`, [TODAY, "{ query: Answer,", "{ command: Answer,"]],
  "ValueTarget.name": [`${check} > Value source of query History.answer`, [TODAY, "{ query: Answer,", "{ query: History,"]],
  "ValueTarget.field": [`${check} > Value source of query Answer.other`, [TODAY, "field: answer }", "field: other }"]],
  "LocatedEventFieldRef.scene": [source, [TODAY, "from: [{ step: hint,", "from: [{ step: ask,"]],
  "LocatedEventFieldRef.event": [source, [TODAY, "from: [{ step: hint, event: HintRevealed,", "from: [{ step: hint, event: AnswerStarted,"]],
  "LocatedEventFieldRef.field": [source, fromRef],
  "SceneRef.featureId": [`${check} > Branches`, [TODAY, "to: { step: ask }", "to: { feature: later, timeline: main, step: ask }"]],
  "SceneRef.timelineId": [`${check} > Branches`, otherTimeline],
  "SceneRef.stepId": [`${check} > Branches`, branchStep],
  "Malformed.message": [`${check} > Unreadable entries`, malformed],
  "Malformed.target": [`${check} > Unreadable entries`, [TODAY, "from: [{ step: hint, event: HintRevealed, field: cardId }]", "from: []"]],
  "SliceStatusDefinition.name": ["Finished > Name", [CONFIG, "counts_as: done }", "counts_as: done, name: Finished }"]],
  "SliceStatusDefinition.color": ["done > Color", [CONFIG, "counts_as: done }", "counts_as: done, color: \"#445566\" }"]],
  "SliceStatusDefinition.countsAs": ["done > Counts as", [CONFIG, "counts_as: done }", "counts_as: excluded }"]],
  "SliceModel.title": ["Ask.label", [ASK, "slice: Ask question", "slice: Ask"]],
  "SliceModel.storyName": ["Reveal hint.storyName", ...moveHint],
  "SliceModel.storyId": ["Reveal hint.storyId", ...moveHint],
  "SliceModel.screen": ["Question.url", [ASK, "example.test/question", "example.test/ask"]],
  "SliceModel.commands": ["added Extra", [ASK, "  - { name: CancelRun }\n", "  - { name: CancelRun }\n  - { name: Extra }\n"]],
  "SliceModel.commands[order]": ["Ask question > Command order", [ASK, "  - { name: CancelRun }\n", ""], [ASK, "commands:\n", "commands:\n  - { name: CancelRun }\n"]],
  "SliceModel.queries": ["removed History", [ASK, "  - { name: History }\n", ""]],
  "SliceModel.queries[order]": ["Ask question > Query order", [ASK, "  - { name: History }\n", ""], [ASK, "queries:\n", "queries:\n  - { name: History }\n"]],
  "SliceModel.gwt": ["removed First run", [ASK, "  - name: First run\n", ""]],
  "SliceModel.gwt[order]": ["Ask question > Scenario order", [ASK, "  - name: First run\n", ""], [ASK, "gwt:\n", "gwt:\n  - name: First run\n"]],
  "ScreenModel.type": ["Question.screenType", [ASK, "type: user", "type: system"]],
  "ScreenModel.name": ["Prompt.label", [ASK, "name: Question", "name: Prompt"]],
  "ScreenModel.url": ["Question.url", [ASK, "example.test/question", "example.test/ask"]],
  "ScreenModel.actors": ["Question.actors", [ASK, "[child, parent]", "[child]"]],
  "ScreenModel.actors[order]": ["Question.actors", [ASK, "[child, parent]", "[parent, child]"]],
  "ScreenModel.externalIO": ["Processor.externalIO", [SEND, "signal: Summary", "signal: Digest"]],
  "ScreenModel.externalIO[order]": ["Processor.externalIO", [SEND, "external_io: [{ direction: out, system: mail, signal: Summary }]", "external_io: [{ direction: out, system: mail, signal: Summary }, { direction: in, system: mail, signal: Ack }]"]],
  // A name that matches no Query or Command of the Slice has no line, so only the Screen can say it changed.
  "ScreenModel.reads": ["Question.unmatched", [ASK, "reads: [Answer, History]", "reads: [Answer, History, Missing]"]],
  "ScreenModel.executes": ["Question.unmatched", [ASK, "executes: [StartRun, CancelRun]", "executes: [StartRun, CancelRun, Missing]"]],
  "ExternalIO.direction": ["Processor.externalIO", [SEND, "direction: out", "direction: in"]],
  "ExternalIO.system": ["Processor.externalIO", [SEND, "system: mail", "system: chat"]],
  "ExternalIO.signal": ["Processor.externalIO", [SEND, "signal: Summary", "signal: Digest"]],
  "CommandModel.fields": ["StartRun.fields", [ASK, "fields: \"provider: string\"", "fields: \"provider: int\""]],
  "CommandModel.notes": ["StartRun.notes", [ASK, "count first", "count last"]],
  "CommandModel.produces": ["changed StartRun", [ASK, "produces: [AnswerStarted]", "produces: [HintRevealed]"]],
  "QueryModel.fields": ["Answer.fields", [ASK, "answer: string", "answer: text"]],
  "QueryModel.notes": ["Answer.notes", [ASK, "notes: poll", "notes: push"]],
  "QueryModel.fromEvents": ["changed Answer", [ASK, "from_events: [AnswerStarted]", "from_events: [HintRevealed]"]],
  "QueryModel.fieldSources": ["Answer.fieldSources", [ASK, ", level: [AnswerStarted] }", " }"]],
  "QueryModel.fieldSources[order]": ["Answer.fieldSources", [ASK, "answer: [AnswerStarted.runId, AnswerStarted], level: [AnswerStarted]", "level: [AnswerStarted], answer: [AnswerStarted.runId, AnswerStarted]"]],
  "ListedFieldSource.field": ["Answer.fieldSources", [ASK, "level: [AnswerStarted]", "other: [AnswerStarted]"]],
  "ListedFieldSource.from": ["Answer.fieldSources", [ASK, "level: [AnswerStarted]", "level: [AnswerStarted.runId]"]],
  "ListedFieldSource.from[order]": ["Answer.fieldSources", [ASK, "[AnswerStarted.runId, AnswerStarted]", "[AnswerStarted, AnswerStarted.runId]"]],
  "GeneratedFieldSource.field": ["AnswerStarted.fieldSources", [EVENTS, "runId: generated", "id: generated"]],
  "GeneratedFieldSource.generated": ["AnswerStarted.fieldSources", [EVENTS, "runId: generated", "runId: [StartRun]"]],
  "UnreadableFieldSource.field": ["Answer.fieldSources", [ASK, "level: [AnswerStarted]", "level: 1"]],
  "UnreadableFieldSource.problem": ["Answer.fieldSources", [ASK, "level: [AnswerStarted]", "level: []"]],
  "GwtScenario.description": ["Daily limit.description", [ASK, "up to 30", "up to 50"]],
  "GwtScenario.given": ["Daily limit.given", [ASK, ", { type: event, name: HintRevealed }]", "]"]],
  "GwtScenario.given[order]": ["Daily limit.given", [ASK, "[{ type: event, name: AnswerStarted, fields: \"count: 30\" }, { type: event, name: HintRevealed }]", "[{ type: event, name: HintRevealed }, { type: event, name: AnswerStarted, fields: \"count: 30\" }]"]],
  "GwtScenario.when": ["Daily limit.when", [ASK, "name: StartRun }]", "name: CancelRun }]"]],
  "GwtScenario.when[order]": ["Daily limit.when", [ASK, "when: [{ type: command, name: StartRun }]", "when: [{ type: command, name: CancelRun }, { type: command, name: StartRun }]"]],
  "GwtScenario.then": ["Daily limit.then", [ASK, "name: TooMany", "name: Refused"]],
  "GwtScenario.then[order]": ["Daily limit.then", [ASK, "then: [{ type: error, name: TooMany }]", "then: [{ type: error, name: Refused }, { type: error, name: TooMany }]"]],
  "GwtItemRef.name": ["Daily limit.then", [ASK, "name: TooMany", "name: Refused"]],
  "GwtItemRef.type": ["Daily limit.then", [ASK, "type: error", "type: event"]],
  "GwtItemRef.fields": ["Daily limit.given", [ASK, "count: 30", "count: 50"]]
};

it("has an edit for every field the table says is shown", () => {
  const shown = Object.entries(MODEL_FIELDS).filter(([, decision]) => decision === "node" || decision === "list").map(([field]) => field);
  expect(Object.keys(probes).sort()).toEqual(shown.sort());
});

// Intent: the chosen card, a diff lists any change to the map; review of this change, a map with a finding is not
// a removed map.
it("tells a map with a finding from a removed one, and keeps listing its edits", () => {
  const broken: Edit = [MAP, "schema_version: 1", "schema_version: 2"];
  const map = (before: Edit[], after: Edit[]) => diffEventModelProjects(load(before), load(after)).diff.modelChanges?.filter((change) => change.kind === "business-map") ?? [];
  const finding = 'event-model/business-map.yaml: Business map requires kind "business-map" and schema_version 1.';

  expect(map([], [broken])).toEqual([{ kind: "business-map", name: "Business map", status: "changed", items: [{ title: "Check result", before: ["No findings"], after: [finding] }] }]);
  expect(map([broken], [broken])).toEqual([]);
  expect(map([broken], [broken, [MAP, "condition: Tomorrow", "condition: Next week"]])).toEqual([
    { kind: "business-map", name: "Business map", status: "changed", items: [{ title: "File edited, findings unchanged", before: [finding], after: [finding] }] }
  ]);
});

// Intent: the review of this change, a finding that goes away is listed although the map's text stayed.
it("lists a changed finding of a map whose text stayed the same", () => {
  const load = (ids: string[]) => loadEventModelProjectFromFiles([
    { path: EVENTS, content: "events: {}\n" },
    ...ids.map((id) => ({ path: `src/features/${id}.feature.yaml`, content: `kind: feature\nschema_version: 1\nid: ${id}\nname: ${id}\nstories: []\ntimelines: []\n` })),
    { path: MAP, content: "kind: business-map\nschema_version: 1\nfeatures:\n  - feature: signup\n  - feature: billing\n" }
  ]);
  const unknown = (id: string) => `event-model/business-map.yaml: Business map lists unknown feature "${id}".`;
  expect(diffEventModelProjects(load([]), load(["signup"])).diff.modelChanges?.filter((change) => change.kind === "business-map").flatMap((change) => change.items)).toEqual([
    { title: "Check result", before: [unknown("signup"), unknown("billing")], after: [unknown("billing")] }
  ]);
});

// Intent: the review of this change, two businesses with one name must not read the same before and after.
it("adds ids to businesses that share a name", () => {
  const feature = (id: string) => ({ path: `src/features/${id}.feature.yaml`, content: `kind: feature\nschema_version: 1\nid: ${id}\nname: Payment\nstories: []\ntimelines: []\n` });
  const load = (after: string) => loadEventModelProjectFromFiles([
    { path: EVENTS, content: "events: {}\n" }, feature("card"), feature("bank"), feature("refund"),
    { path: MAP, content: `kind: business-map\nschema_version: 1\nfeatures:\n  - feature: card\n  - feature: bank\n  - feature: refund\n    after: [${after}]\n` }
  ]);
  expect(diffEventModelProjects(load("card"), load("bank")).diff.modelChanges?.flatMap((change) => change.items)).toEqual([
    { place: "Payment (refund)", title: "After", before: ["Payment (card)"], after: ["Payment (bank)"] }
  ]);
});

// Intent: "every model field is in the diff or left out for a written reason"; this holds the table to its word.
it.each(Object.entries(probes))("names an edit to %s", (_, [names, ...edits]) => {
  expect(named(...edits)).toContain(names);
});

// Intent: "the diff of a model with itself stays empty", whatever the model holds and in whatever order its files are read.
it("names nothing between two loads of one model", () => {
  let state = SEED;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const edits = Object.values(probes).flatMap(([, ...list]) => list);
  let index = 0;
  // Bounded so that a model that never loads fails here; a test timeout cannot stop a synchronous loop.
  for (let attempt = 0; index < CASES && attempt < CASES * 2; attempt++) {
    const model = { ...files };
    for (const [file, from, to] of edits) {
      if (random() >= 0.1 || from === "" || !model[file]?.includes(from)) continue;
      model[file] = model[file].replace(from, to);
    }
    const entries = Object.entries(model).map(([path, content]) => ({ path, content }));
    const shuffled = entries.map((entry) => ({ entry, at: random() })).sort((a, b) => a.at - b.at).map(({ entry }) => entry);
    let loaded;
    try {
      loaded = loadEventModelProjectFromFiles(entries);
    } catch {
      // Two edits can write one YAML key twice, which no model on disk can hold; another case takes its place.
      continue;
    }
    const { diff } = diffEventModelProjects(loaded, loadEventModelProjectFromFiles(shuffled));
    const seen = {
      list: diff.modelChanges,
      nodes: Object.entries(diff.nodeStatus).filter(([, status]) => status !== "unchanged"),
      edges: Object.entries(diff.edgeStatus).filter(([, status]) => status !== "unchanged")
    };
    expect(seen, `case ${index} of seed ${SEED}`).toEqual({ list: [], nodes: [], edges: [] });
    index++;
  }
  expect(index).toBe(CASES);
});

// Intent: the chosen review of value sources: old and new scene and field, candidate order not a change,
// and a broken reference apart, with the reference and the reason.
it("shows a value source before and after, and says when its reference breaks", () => {
  const items = (...edits: Edit[]) => diffEventModelProjects(load(), load(edits)).diff.modelChanges!
    .flatMap((change) => change.items.filter((item) => item.title === "Value source of query Answer.answer"));

  expect(items(fromRef)).toEqual([{ place: "check · Ask question", title: "Value source of query Answer.answer", before: ["hint · HintRevealed.cardId"], after: ["hint · HintRevealed.level"] }]);
  // The Timeline is as written: the Event lost the field that the source names.
  expect(items([EVENTS, "\"cardId: uuid\\nlevel: int\"", "\"level: int\""])).toEqual([
    { place: "check · Ask question", title: "Value source of query Answer.answer", before: ["hint · HintRevealed.cardId"], after: ["hint · HintRevealed.cardId (broken: unknown-field)"] }
  ]);
  const candidates = "from: [{ step: hint, event: HintRevealed, field: cardId }, { step: ask, event: AnswerStarted, field: runId }]";
  const swapped = "from: [{ step: ask, event: AnswerStarted, field: runId }, { step: hint, event: HintRevealed, field: cardId }]";
  const one = "from: [{ step: hint, event: HintRevealed, field: cardId }]";
  const { diff } = diffEventModelProjects(load([[TODAY, one, candidates]]), load([[TODAY, one, swapped]]));
  expect(diff.modelChanges).toEqual([]);
});
