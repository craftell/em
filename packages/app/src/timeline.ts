import type { EventModelProject, ProjectNode, ProjectStory, TimelineModel } from "./types";

export const storyKey = (story: ProjectStory): string => story.id ?? story.name;
export const nodeStoryKey = (node: ProjectNode): string | undefined => node.storyId ?? node.storyName;
export const isOccurrenceTimeline = (timeline: TimelineModel): boolean => timeline.steps.some((step) => step.slice !== undefined);
export const viewSliceKey = (slice: { occurrenceId?: string; path: string }): string =>
  slice.occurrenceId ? JSON.stringify([slice.occurrenceId, slice.path]) : slice.path;

const stepSlicePaths = (step: TimelineModel["steps"][number], story: ProjectStory): string[] =>
  step.slice === undefined ? story.slices : [step.slice];

/** The Slice files a timeline shows, without building its graph. */
export function timelineSlicePaths(project: EventModelProject, timeline: TimelineModel): Set<string> {
  const storiesById = new Map(project.stories.map((story) => [storyKey(story), story]));
  return new Set(timeline.steps.flatMap((step) => {
    const story = storiesById.get(step.storyId);
    return story ? stepSlicePaths(step, story) : [];
  }));
}

/** A view projection only: canonical graph data remains unchanged. */
export function projectTimeline(project: EventModelProject, timeline?: TimelineModel): EventModelProject {
  if (!timeline) return project;
  return isOccurrenceTimeline(timeline)
    ? projectOccurrenceTimeline(project, timeline)
    : projectStoryTimeline(project, timeline);
}

