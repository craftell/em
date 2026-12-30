import type { SliceStatusDefinition } from "@emviz/parser/slice-status";
import type { SliceStatusChange } from "@emviz/graph/browser";

export type { SliceStatusChange };

export type ActorDefinition = { id: string; name: string; color: string };

export type GraphNodeType = "story" | "slice" | "screen" | "processor" | "command" | "event" | "query" | "gwt";

export type GwtItemRef = {
  name?: string;
  type?: string;
  fields?: string;
};

export type ProjectNode = {
  id: string;
  canonicalId?: string;
  occurrenceId?: string;
  stepId?: string;
  screenState?: ScreenState;
  type: GraphNodeType;
  label: string;
  storyName?: string;
  storyId?: string;
  featureName?: string;
  sliceTitle?: string;
  status?: string;
  sourcePath?: string;
  sourceName?: string;
  actors?: string[];
  actorDefinitions?: ActorDefinition[];
  screenType?: "user" | "system";
  url?: string;
  domain?: string;
  externalIO?: ExternalIO[];
  fields?: string;
  fieldSources?: import("@emviz/parser/browser").FieldSource[];
  notes?: string;
  unmatched?: string[];
  description?: string;
  given?: GwtItemRef[];
  when?: GwtItemRef[];
  then?: GwtItemRef[];
  raw?: string;
};

export type ProjectEdge = {
  id: string;
  canonicalId?: string;
  kind: string;
  source: string;
  target: string;
  label?: string;
};

export type FieldFlow = {
  sourceFieldNames: string[];
  targetFieldNames: string[];
  sharedFieldNames: string[];
  derivedFieldNames: string[];
  visibleFieldNames: string[];
  remainingCount: number;
  sourceMissingFields: boolean;
  targetMissingFields: boolean;
};

export type ProjectStory = {
  id?: string;
  localId?: string;
  featureName?: string;
  definitionId?: string;
  occurrenceId?: string;
  stepId?: string;
  name: string;
  description: string;
  path: string;
  slices: string[];
};

export type ProjectEvent = {
  name: string;
  domain?: string;
  fields?: string;
  description?: string;
  sourcePath: string;
};

export type ProjectConfig = {
  language?: string;
  paths: {
    eventModelDir: string;
    featuresDir: string;
    sliceExtension: string;
    eventsFile: string;
    actorsFile?: string;
    storiesDir: string;
  };
};

export type ExternalIO = { direction: "in" | "out"; system: string; signal: string };

export type ProjectSlice = {
  screen?: { type?: "user" | "system"; mock?: string; externalIO?: ExternalIO[] };
  storyId?: string;
  occurrenceId?: string;
  status?: string;
  title: string;
  path: string;
  storyName?: string;
  raw?: string;
};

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
};

export type TimelineModel = {
  id: string;
  name: string;
  path: string;
  steps: TimelineStep[];
};

export type SceneLinks = import("@emviz/parser/browser").SceneLinks;

export type EventModelProject = {
  sceneLinks?: Record<string, SceneLinks>;
  timelines?: TimelineModel[];
  businessMap?: import("@emviz/parser/browser").BusinessMapModel;
  modelIssues?: { check: string; message: string; path: string }[];
  sliceStatuses?: SliceStatusDefinition[];
  root: string;
  config: ProjectConfig;
  events: ProjectEvent[];
  actors?: ActorDefinition[];
  stories: ProjectStory[];
  slices: ProjectSlice[];
  nodes: ProjectNode[];
  edges: ProjectEdge[];
  graphSidecar?: {
    model?: {
      id?: string;
      name?: string;
    };
    nodes?: Record<string, unknown>;
  };
};

export type ValidationFinding = {
  id: string;
  severity: "error" | "warning" | "info";
  check: string;
  message: string;
  path?: string;
  nodeId?: string;
};

export type ValidationReport = {
  errors: number;
  warnings: number;
  findings: ValidationFinding[];
};

export type GraphDiffStatus = "added" | "removed" | "changed" | "unchanged";

export type GraphDiffSummary = {
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
};

export type GraphDiff = {
  statusChanges?: SliceStatusChange[];
  previousStatusNames?: Record<string, string>;
  previousTimelines?: TimelineModel[];
  timelinesChanged?: boolean;
  modelChanges?: import("@emviz/graph/browser").ModelChange[];
  base: {
    label: string;
  };
  target: {
    label: string;
  };
  previousNodes?: Record<string, ProjectNode>;
  previousEdges?: Record<string, ProjectEdge>;
  previousGwtNodes?: Record<string, ProjectNode>;
  nodeStatus: Record<string, GraphDiffStatus>;
  edgeStatus: Record<string, GraphDiffStatus>;
  summary: {
    nodes: GraphDiffSummary;
    edges: GraphDiffSummary;
  };
};
