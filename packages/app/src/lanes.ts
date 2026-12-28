import { actorOptions, screenActors } from "./actors";
import { ROW_GAP, SLICE_HEADER_HEIGHT, STORY_GAP_Y, STORY_HEADER_HEIGHT, STORY_Y, storyRows, type Columns, type Extent, type ExternalMarker, type LaneBand, type LaneTone, type LayoutCell, type RowPolicy } from "./rows";
import type { EventModelProject, ProjectNode } from "./types";

export type LaneMode = "compact" | "expanded";
/** "off" is the layout of diffs, saved HTML and imported models. Nobody can pick it in Current. */
export type LaneView = "off" | LaneMode;

export type Lane = { readonly id: string; readonly label: string; readonly tone: LaneTone; readonly color?: string; readonly rank: readonly [number, number] };

const LANE_PADDING_Y = 18;
const BAND_PADDING_X = 40;
const SUMMARY_BAND_PADDING_X = 20;

/** With every Story collapsed there are no screens to tell actors apart by place, so their chips share one lane. */
export function laneResolver(project: EventModelProject, mode: LaneMode, overview = false): (node: ProjectNode) => Lane {
  const actorRank = new Map(actorOptions(project).map((actor, index) => [actor.id, index]));
  const domainRank = new Map<string, number>();
  const domains = new Map(project.events.map((event) => [event.name, event.domain]));
  for (const event of project.events) {
    if (event.domain && !domainRank.has(event.domain)) domainRank.set(event.domain, domainRank.size);
  }
  const screenLane = (node: ProjectNode): Lane => {
    if (mode === "compact") return { id: "screens", label: "Screens", tone: "screens", rank: [0, 0] };
    if (overview) return { id: "actors", label: "Actors", tone: "actor", rank: [0, 0] };
    const actors = screenActors(node);
    if (actors.length > 1) return { id: "actors:shared", label: "Shared", tone: "shared", rank: [0, Infinity] };
    if (actors.length === 0) return { id: "actors:unassigned", label: "Unassigned actor", tone: "unassigned", rank: [1, 0] };
    const [actor] = actors;
    return { id: "actor:" + actor.id, label: actor.name, tone: "actor", color: actor.color, rank: [0, actorRank.get(actor.id) ?? actorRank.size] };
  };
  const eventLane = (node: ProjectNode): Lane => {
    if (mode === "compact") return { id: "events", label: "Events", tone: "events", rank: [4, 0] };
    const domain = node.sourceName ? domains.get(node.sourceName) : undefined;
    if (!domain) return { id: "domains:unassigned", label: "Unassigned domain", tone: "unassigned", rank: [5, 0] };
    return { id: "domain:" + domain, label: domain, tone: "domain", rank: [4, domainRank.get(domain)!] };
  };
  return (node) => {
    switch (node.type) {
      case "screen": return screenLane(node);
      case "processor": return { id: "processors", label: "Processors", tone: "system", rank: [2, 0] };
      case "command":
      case "query": return { id: "main", label: "Commands / Queries", tone: "main", rank: [3, 0] };
      case "event": return eventLane(node);
      case "gwt": return { id: "examples", label: "Examples", tone: "examples", rank: [6, 0] };
      case "story":
      case "slice": throw new Error("Containers have no lane: " + node.id);
    }
  };
}

type Span = { readonly x: number; readonly width: number };

/** First-fit rows by X overlap. Input order decides ties, so the result is deterministic. */
export function packRows<T extends Span>(items: readonly T[]): Map<T, number> {
  const rows: Span[][] = [];
  const result = new Map<T, number>();
  for (const item of items) {
    let row = rows.findIndex((placed) => placed.every((other) => item.x + item.width <= other.x || other.x + other.width <= item.x));
    if (row === -1) row = rows.push([]) - 1;
    rows[row].push(item);
    result.set(item, row);
  }
  return result;
}

