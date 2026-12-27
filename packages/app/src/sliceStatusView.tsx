import React from "react";
import { sliceState, tallySlices, textColorOn, type SliceState, type SliceStatusDefinition, type SliceTally } from "@emviz/parser/slice-status";
import type { SliceStatusChange } from "./types";

export type SliceStatusViewValue = {
  /** Absent in a diff and for a model without statuses, so no color or count is drawn. */
  definitions?: readonly SliceStatusDefinition[];
  /** Completion by stable Story id. */
  storyTallies: ReadonlyMap<string, SliceTally>;
  /** Diff only, by Slice source path. */
  changes: ReadonlyMap<string, SliceStatusChange>;
};

export const SliceStatusViewContext = React.createContext<SliceStatusViewValue>({ storyTallies: new Map(), changes: new Map() });

const MARKS: Record<Exclude<SliceState["mark"], "unknown">, React.ReactNode> = {
  done: <path d="M2.5 6.4 5 8.9 9.6 3.4" />,
  in_progress: <><circle cx="6" cy="6" r="4.2" /><path d="M6 1.8a4.2 4.2 0 0 1 0 8.4z" fill="currentColor" /></>,
  not_started: <circle cx="6" cy="6" r="4.2" />,
  excluded: <path d="M4.6 3H2.6v6.4H9V7.4M6.6 2.4h3v3M9.4 2.6 5.6 6.4" />,
  unset: <path d="M3 6h6" />
};

export function StatusMark({ mark }: { mark: SliceState["mark"] }) {
  return <svg className="status-mark" data-mark={mark} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
    {mark === "unknown" ? <text x="6" y="10" textAnchor="middle" fontSize="11" fontWeight="800" fill="currentColor" stroke="none">?</text> : MARKS[mark]}
  </svg>;
}

export const paintFor = (color: string): React.CSSProperties => ({ background: color, color: textColorOn(color) });

export function SliceStatusTag({ definitions, status }: { definitions: readonly SliceStatusDefinition[]; status: string | undefined }) {
  const state = sliceState(definitions, status);
  return <span className="slice-status-tag" data-status={state.key}><StatusMark mark={state.mark} />{state.name}</span>;
}

// Done comes first so the filled part of the bar reads as progress.
const METER_ORDER: readonly SliceState["mark"][] = ["done", "in_progress", "not_started", "unset", "unknown"];

function CompletionMeter({ tally }: { tally: SliceTally }) {
  const segments = tally.states.filter((entry) => entry.state.mark !== "excluded")
    .sort((a, b) => METER_ORDER.indexOf(a.state.mark) - METER_ORDER.indexOf(b.state.mark));
  return <span className="completion-meter" aria-hidden="true">
    {segments.map(({ state, count }) => <span key={state.key} data-mark={state.mark} style={{ flexGrow: count, background: state.color }} />)}
  </span>;
}

export function completionText(tally: SliceTally): string {
  return tally.total === 0 ? "対象外" : `完了 ${tally.done}/${tally.total}`;
}

export function StoryCompletion({ tally }: { tally: SliceTally }) {
  return <span className="story-completion">
    <span>{completionText(tally)}</span>
    {tally.total > 0 ? <CompletionMeter tally={tally} /> : null}
  </span>;
}

export function StatusSummary({ tally, shown, filter, onFilter }: {
  tally: SliceTally;
  /** The Slices an Actor filter leaves on screen; absent without one. */
  shown?: SliceTally;
  filter: string | undefined;
  onFilter: (key: string | undefined) => void;
}) {
  const count = (mark: SliceState["mark"]) => tally.states.reduce((sum, entry) => sum + (entry.state.mark === mark ? entry.count : 0), 0);
  const unset = count("unset");
  const excluded = count("excluded");
  return <div className="status-summary">
    <span className="status-completion">
      {shown ? <span className="status-note">全体</span> : null}
      {tally.total === 0 ? <strong>対象外</strong> : <>完了 <strong>{tally.done}/{tally.total}</strong></>}
      {tally.total > 0 ? <CompletionMeter tally={tally} /> : null}
      {unset > 0 ? <span className="status-note">未設定 {unset}</span> : null}
      {excluded > 0 && tally.total > 0 ? <span className="status-note">対象外 {excluded}</span> : null}
    </span>
    <span className="status-filter" role="group" aria-label="Filter by status">
      {shown ? <span className="status-note">Actor に合う件数</span> : null}
      <button type="button" aria-pressed={!filter} onClick={() => onFilter(undefined)}>すべて</button>
      {tally.states.map(({ state, count: number }) =>
        <button type="button" key={state.key} aria-pressed={filter === state.key} onClick={() => onFilter(filter === state.key ? undefined : state.key)}>
          <span className={`status-swatch ${state.color ? "" : "status-swatch-empty"}`} style={state.color ? paintFor(state.color) : undefined}><StatusMark mark={state.mark} /></span>
          {state.key === "unknown" ? "不明" : state.name} <span className="status-count">{shown ? shown.states.find((entry) => entry.state.key === state.key)?.count ?? 0 : number}</span>
        </button>)}
    </span>
  </div>;
}

export function storyTallies(
  definitions: readonly SliceStatusDefinition[] | undefined,
  stories: readonly { id: string; slices: readonly string[] }[],
  slices: readonly { path: string; status?: string }[]
): Map<string, SliceTally> {
  if (!definitions) return new Map();
  const byPath = new Map(slices.map((slice) => [slice.path, slice]));
  return new Map(stories.map((story) => [story.id, tallySlices(definitions, story.slices.flatMap((path) => byPath.get(path) ?? []))]));
}