function projectStoryTimeline(project: EventModelProject, timeline: TimelineModel): EventModelProject {
  const storiesById = new Map(project.stories.map((story) => [storyKey(story), story]));
  const stories = timeline.steps.flatMap((step) => {
    const story = storiesById.get(step.storyId);
    return story ? [story] : [];
  });
  const storyIds = new Set(stories.map(storyKey));
  const owners = new Map(stories.flatMap((story) => story.slices.map((path) => [path, story] as const)));
  const shown = timelineSlicePaths(project, timeline);
  const slices = project.slices.filter((slice) => shown.has(slice.path)).map((slice) => {
    const owner = owners.get(slice.path)!;
    return { ...slice, storyName: owner.name, storyId: storyKey(owner) };
  });
  const slicePath = (node: ProjectNode) => node.sourcePath ?? project.slices.find((slice) => slice.title === (node.sliceTitle ?? node.label))?.path;
  const members = project.nodes.filter((node) => node.type !== "event" && (
    node.type === "story" ? storyIds.has(node.storyId ?? node.label) : owners.has(slicePath(node) ?? "")
  ));
  const ids = new Set(members.map((node) => node.id));
  // Keep boundary events for reads from outside this timeline, without importing unrelated slices.
  for (const edge of project.edges) {
    if (edge.kind === "command-event" && ids.has(edge.source)) ids.add(edge.target);
    if (edge.kind === "event-query" && ids.has(edge.target)) ids.add(edge.source);
  }
  const nodes = project.nodes.filter((node) => ids.has(node.id)).map((node) => {
    if (node.type === "story" || node.type === "event") return node;
    const owner = owners.get(slicePath(node) ?? "");
    return owner ? { ...node, storyName: owner.name, storyId: storyKey(owner) } : node;
  });
  return { ...project, stories, slices, nodes, edges: project.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
}

function occurrenceNodeId(nodeId: string, occurrenceId: string): string {
  return `${nodeId}~occurrence=${encodeURIComponent(occurrenceId)}`;
}

function projectOccurrenceTimeline(project: EventModelProject, timeline: TimelineModel): EventModelProject {
  const storiesById = new Map(project.stories.map((story) => [storyKey(story), story]));
  const nodesById = new Map(project.nodes.map((node) => [node.id, node]));
  const stories: EventModelProject["stories"] = [];
  const slices: EventModelProject["slices"] = [];
  const nodes: EventModelProject["nodes"] = [];
  const edges: EventModelProject["edges"] = [];

  for (const step of timeline.steps) {
    const story = storiesById.get(step.storyId);
    if (!story) continue;
    const occurrenceId = step.occurrenceId ?? JSON.stringify([timeline.id, step.id]);
    const slicePaths = stepSlicePaths(step, story);
    const slicePathSet = new Set(slicePaths);
    const examples = project.sceneLinks?.[occurrenceId]?.examples;
    const includedExamples = examples === undefined ? undefined : new Set(examples.flatMap((example) => example.status === "resolved" ? [example.canonicalNodeId] : []));
    const storyNode = project.nodes.find((node) => node.type === "story" && (
      node.storyId === storyKey(story) ||
      (node.storyId === undefined && node.sourcePath === story.path && node.label === story.name)
    ));
    const included = new Set<string>();
    if (storyNode) included.add(storyNode.id);
    for (const node of project.nodes) {
      if (node.type === "story" || node.type === "event") continue;
      if (node.type === "gwt" && includedExamples && !includedExamples.has(node.id)) continue;
      const path = node.sourcePath ?? project.slices.find((slice) => slice.title === (node.sliceTitle ?? node.label))?.path;
      if (path && slicePathSet.has(path)) included.add(node.id);
    }
    for (const edge of project.edges) {
      if (edge.kind === "command-event" && included.has(edge.source)) included.add(edge.target);
      if (edge.kind === "event-query" && included.has(edge.target)) included.add(edge.source);
    }

    stories.push({
      ...story,
      id: occurrenceId,
      definitionId: story.id ?? story.path,
      occurrenceId,
      stepId: step.id,
      slices: slicePaths
    });
    for (const slice of project.slices) {
      if (!slicePathSet.has(slice.path)) continue;
      slices.push({ ...slice, storyId: occurrenceId, storyName: story.name, occurrenceId });
    }
    for (const id of included) {
      const node = nodesById.get(id);
      if (!node) continue;
      nodes.push({
        ...node,
        id: occurrenceNodeId(node.id, occurrenceId),
        canonicalId: node.id,
        occurrenceId,
        stepId: step.id,
        storyId: occurrenceId,
        storyName: story.name,
        ...(step.screenState === undefined ? {} : { screenState: step.screenState })
      });
    }
    for (const edge of project.edges) {
      if (!included.has(edge.source) || !included.has(edge.target)) continue;
      edges.push({
        ...edge,
        id: occurrenceNodeId(edge.id, occurrenceId),
        canonicalId: edge.id,
        source: occurrenceNodeId(edge.source, occurrenceId),
        target: occurrenceNodeId(edge.target, occurrenceId)
      });
    }
  }
  const stepsById = new Map(timeline.steps.map((step) => [step.id, step]));
  const ancestors = (id: string): Set<string> => {
    const found = new Set<string>();
    const pending = [...(stepsById.get(id)?.after ?? [])];
    while (pending.length) {
      const previous = pending.pop()!;
      if (found.has(previous) || previous === id) continue;
      found.add(previous);
      pending.push(...(stepsById.get(previous)?.after ?? []));
    }
    return found;
  };
  const nodeByViewId = new Map(nodes.map((node) => [node.id, node]));
  const removedEvents = new Set<string>();
  for (const edge of [...edges]) {
    if (edge.kind !== "event-query") continue;
    const event = nodeByViewId.get(edge.source);
    const query = nodeByViewId.get(edge.target);
    if (!event?.stepId || !query?.stepId || edges.some((candidate) => candidate.kind === "command-event" && candidate.target === event.id)) continue;
    const previous = ancestors(query.stepId);
    const producers = nodes.filter((candidate) => candidate.type === "event" && candidate.canonicalId === event.canonicalId && candidate.stepId && previous.has(candidate.stepId) && edges.some((link) => link.kind === "command-event" && link.target === candidate.id));
    const nearest = producers.filter((candidate) => !producers.some((other) => other !== candidate && other.stepId && candidate.stepId && ancestors(other.stepId).has(candidate.stepId)));
    if (!nearest.length) continue;
    edges.splice(edges.indexOf(edge), 1, ...nearest.map((producer) => ({ ...edge, id: JSON.stringify([edge.id, producer.id]), source: producer.id })));
    removedEvents.add(event.id);
  }
  return { ...project, stories, slices, nodes: nodes.filter((node) => !removedEvents.has(node.id)), edges };
}

/** Invalid/cyclic steps do not hang the viewer; validation reports them separately. */
export function timelineRanks(timeline: TimelineModel): Map<string, number> {
  const steps = new Map(timeline.steps.map((step) => [step.id, step]));
  const ranks = new Map<string, number>();
  const pending = new Set(steps.keys());
  while (pending.size) {
    let advanced = false;
    for (const id of pending) {
      const step = steps.get(id)!;
      if (step.after.some((previous) => steps.has(previous) && !ranks.has(previous))) continue;
      ranks.set(id, Math.max(0, ...step.after.map((previous) => (ranks.get(previous) ?? -1) + 1)));
      pending.delete(id);
      advanced = true;
    }
    if (!advanced) {
      for (const id of pending) ranks.set(id, 0);
      break;
    }
  }
  const occurrenceMode = isOccurrenceTimeline(timeline);
  return new Map(timeline.steps.map((step) => [
    occurrenceMode ? step.occurrenceId ?? JSON.stringify([timeline.id, step.id]) : step.storyId,
    ranks.get(step.id) ?? 0
  ]));
}

/** Diff snapshots retain deleted graph elements outside current timeline membership. */
export function timelineForView(timelineId: string | undefined, isDiff: boolean): string | undefined {
  return isDiff ? undefined : timelineId;
}
