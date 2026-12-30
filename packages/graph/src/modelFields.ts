/**
 * Where the diff reports each field of the parsed model. A field without an entry fails modelFields.test.ts, so
 * a new one cannot be left out of the diff unnoticed. `Name.field[order]` decides the order of a list.
 */
export type FieldDecision =
  /** Compared on a graph node, and named under Changes in Details. */
  | "node"
  /** Listed under Timeline changes or Other changes. */
  | "list"
  /** Listed under Status changes. */
  | "status"
  /** Says which item this is, so another value reads as one item removed and one added. */
  | "identity"
  | { omit: string };

const omit = (reason: string): FieldDecision => ({ omit: reason });
const derived = (from: string) => omit(`Derived from ${from}, which is compared.`);
const validation = omit("A validation result, shown by Validation and not a part of the model.");
const position = omit("Says where the entry stands in the file.");
const nameSet = omit("Names a set of connections; their order means nothing.");

export const MODEL_FIELDS = {
  "EventModelProject.root": omit("The folder the model was read from, which differs between any two copies."),
  "EventModelProject.config": omit("Says where the files are and which language to write in. Status definitions are compared as sliceStatuses."),
  "EventModelProject.events": "node",
  "EventModelProject.events[order]": "list",
  "EventModelProject.actors": "list",
  "EventModelProject.actors[order]": "list",
  "EventModelProject.actorIssues": validation,
  "EventModelProject.actorIssues[order]": validation,
  "EventModelProject.stories": "node",
  "EventModelProject.stories[order]": "list",
  "EventModelProject.timelines": "list",
  "EventModelProject.timelines[order]": "list",
  "EventModelProject.modelIssues": validation,
  "EventModelProject.modelIssues[order]": validation,
  "EventModelProject.sliceStatuses": "list",
  "EventModelProject.sliceStatuses[order]": "list",
  "EventModelProject.slices": "node",
  "EventModelProject.slices[order]": omit("The parser sorts Slices by path."),
  "EventModelProject.nodes": derived("the model"),
  "EventModelProject.nodes[order]": derived("the model"),
  "EventModelProject.edges": derived("reads, executes, produces and from_events"),
  "EventModelProject.edges[order]": derived("reads, executes, produces and from_events"),
  "EventModelProject.sceneLinks": derived("Timeline links, whose broken references are compared with them"),

  "EventRegistryEntry.name": "identity",
  "EventRegistryEntry.domain": "node",
  "EventRegistryEntry.fields": "node",
  "EventRegistryEntry.description": "node",
  "EventRegistryEntry.sourcePath": omit("The registry file, not a part of the Event."),

  "EventRegistryEntry.fieldSources": "node",
  "EventRegistryEntry.fieldSources[order]": "node",
  "QueryModel.fieldSources": "node",
  "QueryModel.fieldSources[order]": "node",
  "ListedFieldSource.field": "node",
  "ListedFieldSource.from": "node",
  "ListedFieldSource.from[order]": "node",
  "GeneratedFieldSource.field": "node",
  "GeneratedFieldSource.generated": "node",
  "UnreadableFieldSource.field": "node",
  "UnreadableFieldSource.problem": "node",

  "ActorDefinition.id": "identity",
  "ActorDefinition.name": "list",
  "ActorDefinition.color": "list",

  "StoryModel.id": "identity",
  "StoryModel.localId": "identity",
  "StoryModel.featureName": "node",
  "StoryModel.name": "node",
  "StoryModel.description": "node",
  "StoryModel.path": omit("The file that holds the Story. It identifies a Story without an ID."),
  "StoryModel.slices": "node",
  "StoryModel.slices[order]": "list",

  "TimelineModel.id": "identity",
  "TimelineModel.name": "list",
  "TimelineModel.path": omit("The Feature file that holds the Timeline."),
  "TimelineModel.steps": "list",
  "TimelineModel.steps[order]": "list",

  "TimelineStep.id": "identity",
  "TimelineStep.storyId": "list",
  "TimelineStep.after": "list",
  "TimelineStep.after[order]": omit("Predecessors are a set."),
  "TimelineStep.slice": "list",
  "TimelineStep.occurrenceId": derived("the Feature, Timeline and step ids"),
  "TimelineStep.screenState": "list",
  "TimelineStep.links": "list",

  "ScreenState.id": "list",
  "ScreenState.name": "list",
  "ScreenState.values": "list",

  "SceneDeclarations.valueSources": "list",
  "SceneDeclarations.valueSources[order]": omit("Each entry is matched by the field that receives the value."),
  "SceneDeclarations.valueSources.at": position,
  "SceneDeclarations.valueSources.to": "list",
  "SceneDeclarations.valueSources.from": "list",
  "SceneDeclarations.valueSources.from[order]": omit("The order of candidate sources is not a change of source."),
  "SceneDeclarations.branches": "list",
  "SceneDeclarations.branches[order]": omit("Branches are alternatives without an order."),
  "SceneDeclarations.branches.at": position,
  "SceneDeclarations.branches.condition": "list",
  "SceneDeclarations.branches.to": "list",
  "SceneDeclarations.branches.basis": "list",
  "SceneDeclarations.branches.basis[order]": omit("The bases of a branch are a set."),
  "SceneDeclarations.branches.basisMalformed": "list",
  "SceneDeclarations.branches.basisMalformed[order]": position,
  "SceneDeclarations.eventValues": "list",
  "SceneDeclarations.eventValues[order]": omit("Each value is matched by its Event and field."),
  "SceneDeclarations.eventValues.event": "list",
  "SceneDeclarations.eventValues.field": "list",
  "SceneDeclarations.eventValues.value": "list",
  "SceneDeclarations.examples": "list",
  "SceneDeclarations.examples[order]": omit("The scene shows the Slice's scenarios in the Slice's order."),
  "SceneDeclarations.examples.name": "list",
  "SceneDeclarations.examples.at": position,
  "SceneDeclarations.malformed": "list",
  "SceneDeclarations.malformed[order]": position,

  "ValueTarget.kind": "list",
  "ValueTarget.name": "list",
  "ValueTarget.field": "list",
  "LocatedEventFieldRef.at": position,
  "LocatedEventFieldRef.scene": "list",
  "LocatedEventFieldRef.event": "list",
  "LocatedEventFieldRef.field": "list",
  "SceneRef.featureId": "list",
  "SceneRef.timelineId": "list",
  "SceneRef.stepId": "list",
  "Malformed.at": position,
  "Malformed.message": "list",
  "Malformed.target": "list",

  "SliceStatusDefinition.id": "identity",
  "SliceStatusDefinition.name": "list",
  "SliceStatusDefinition.color": "list",
  "SliceStatusDefinition.countsAs": "list",

  "SliceModel.title": "node",
  "SliceModel.path": "identity",
  "SliceModel.storyName": "node",
  "SliceModel.storyId": "node",
  "SliceModel.status": "status",
  "SliceModel.screen": "node",
  "SliceModel.commands": "node",
  "SliceModel.commands[order]": "list",
  "SliceModel.queries": "node",
  "SliceModel.queries[order]": "list",
  "SliceModel.gwt": "node",
  "SliceModel.gwt[order]": "list",
  "SliceModel.raw": omit("The YAML text. Its spacing and comments are not the model."),

  "ScreenModel.type": "node",
  "ScreenModel.name": "node",
  "ScreenModel.url": "node",
  "ScreenModel.mock": omit("Left out of comparisons, see docs/screen-mock-retrieval.md."),
  "ScreenModel.actors": "node",
  "ScreenModel.actors[order]": "node",
  "ScreenModel.actorIssues": validation,
  "ScreenModel.actorIssues[order]": validation,
  "ScreenModel.externalIO": "node",
  "ScreenModel.externalIO[order]": "node",
  "ScreenModel.reads": "node",
  "ScreenModel.reads[order]": nameSet,
  "ScreenModel.executes": "node",
  "ScreenModel.executes[order]": nameSet,

  "ExternalIO.direction": "node",
  "ExternalIO.system": "node",
  "ExternalIO.signal": "node",

  "CommandModel.name": "identity",
  "CommandModel.fields": "node",
  "CommandModel.notes": "node",
  "CommandModel.produces": "node",
  "CommandModel.produces[order]": nameSet,
  "QueryModel.name": "identity",
  "QueryModel.fields": "node",
  "QueryModel.notes": "node",
  "QueryModel.fromEvents": "node",
  "QueryModel.fromEvents[order]": nameSet,

  "GwtScenario.name": "identity",
  "GwtScenario.description": "node",
  "GwtScenario.given": "node",
  "GwtScenario.given[order]": "node",
  "GwtScenario.when": "node",
  "GwtScenario.when[order]": "node",
  "GwtScenario.then": "node",
  "GwtScenario.then[order]": "node",
  "GwtItemRef.name": "node",
  "GwtItemRef.type": "node",
  "GwtItemRef.fields": "node"
} satisfies Record<string, FieldDecision>;
