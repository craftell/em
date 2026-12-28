import type { Chip } from "./overview";
import type { ProjectNode } from "./types";

export const STORY_Y = 80;
export const STORY_GAP_Y = 80;
/** The least distance from a Story's top to its Slices or lanes. A name, count and description on one line each fit in it. */
export const STORY_HEADER_HEIGHT = 92;
export const NODE_HEIGHT = 92;
export const GWT_HEIGHT = 170;
export const ROW_GAP = 18;
/** From a Slice's top to its first row, with a title on one line and no scene state. */
export const SLICE_HEADER_HEIGHT = 42;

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
