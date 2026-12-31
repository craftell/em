import type { SceneDeclarations, SceneLinks } from "./sceneLinks.js";
import type { SliceStatusDefinition } from "./sliceStatus.js";
export type ScreenType = "user" | "system";

export type ActorDefinition = { id: string; name: string; color: string };
export type ActorIssue = { message: string; path: string };

export type ModelConfig = {
  language?: string;
  /** The written `slice_statuses`, safe to serialize but unchecked. */
  sliceStatuses?: [string, unknown][] | null;
  paths: {
    eventModelDir: string;
    featuresDir: string;
    sliceExtension: string;
    eventsFile: string;
    actorsFile?: string;
    storiesDir: string;
  };
};

export type EventRegistryEntry = {
  name: string;
  domain?: string;
  fields?: string;
  description?: string;
  fieldSources?: FieldSource[];
  sourcePath: string;
};

export type ListedFieldSource = { field: string; from: string[] };
export type GeneratedFieldSource = { field: string; generated: true };
/** An entry of `field_sources` that cannot be read. Without a field, the whole mapping cannot. */
export type UnreadableFieldSource = { field?: string; problem: string };
export type FieldSource = ListedFieldSource | GeneratedFieldSource | UnreadableFieldSource;

export type ModelIssue = { check: string; message: string; path: string };

export type ScreenStateValue = null | boolean | number | string | ScreenStateValue[] | { [key: string]: ScreenStateValue };

export type ScreenState = {
  id: string;
  name: string;
  values?: Record<string, ScreenStateValue>;
};

export type TimelineStep = {
  id: string;
  storyId: string;
  after: string[];
  slice?: string;
  occurrenceId?: string;
  screenState?: ScreenState;
  links?: SceneDeclarations;
};

export type TimelineModel = {
  id: string;
  name: string;
  path: string;
  steps: TimelineStep[];
};

export type BusinessLink = { feature: string; condition?: string };

export type Business = {
  id: string;
  name: string;
  storyIds: string[];
  /** The businesses this one follows, each with the name of the branch that leads here. */
  after: BusinessLink[];
  /** False for a feature the business map file does not list. */
  onMap: boolean;
};

export type BusinessMapModel = { path: string; businesses: Business[] };

export type StoryModel = {
  id?: string;
  localId?: string;
  featureName?: string;
  name: string;
  description: string;
  path: string;
  slices: string[];
};

export type ExternalIO = { direction: "in" | "out"; system: string; signal: string };

export type ScreenModel = {
  type: ScreenType;
  name?: string;
  url?: string;
  mock?: string;
  actors: string[];
  actorIssues?: string[];
  externalIO?: ExternalIO[];
  reads: string[];
  executes: string[];
};

export type CommandModel = {
  name: string;
  fields?: string;
  notes?: string;
  produces: string[];
};

export type QueryModel = {
  name: string;
  fields?: string;
  notes?: string;
  fieldSources?: FieldSource[];
  fromEvents: string[];
};

export type GwtItemRef = {
  name?: string;
  type?: string;
  fields?: string;
};

export type GwtScenario = {
  name?: string;
  description?: string;
  given: GwtItemRef[];
  when: GwtItemRef[];
  then: GwtItemRef[];
};

export type SliceModel = {
  title: string;
  path: string;
  storyName?: string;
  storyId?: string;
  /** The written `status`, which need not be a configured one. See `writtenSliceStatus` for other types. */
  status?: string;
  screen: ScreenModel;
  commands: CommandModel[];
  queries: QueryModel[];
  gwt: GwtScenario[];
  raw: string;
};

export type GraphNodeType =
  | "story"
  | "slice"
  | "screen"
  | "processor"
  | "command"
  | "event"
  | "query"
  | "gwt";

export type GraphNode = {
  id: string;
  type: GraphNodeType;
  label: string;
  storyName?: string;
  storyId?: string;
  /** On Story nodes of a Feature file only. */
  featureName?: string;
  sliceTitle?: string;
  /** On Slice nodes only. */
  status?: string;
  sourcePath?: string;
  sourceName?: string;
  actors?: string[];
  actorDefinitions?: ActorDefinition[];
  screenType?: ScreenType;
  url?: string;
  /** On Event nodes only. */
  domain?: string;
  /** On Processor nodes only. */
  externalIO?: ExternalIO[];
  fields?: string;
  /** On Query and Event nodes only. */
  fieldSources?: FieldSource[];
  /** On Command and Query nodes only. */
  notes?: string;
  /** On Screen and Processor nodes: the `reads` and `executes` names that no Query or Command of the Slice has. */
  unmatched?: string[];
  description?: string;
  given?: GwtItemRef[];
  when?: GwtItemRef[];
  then?: GwtItemRef[];
  raw?: string;
};

export type GraphEdgeKind =
  | "story-slice"
  | "slice-screen"
  | "query-screen"
  | "screen-command"
  | "command-event"
  | "event-query";

export type GraphEdge = {
  id: string;
  kind: GraphEdgeKind;
  source: string;
  target: string;
  label?: string;
};

export type EventModelProject = {
  root: string;
  config: ModelConfig;
  events: EventRegistryEntry[];
  actors?: ActorDefinition[];
  actorIssues?: ActorIssue[];
  stories: StoryModel[];
  timelines?: TimelineModel[];
  /** Left out when the project has no business map file, or the file has a finding. */
  businessMap?: BusinessMapModel;
  /** A fingerprint of a business map file that has a finding, so that a diff does not read it as removed. */
  invalidBusinessMap?: string;
  modelIssues?: ModelIssue[];
  /** Present only when some Slice writes a status. */
  sliceStatuses?: SliceStatusDefinition[];
  slices: SliceModel[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  sceneLinks?: Record<string, SceneLinks>;
};
