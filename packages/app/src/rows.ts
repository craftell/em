import { stableStoryId } from "./canvasState";
import { storyKey, timelineRanks } from "./timeline";
import type { EventModelProject, ProjectNode, TimelineModel } from "./types";

export const STORY_X = 180;
export const STORY_Y = 80;
export const STORY_GAP_Y = 80;
export const MIN_SLICE_WIDTH = 430;
export const MIN_SLICE_HEIGHT = 390;
export const SLICE_GAP_X = 130;
export const NODE_WIDTH = 178;
export const NODE_HEIGHT = 92;
export const GWT_WIDTH = 300;
export const GWT_HEIGHT = 170;
export const ROW_GAP_X = 18;
export const MAIN_BAND_GAP_X = 48;
export const SLICE_PADDING_X = 30;
export const STORY_HEADER_HEIGHT = 92;
export const STORY_PADDING_BOTTOM = 38;
export const SCREEN_Y = 42;
export const MAIN_ROW_Y = 154;
export const EVENT_ROW_Y = 278;
export const GWT_ROW_Y = 408;

type SliceMetrics = {
  width: number;
  height: number;
  queryIds: string[];
  commandIds: string[];
  eventIds: string[];
  gwtIds: string[];
  screenOffset: number;
};

type StoryLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function rowWidth(count: number, nodeWidth: number): number {
  return count === 0 ? 0 : count * nodeWidth + (count - 1) * ROW_GAP_X;
}

function sliceNodes(project: EventModelProject, slicePath: string, type: ProjectNode["type"]): ProjectNode[] {
  const slice = project.slices.find((candidate) => candidate.path === slicePath);
  return project.nodes.filter((node) => node.type === type && (node.sourcePath ? node.sourcePath === slicePath : node.sliceTitle === slice?.title));
}

function eventNodesForSlice(project: EventModelProject, nodeById: Map<string, ProjectNode>, slicePath: string): ProjectNode[] {
  const commands = new Set(sliceNodes(project, slicePath, "command").map((node) => node.id));
  const eventIds = new Set(
    project.edges
      .filter((edge) => edge.kind === "command-event" && commands.has(edge.source) && project.edges.find((candidate) => candidate.kind === "command-event" && candidate.target === edge.target)?.id === edge.id)
      .map((edge) => edge.target)
  );

  return [...eventIds].map((id) => nodeById.get(id)).filter((node): node is ProjectNode => Boolean(node));
}

export function buildSliceMetrics(project: EventModelProject, nodeById: Map<string, ProjectNode>, screenHeights: ReadonlyMap<string, number>): Map<string, SliceMetrics> {
  return new Map(
    project.slices.map((slice) => {
      const queries = sliceNodes(project, slice.path, "query");
      const commands = sliceNodes(project, slice.path, "command");
      const events = eventNodesForSlice(project, nodeById, slice.path);
      const gwts = sliceNodes(project, slice.path, "gwt");
      const queryBandWidth = rowWidth(queries.length, NODE_WIDTH);
      const commandBandWidth = rowWidth(commands.length, NODE_WIDTH);
      const mainRowWidth = queryBandWidth + commandBandWidth + (queryBandWidth > 0 && commandBandWidth > 0 ? MAIN_BAND_GAP_X : 0);
      const eventRowWidth = rowWidth(events.length, NODE_WIDTH);
      const gwtRowWidth = gwts.length ? GWT_WIDTH : 0;
      const width = Math.max(MIN_SLICE_WIDTH, mainRowWidth + SLICE_PADDING_X * 2, eventRowWidth + SLICE_PADDING_X * 2, gwtRowWidth + SLICE_PADDING_X * 2);
      const screenOffset = Math.max(0, ...sliceNodes(project, slice.path, "screen").map((node) => (screenHeights.get(node.id) ?? NODE_HEIGHT) - NODE_HEIGHT));
      const height = (gwts.length > 0 ? GWT_ROW_Y + GWT_HEIGHT + 36 : MIN_SLICE_HEIGHT) + screenOffset;

      return [
        slice.path,
        {
          width,
          height,
          screenOffset,
          queryIds: queries.map((node) => node.id),
          commandIds: commands.map((node) => node.id),
          eventIds: events.map((node) => node.id),
          gwtIds: gwts.map((node) => node.id)
        }
      ];
    })
  );
}

export function storyStages(project: EventModelProject, timeline: TimelineModel): Array<EventModelProject["stories"]> {
  const ranks = timelineRanks(timeline);
  const stages = [...new Set(project.stories.map((story) => ranks.get(storyKey(story)) ?? 0))].sort((a, b) => a - b);
  return stages.map((stage) => project.stories.filter((story) => ranks.get(storyKey(story)) === stage));
}

export function buildStoryLayouts(project: EventModelProject, sliceMetrics: Map<string, SliceMetrics>, storyBySlice: ReadonlyMap<string, string>, timeline?: TimelineModel, collapsedStoryIds: ReadonlySet<string> = new Set()): Map<string, StoryLayout> {
  const layouts = new Map<string, StoryLayout>();
  let nextY = STORY_Y;

  for (const story of project.stories) {
    const storySlices = project.slices.filter((slice) => storyBySlice.get(slice.path) === stableStoryId(story));
    const totalSliceWidth = storySlices.reduce((sum, slice) => sum + (sliceMetrics.get(slice.path)?.width ?? MIN_SLICE_WIDTH), 0);
    const collapsed = collapsedStoryIds.has(stableStoryId(story));
    const width = collapsed ? MIN_SLICE_WIDTH : Math.max(totalSliceWidth + Math.max(storySlices.length - 1, 0) * SLICE_GAP_X, MIN_SLICE_WIDTH);
    const maxSliceHeight = Math.max(...storySlices.map((slice) => sliceMetrics.get(slice.path)?.height ?? MIN_SLICE_HEIGHT), MIN_SLICE_HEIGHT);
    const height = collapsed ? STORY_HEADER_HEIGHT : STORY_HEADER_HEIGHT + maxSliceHeight + STORY_PADDING_BOTTOM;
    layouts.set(stableStoryId(story), { x: STORY_X, y: nextY, width, height });
    nextY += height + STORY_GAP_Y;
  }

  if (timeline) {
    let nextX = STORY_X;
    for (const stage of storyStages(project, timeline)) {
      let y = STORY_Y;
      let maxWidth = 0;
      for (const story of stage) {
        const layout = layouts.get(stableStoryId(story))!;
        layout.x = nextX;
        layout.y = y;
        y += layout.height + STORY_GAP_Y;
        maxWidth = Math.max(maxWidth, layout.width);
      }
      nextX += maxWidth + SLICE_GAP_X;
    }
  }
  return layouts;
}

export function positionRow(ids: string[], positions: Map<string, { x: number; y: number }>, origin: { x: number; y: number }, sliceWidth: number, rowY: number, nodeWidth: number): void {
  const width = rowWidth(ids.length, nodeWidth);
  const startX = origin.x + (sliceWidth - width) / 2;
  ids.forEach((id, index) => {
    positions.set(id, { x: startX + index * (nodeWidth + ROW_GAP_X), y: origin.y + rowY });
  });
}

