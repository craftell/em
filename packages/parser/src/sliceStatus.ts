// The viewer and the Diff run this module in the browser, so it has no runtime dependency.
import type { ModelIssue } from "./types.js";

export const STATUS_CATEGORIES = ["excluded", "not_started", "in_progress", "done"] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

export type SliceStatusDefinition = { id: string; name: string; color: string; countsAs: StatusCategory };

const CATEGORY_COLORS: Record<StatusCategory, string> = {
  excluded: "#9ca3af",
  not_started: "#2563eb",
  in_progress: "#facc15",
  done: "#15752f"
};

const DEFAULT_SLICE_STATUSES: readonly SliceStatusDefinition[] = (
  [["external", "excluded"], ["todo", "not_started"], ["doing", "in_progress"], ["done", "done"]] as const
).map(([id, countsAs]) => ({ id, name: id, color: CATEGORY_COLORS[countsAs], countsAs }));

/**
 * The written value of a Slice file's `status` key. An empty key writes nothing. A value that is not text
 * must never match a status, so it gets a leading space, which no configured key may have. A mapping or a
 * list is not serialized because YAML anchors can make it circular.
 */
export function writtenSliceStatus(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  return typeof value === "object" ? " (not text)" : ` (not text: ${String(value)})`;
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Keeps only what the check below reads, as text or `false` for a value of another type. The config is
 * serialized for the viewer, and YAML anchors can make a written value circular. The pairs keep the written
 * order, which is the order the statuses are listed in.
 */
export function readableStatusConfig(raw: unknown): [string, unknown][] | null {
  if (!(raw instanceof Map)) return null;
  const text = (value: unknown) => value === undefined || typeof value === "string" ? value : false;
  // A null or collection key is no status name: left empty, the key check reports it.
  const name = (id: unknown) => typeof id === "string" || typeof id === "number" || typeof id === "boolean" ? String(id) : "";
  return [...new Map([...raw].map(([id, entry]) => [name(id), entry instanceof Map
    ? { counts_as: text(entry.get("counts_as")), name: text(entry.get("name")), color: text(entry.get("color")) }
    : null]))];
}

/** A written `slice_statuses` replaces the default set. Without one usable entry, the defaults stay. */
function configuredStatuses(raw: unknown): { definitions: readonly SliceStatusDefinition[]; problems: string[] } {
  if (raw === undefined) return { definitions: DEFAULT_SLICE_STATUSES, problems: [] };
  const problems: string[] = [];
  const definitions: SliceStatusDefinition[] = [];
  if (!Array.isArray(raw) || raw.length === 0) {
    problems.push("slice_statuses must be a mapping with at least one status.");
  } else {
    for (const [id, entry] of raw as [string, unknown][]) {
      if (!id.trim() || id !== id.trim()) {
        problems.push("slice_statuses keys must be nonempty strings without surrounding whitespace.");
        continue;
      }
      if (!isMapping(entry)) {
        problems.push(`Status "${id}" must be a mapping with counts_as and optional name and color.`);
        continue;
      }
      const countsAs = STATUS_CATEGORIES.find((category) => category === entry.counts_as);
      if (!countsAs) {
        problems.push(`Status "${id}" counts_as must be one of: ${STATUS_CATEGORIES.join(", ")}.`);
        continue;
      }
      let name = id;
      let color = CATEGORY_COLORS[countsAs];
      if (entry.name !== undefined) {
        if (typeof entry.name !== "string" || !entry.name.trim()) problems.push(`Status "${id}" name must be a nonempty string.`);
        else name = entry.name.trim();
      }
      if (entry.color !== undefined) {
        if (typeof entry.color !== "string" || !/^#[0-9a-f]{6}$/i.test(entry.color)) problems.push(`Status "${id}" color must be a quoted #RRGGBB value.`);
        else color = entry.color.toLowerCase();
      }
      definitions.push({ id, name, color, countsAs });
    }
  }
  return { definitions: definitions.length ? definitions : DEFAULT_SLICE_STATUSES, problems };
}

/**
 * `statuses` is present only when some Slice writes a status. Its absence is what keeps a model
 * without statuses looking and validating as before.
 */
export function resolveSliceStatuses(
  rawConfig: unknown,
  slices: readonly { path: string; status?: string }[]
): { sliceStatuses?: SliceStatusDefinition[]; issues: ModelIssue[] } {
  const { definitions, problems } = configuredStatuses(rawConfig);
  const issues: ModelIssue[] = problems.map((message) => ({ check: "ST2", path: ".event-modeling/config.yaml", message }));
  const written = slices.filter((slice) => slice.status !== undefined);
  for (const slice of written) {
    if (definitions.some((definition) => definition.id === slice.status)) continue;
    issues.push({
      check: "ST1",
      path: slice.path,
      message: `Unknown status "${slice.status}". Use one of: ${definitions.map((definition) => definition.id).join(", ")}.`
    });
  }
  return { ...(written.length ? { sliceStatuses: [...definitions] } : {}), issues };
}

/** How one Slice is shown. `key` identifies the state, for filtering and counting. */
export type SliceState = {
  key: string;
  name: string;
  mark: StatusCategory | "unset" | "unknown";
  color?: string;
};

export const UNSET_STATE: SliceState = { key: "unset", name: "未設定", mark: "unset" };

export function sliceState(definitions: readonly SliceStatusDefinition[], written: string | undefined): SliceState {
  if (written === undefined) return UNSET_STATE;
  const found = definitions.find((definition) => definition.id === written);
  return found
    ? { key: `status:${found.id}`, name: found.name, mark: found.countsAs, color: found.color }
    : { key: "unknown", name: written, mark: "unknown" };
}

export type SliceTally = {
  done: number;
  /** Every Slice except the excluded ones. */
  total: number;
  /** Number of Slices by state key, with the states in the order to list them. */
  states: { state: SliceState; count: number }[];
};

/** Counts each Slice file once, however many places it appears in. */
export function tallySlices(
  definitions: readonly SliceStatusDefinition[],
  slices: readonly { path: string; status?: string }[]
): SliceTally {
  const unique = new Map(slices.map((slice) => [slice.path, sliceState(definitions, slice.status)]));
  const counts = new Map<string, { state: SliceState; count: number }>();
  for (const state of unique.values()) {
    const entry = counts.get(state.key);
    if (entry) entry.count += 1;
    else counts.set(state.key, { state, count: 1 });
  }
  const order = [...definitions.map((definition) => `status:${definition.id}`), "unset", "unknown"];
  const states = [...counts.values()].sort((a, b) => order.indexOf(a.state.key) - order.indexOf(b.state.key));
  const sum = (mark: (value: SliceState["mark"]) => boolean) =>
    states.reduce((total, entry) => total + (mark(entry.state.mark) ? entry.count : 0), 0);
  return { done: sum((mark) => mark === "done"), total: sum((mark) => mark !== "excluded"), states };
}

/**
 * White or the viewer's dark ink, whichever reads better on the color. A mid-tone color can leave both under
 * the 4.5:1 that small text needs; black reaches it there.
 */
export function textColorOn(color: string): "#ffffff" | "#1f2933" | "#000000" {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const white = 1.05 / (luminance + 0.05);
  const ink = (luminance + 0.05) / (0.0226 + 0.05);
  if (Math.max(white, ink) < 4.5) return "#000000";
  return white >= ink ? "#ffffff" : "#1f2933";
}
