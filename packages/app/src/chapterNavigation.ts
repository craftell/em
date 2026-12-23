import { canvasMembership, stableStoryId } from "./canvasState";
import { isOccurrenceTimeline, projectTimeline, storyKey, timelineRanks } from "./timeline";
import type { EventModelProject } from "./types";

export type StoryOrder =
  | { kind: "unspecified" }
  | { kind: "timeline"; stepId: string; rank: number; after: string[]; afterNames: string[] };

export type StorySummary = {
  id: string;
  nodeId: string;
  name: string;
  sliceCount: number;
  order: StoryOrder;
};

export function storySummaries(project: EventModelProject, timelineId?: string): StorySummary[] {
  const timeline = project.timelines?.find((item) => item.id === timelineId);
  const scoped = projectTimeline(project, timeline);
  const membership = canvasMembership(scoped, Boolean(timeline));
  const ranks = timeline ? timelineRanks(timeline) : new Map<string, number>();
  const occurrenceMode = timeline ? isOccurrenceTimeline(timeline) : false;
  return scoped.stories.flatMap((story) => {
    const id = stableStoryId(story);
    const node = scoped.nodes.find((candidate) => candidate.type === "story" && membership.stableStoryByNode.get(candidate.id) === id);
    if (!node) return [];
    const step = timeline?.steps.find((candidate) => occurrenceMode
      ? candidate.occurrenceId === storyKey(story)
      : candidate.storyId === storyKey(story));
    return [{
      id,
      nodeId: node.id,
      name: story.name,
      sliceCount: story.slices.filter((path) => scoped.slices.some((slice) => slice.path === path)).length,
      order: step ? {
        kind: "timeline" as const,
        stepId: step.id,
        rank: ranks.get(occurrenceMode ? step.occurrenceId ?? step.storyId : step.storyId) ?? 0,
        after: step.after,
        afterNames: step.after.flatMap((id) => {
          const previous = timeline?.steps.find((item) => item.id === id);
          const name = scoped.stories.find((item) => storyKey(item) === (occurrenceMode ? previous?.occurrenceId : previous?.storyId))?.name;
          return name ? [name] : [];
        })
      } : { kind: "unspecified" as const }
    }];
  });
}

export type EventProducer = { commandId: string; commandName: string; storyId?: string; storyName?: string };

export function eventProducers(project: EventModelProject, eventId: string): EventProducer[] {
  const membership = canvasMembership(project);
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const stories = new Map(project.stories.map((story) => [stableStoryId(story), story]));
  return project.edges.flatMap((edge) => {
    if (edge.kind !== "command-event" || edge.target !== eventId) return [];
    const command = nodes.get(edge.source);
    if (!command || command.type !== "command") return [];
    const storyId = membership.stableStoryByNode.get(command.id);
    return [{ commandId: command.id, commandName: command.label, storyId, storyName: storyId ? stories.get(storyId)?.name : undefined }];
  });
}
