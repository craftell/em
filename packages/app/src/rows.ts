import type { Chip } from "./overview";
import type { ProjectNode } from "./types";

export const STORY_Y = 80;
export const STORY_GAP_Y = 80;
/** The least distance from a Story's top to its Slices or lanes. A name, count and description on one line each fit in it. */
export const STORY_HEADER_HEIGHT = 92;
export const NODE_HEIGHT = 92;
export const GWT_HEIGHT = 170;
export const ROW_GAP = 18;
const STORY_PADDING_BOTTOM = 38;
const MIN_SLICE_HEIGHT = 390;
/** From a Slice's top to its first row, with a title on one line and no scene state. */
export const SLICE_HEADER_HEIGHT = 42;
const MAIN_ROW_Y = 154;
const EVENT_ROW_Y = 278;
const GWT_ROW_Y = 408;

/** One drawn card. GWT scenarios of a slice share one summary card, so a cell can carry several node IDs. */
export type LayoutCell = {
  readonly ids: readonly [string, ...string[]];
  readonly node: ProjectNode;
  readonly sliceKey?: string;
  readonly origin: "slice" | "boundary" | "unplaced";
  readonly hidden: boolean;
  readonly x: number;
  readonly width: number;
  readonly height: number;
  readonly chip?: Chip;
};
export type ExternalMarker = {
  readonly processorId: string;
  readonly processorWidth: number;
  readonly processorHeight: number;
  readonly sliceKey: string;
  readonly direction: "in" | "out";
  readonly system: string;
  readonly signals: readonly string[];
  readonly x: number;
  readonly width: number;
  readonly height: number;
  readonly hidden: boolean;
};
/** `headerHeight` runs from the Slice's top to its first row and is at least `SLICE_HEADER_HEIGHT`. */
export type LayoutSlice = { readonly key: string; readonly path: string; readonly storyId?: string; readonly x: number; readonly width: number; readonly headerHeight: number };
/**
 * `x` and `width` span an open Story's Slices, and its container is wider by the same padding on each side. A collapsed Story's `width` is that of its container.
 * `summary` marks a collapsed Story that still shows its chips, so it stands as tall as its lanes.
 * `headerHeight` runs from the Story's top to its Slices or lanes and is at least `STORY_HEADER_HEIGHT`.
 */
export type LayoutStory = { readonly id: string; readonly x: number; readonly width: number; readonly headerHeight: number; readonly collapsed: boolean; readonly summary?: boolean };

export type Columns = {
  readonly stories: readonly LayoutStory[];
  readonly slices: readonly LayoutSlice[];
  readonly cells: readonly LayoutCell[];
  readonly externalMarkers?: readonly ExternalMarker[];
};

export type Extent = { readonly y: number; readonly height: number };
export type LaneTone = "actor" | "shared" | "unassigned" | "system" | "external" | "main" | "domain" | "examples" | "events" | "screens";
export type LaneBand = Extent & {
  readonly key: string;
  readonly laneId: string;
  readonly label: string;
  readonly tone: LaneTone;
  readonly color?: string;
  readonly x: number;
  readonly width: number;
};

export type Rows = {
  readonly cells: ReadonlyMap<LayoutCell, number>;
  readonly stories: ReadonlyMap<string, Extent>;
  readonly slices: ReadonlyMap<string, Extent>;
  readonly bands: readonly LaneBand[];
  readonly markers?: ReadonlyMap<ExternalMarker, number>;
};
export type RowPolicy = (columns: Columns) => Rows;

function sliceCells(columns: Columns): Map<string, LayoutCell[]> {
  const cells = new Map<string, LayoutCell[]>();
  for (const cell of columns.cells) {
    if (cell.origin !== "slice" || !cell.sliceKey) continue;
    cells.set(cell.sliceKey, [...(cells.get(cell.sliceKey) ?? []), cell]);
  }
  return cells;
}

const storyRowY: Record<ProjectNode["type"], number> = {
  story: 0, slice: 0, screen: SLICE_HEADER_HEIGHT, processor: SLICE_HEADER_HEIGHT, query: MAIN_ROW_Y, command: MAIN_ROW_Y, event: EVENT_ROW_Y, gwt: GWT_ROW_Y
};

export const storyRows: RowPolicy = (columns) => {
  const bySlice = sliceCells(columns);
  const headerOffset = new Map<string, number>();
  const screenOffset = new Map<string, number>();
  const sliceHeight = new Map<string, number>();
  for (const slice of columns.slices) {
    const members = bySlice.get(slice.key) ?? [];
    const offset = Math.max(0, ...members.filter((cell) => cell.node.type === "screen").map((cell) => cell.height - NODE_HEIGHT));
    headerOffset.set(slice.key, slice.headerHeight - SLICE_HEADER_HEIGHT);
    screenOffset.set(slice.key, offset);
    sliceHeight.set(slice.key, (members.some((cell) => cell.node.type === "gwt") ? GWT_ROW_Y + GWT_HEIGHT + 36 : MIN_SLICE_HEIGHT) + headerOffset.get(slice.key)! + offset);
  }

  const stories = new Map<string, Extent>();
  const sliceY = new Map<string, number>();
  const nextY = new Map<number, number>();
  for (const story of columns.stories) {
    const inner = Math.max(MIN_SLICE_HEIGHT, ...columns.slices.filter((slice) => slice.storyId === story.id).map((slice) => sliceHeight.get(slice.key)!));
    const y = nextY.get(story.x) ?? STORY_Y;
    const height = story.collapsed ? story.headerHeight : story.headerHeight + inner + STORY_PADDING_BOTTOM;
    stories.set(story.id, { y, height });
    sliceY.set(story.id, y + story.headerHeight);
    nextY.set(story.x, y + height + STORY_GAP_Y);
  }

  const belowStories = Math.max(STORY_Y, ...nextY.values());
  const slices = new Map<string, Extent>();
  for (const slice of columns.slices) {
    slices.set(slice.key, { y: sliceY.get(slice.storyId ?? "") ?? belowStories, height: sliceHeight.get(slice.key)! });
  }

  let boundaryY = STORY_Y;
  const cells = new Map(columns.cells.map((cell) => {
    if (cell.origin === "boundary") {
      const y = boundaryY;
      boundaryY += cell.height + ROW_GAP;
      return [cell, y] as const;
    }
    const top = slices.get(cell.sliceKey ?? "")?.y ?? STORY_Y;
    const below = cell.node.type === "screen" || cell.node.type === "processor" ? 0 : screenOffset.get(cell.sliceKey ?? "") ?? 0;
    return [cell, top + (headerOffset.get(cell.sliceKey ?? "") ?? 0) + storyRowY[cell.node.type] + below] as const;
  }));
  return { cells, stories, slices, bands: [] };
};