/** Stories that do not overlap in X share one set of lanes, so a timeline reads across its ranks. */
export function laneRows(laneOf: (node: ProjectNode) => Lane, mode: LaneMode): RowPolicy {
  return (columns: Columns) => {
    const stories = new Map<string, Extent>();
    const slices = new Map<string, Extent>();
    const cells = new Map<LayoutCell, number>();
    const bands: LaneBand[] = [];
    const markers = new Map<ExternalMarker, number>();

    const orphanSlices = columns.slices.filter((slice) => !columns.stories.some((story) => story.id === slice.storyId));
    const trackByBlock = packRows<Span & { id?: string; key?: string }>([...columns.stories, ...orphanSlices]);
    const trackOfStory = new Map<string, number>();
    const trackOfSlice = new Map<string, number>();
    for (const [block, track] of trackByBlock) {
      if (block.id !== undefined) trackOfStory.set(block.id, track);
      else trackOfSlice.set(block.key!, track);
    }
    for (const slice of columns.slices) {
      if (!trackOfSlice.has(slice.key)) trackOfSlice.set(slice.key, trackOfStory.get(slice.storyId!)!);
    }
    const trackOf = (cell: LayoutCell) => trackOfSlice.get(cell.sliceKey ?? "") ?? 0;

    let trackY = STORY_Y;
    for (let track = 0; track < Math.max(1, ...[...trackByBlock.values()].map((value) => value + 1)); track++) {
      const members = columns.cells.filter((cell) => trackOf(cell) === track);
      const visible = members.filter((cell) => !cell.hidden);
      const external = (columns.externalMarkers ?? []).filter((marker) => !marker.hidden && (trackOfSlice.get(marker.sliceKey) ?? 0) === track);
      const left = Math.min(...[...trackByBlock].filter(([, value]) => value === track).map(([block]) => block.x), ...visible.map((cell) => cell.x));
      const right = Math.max(...[...trackByBlock].filter(([, value]) => value === track).map(([block]) => block.x + block.width), ...visible.map((cell) => cell.x + cell.width));
      const lanes = new Map<string, { lane: Lane; cells: (LayoutCell | ExternalMarker)[] }>();
      for (const cell of visible) {
        const lane = laneOf(cell.node);
        const entry = lanes.get(lane.id) ?? { lane, cells: [] };
        entry.cells.push(cell);
        lanes.set(lane.id, entry);
      }
      const systems = [...new Set(external.map((marker) => marker.system))].sort();
      for (const marker of external) {
        const lane: Lane = mode === "compact"
          ? { id: "external", label: "External I/O", tone: "external", rank: [2.5, 0] }
          : { id: `external:${marker.direction}:${marker.system}`, label: `${marker.direction === "in" ? "Input" : "Output"} · ${marker.system}`, tone: "external", rank: [marker.direction === "in" ? 1.5 : 2.5, systems.indexOf(marker.system)] };
        const entry = lanes.get(lane.id) ?? { lane, cells: [] };
        entry.cells.push(marker);
        lanes.set(lane.id, entry);
      }
      // A track of summaries has no slice titles, and its bands end with its Story containers so the lane names keep their room.
      const summaries = columns.stories.every((story) => trackOfStory.get(story.id) !== track || story.summary) &&
        orphanSlices.every((slice) => trackOfSlice.get(slice.key) !== track);
      const bandPadding = summaries ? SUMMARY_BAND_PADDING_X : BAND_PADDING_X;
      const storyHeader = Math.max(STORY_HEADER_HEIGHT, ...columns.stories.filter((story) => trackOfStory.get(story.id) === track).map((story) => story.headerHeight));
      const sliceY = trackY + storyHeader;
      const header = Math.max(SLICE_HEADER_HEIGHT, ...columns.slices.filter((slice) => trackOfSlice.get(slice.key) === track).map((slice) => slice.headerHeight));
      let y = sliceY + (summaries ? 0 : header);
      for (const { lane, cells: laneCells } of [...lanes.values()].sort((a, b) => a.lane.rank[0] - b.lane.rank[0] || (a.lane.rank[1] === b.lane.rank[1] ? 0 : a.lane.rank[1] - b.lane.rank[1]))) {
        const rowByCell = packRows(laneCells);
        const rowHeights: number[] = [];
        for (const [cell, row] of rowByCell) rowHeights[row] = Math.max(rowHeights[row] ?? 0, cell.height);
        const rowY = rowHeights.map((_, row) => y + LANE_PADDING_Y + rowHeights.slice(0, row).reduce((sum, height) => sum + height + ROW_GAP, 0));
        for (const [cell, row] of rowByCell) {
          if ("processorId" in cell) markers.set(cell, rowY[row]);
          else cells.set(cell, rowY[row]);
        }
        const height = LANE_PADDING_Y * 2 + rowHeights.reduce((sum, value) => sum + value, 0) + ROW_GAP * (rowHeights.length - 1);
        bands.push({ key: track + "/" + lane.id, laneId: lane.id, label: lane.label, tone: lane.tone, color: lane.color, x: left - bandPadding, width: right - left + bandPadding * 2, y, height });
        y += height;
      }
      const height = lanes.size ? y - trackY + LANE_PADDING_Y : storyHeader;
      for (const story of columns.stories) {
        if (trackOfStory.get(story.id) === track) stories.set(story.id, { y: trackY, height: story.collapsed && !story.summary ? story.headerHeight : height });
      }
      for (const slice of columns.slices) {
        if (trackOfSlice.get(slice.key) === track) slices.set(slice.key, { y: sliceY, height: Math.max(y - sliceY, SLICE_HEADER_HEIGHT) });
      }
      for (const cell of members) if (!cells.has(cell)) cells.set(cell, sliceY);
      trackY += height + STORY_GAP_Y;
    }
    return { cells, stories, slices, bands, markers };
  };
}

export function rowPolicy(project: EventModelProject, view: LaneView, overview = false): RowPolicy {
  return view === "off" ? storyRows : laneRows(laneResolver(project, view, overview), view);
}
