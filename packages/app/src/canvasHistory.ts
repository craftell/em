import { resolveSelection, type NodeSelection } from "./feedbackState";
import type { EventModelProject } from "./types";

export function visiblePlaceSelection(project: EventModelProject, visibleIds: ReadonlySet<string>, selection?: NodeSelection, occurrenceNodes?: readonly { canonicalId?: string; occurrenceId?: string }[], visibleOccurrences?: ReadonlySet<string>) {
  const node = resolveSelection(project, selection);
  if (!node) return undefined;
  if (selection?.occurrenceId) return visibleOccurrences?.has(selection.occurrenceId) && occurrenceNodes?.some((candidate) => candidate.occurrenceId === selection.occurrenceId && candidate.canonicalId === node.id) ? node : undefined;
  return visibleIds.has(node.id) ? node : undefined;
}

export type CanvasPlace = {
  timelineId?: string;
  mapOpen?: boolean;
  collapsed: Set<string>;
  selection?: NodeSelection;
  viewport: { x: number; y: number; zoom: number };
  anchor?: { nodeId: string; x: number; y: number };
};

export type HistoryEntry =
  | { kind: "selection"; selection: NodeSelection }
  | { kind: "place"; place: CanvasPlace }
  | { kind: "viewport"; viewport: CanvasPlace["viewport"] };

export function traverseHistory(
  back: readonly HistoryEntry[],
  forward: readonly HistoryEntry[],
  direction: "back" | "forward",
  current?: HistoryEntry
): { back: HistoryEntry[]; forward: HistoryEntry[]; target?: HistoryEntry } {
  const from = direction === "back" ? back : forward;
  const target = from.at(-1);
  if (!target) return { back: [...back], forward: [...forward] };
  return direction === "back"
    ? { back: back.slice(0, -1), forward: current ? [...forward, current] : [...forward], target }
    : { back: current ? [...back, current] : [...back], forward: forward.slice(0, -1), target };
}
