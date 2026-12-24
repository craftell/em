import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import { formatSceneReference } from "./sceneReference";
import type { ProjectNode } from "./types";

type Scalar = string | number | boolean | null;
type Ref = { occurrenceId: string | null; sourcePath: string; name: string };
type Item = { section: string; index: number; type: string; name: string; values: Record<string, Scalar> | "unreadable" };
type Change = Pick<Item, "section" | "index" | "type" | "name"> & { field: string; before?: Scalar; after: Scalar };
type Freshness = { state: "current" | "changed-elsewhere" | "target-changed" | "target-missing" | "unreadable"; reason?: string };
type Context = { items: Item[]; scene: { occurrenceId: string; state?: { name: string } } | null };
type Result = { kind: "reply" | "clarification"; text: string } | { kind: "unsupported" } | { kind: "rejected" | "error"; reason: string } | { kind: "proposal"; text: string; changes: Change[] };
type View = {
  version: string;
  active?: { ref: Ref; context: Context; pending: boolean; freshness: Freshness; result?: Result };
  saved?: { ref: Ref; context: Context; text: string; changes: Change[]; freshness: Freshness };
  alsoShownIn: string[];
};
const shown = (value: Scalar | undefined) => value === undefined ? "not specified" : JSON.stringify(value);
function freshnessText(state: Freshness["state"], hasProposal: boolean): string | undefined {
  switch (state) {
    case "current": return undefined;
    case "changed-elsewhere": return "The model changed elsewhere. This scenario is unchanged.";
    case "target-changed": return `This scenario changed. ${hasProposal ? "The comparison is based on an earlier version. " : ""}Discard it and start again to ask more.`;
    case "target-missing": return `This scenario can no longer be located uniquely.${hasProposal ? " The comparison is based on an earlier version." : ""}`;
    case "unreadable": return `The current YAML could not be read.${hasProposal ? " The comparison cannot be checked against it." : ""}`;
  }
}

function ExampleItems({ context, changes }: { context: Context; changes?: Change[] }) {
  return <>{context.items.map((item) => {
    const itemChanges = changes?.filter((change) => change.section === item.section && change.index === item.index) ?? [];
    return <article key={`${item.section}-${item.index}`}>
      <h5>{item.section[0].toUpperCase() + item.section.slice(1)} {item.index + 1} · {item.name}</h5>
      {item.values === "unreadable" ? <p>Values could not be read. This item is reference only.</p> : Object.entries(item.values).filter(([field]) => !itemChanges.some((change) => change.field === field)).map(([field, value]) => <p key={field}>{field}: {shown(value)}</p>)}
      {itemChanges.map((change) => <p key={change.field} data-change>{change.field}: <del>{shown(change.before)}</del> → <ins>{shown(change.after)}</ins></p>)}
    </article>;
  })}</>;
}

function ExampleResult({ result }: { result?: Result }) {
  switch (result?.kind) {
    case "reply":
    case "clarification": return <p role="status">{result.text}</p>;
    case "unsupported": return <p role="status">The Agent can only answer about this scenario.</p>;
    case "rejected": return <p role="alert">The answer did not match this scenario ({result.reason}). Nothing was proposed. Ask again.</p>;
    case "error": return <p role="alert">The isolated Agent could not answer ({result.reason}). Check the Agent process and ask again.</p>;
    default: return null;
  }
}

type Active = NonNullable<View["active"]>;
type Saved = NonNullable<View["saved"]>;
type Request = (route: string, body?: object) => Promise<void>;

function ScenarioComposer({ active, saved, message, onMessage, request }: { active?: Active; saved?: Saved; message: string; onMessage: (message: string) => void; request: Request }) {
  const result = active?.result;
  const canAsk = active && ["current", "changed-elsewhere"].includes(active.freshness.state);
  const savedCurrentProposal = saved && result?.kind === "proposal" && saved.text === result.text && JSON.stringify(saved.changes) === JSON.stringify(result.changes);
  return <>
    {canAsk ? <>
      <label htmlFor="example-message">Message about this scenario</label>
      <textarea id="example-message" value={message} maxLength={4000} onChange={(event) => onMessage(event.target.value)} />
      <p>Your message, the scenario name and description, item names, types, positions and values, known field names, scene ID and screen state are sent to the model service through the isolated Agent. After a clarification, your next message also includes the previous message and the Agent's question. The scenario's source file path is not included automatically.</p>
      <button type="button" disabled={!message.trim()} onClick={() => void request("/message", { message })}>Ask about scenario</button>
      {active.pending ? <p role="status">Waiting for the isolated Agent. If the Agent started before emviz was updated, restart it with the current CLI.</p> : null}
    </> : null}
    {result?.kind === "proposal" ? <button type="button" onClick={() => void request("/save", {})}>Save scenario draft</button> : null}
    {saved ? <p role="status">{!active || savedCurrentProposal ? "Draft saved." : "A previous draft is saved."}</p> : null}
    <button type="button" onClick={() => void request("/discard", {})}>Discard scenario consultation</button>
  </>;
}

function ScenarioTarget({ target, active, saved, alsoShownIn, onReturn, message, onMessage, request }: { target: Active | Saved; active?: Active; saved?: Saved; alsoShownIn: string[]; onReturn: (ref: Ref) => void; message: string; onMessage: (message: string) => void; request: Request }) {
  const result = active?.result;
  const showSaved = result?.kind !== "proposal" && Boolean(saved);
  const proposal = result?.kind === "proposal" ? result : saved;
  const notice = freshnessText(target.freshness.state, Boolean(proposal));
  return <>
    <p>Consulting <strong>{target.ref.name}</strong> · {formatSceneReference(target.ref.occurrenceId)}<br /><code>{target.ref.sourcePath}</code></p>
    {alsoShownIn.length ? <p>The same definition is also shown in: {alsoShownIn.map(formatSceneReference).join(", ")}.</p> : null}
    <button type="button" onClick={() => onReturn(target.ref)}>Return to scenario</button>
    {notice ? <p role={target.freshness.state === "changed-elsewhere" ? "status" : "alert"}>{notice}</p> : null}
    {proposal ? <h4>{showSaved ? "Last saved draft" : "Proposed changes"}</h4> : <h4>Scenario at consultation start</h4>}
    {proposal ? <p>{proposal.text}</p> : null}
    <ExampleItems context={target.context} changes={proposal?.changes} />
    <ExampleResult result={result} />
    <ScenarioComposer active={active} saved={saved} message={message} onMessage={onMessage} request={request} />
  </>;
}

function ScenarioSelection({ selected, occurrenceId, revision, modelStale, request }: { selected: ProjectNode; occurrenceId?: string; revision?: string; modelStale: boolean; request: Request }) {
  if (!selected.sourceName || !selected.sourcePath) return <p>Give this scenario a name in the YAML to consult on it.</p>;
  return <>
    <p>Selected: <strong>{selected.label}</strong> · {formatSceneReference(occurrenceId ?? null)}</p>
    <button type="button" disabled={!revision || modelStale} onClick={() => void request("/start", { occurrenceId: occurrenceId ?? null, sourcePath: selected.sourcePath, name: selected.sourceName, revision })}>Start scenario consultation</button>
  </>;
}

function useExampleConsultation(enabled: boolean, token?: string, revision?: string, modelStale?: boolean) {
  const [view, setView] = useState<View>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState<{ source: "action" | "read"; message: string }>();
  const sequence = useRef(0);
  const readSequence = useRef(0);
  const actionsInFlight = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [pending, setPending] = useState(false);
  const request = useCallback(async (route: string, body?: object) => {
    if (!enabled || !token) return;
    const action = body !== undefined;
    if (actionsInFlight.current) return;
    const version = action ? ++sequence.current : sequence.current;
    const readVersion = action ? 0 : ++readSequence.current;
    if (action) { actionsInFlight.current++; setPending(true); setError(undefined); }
    const current = () => version === sequence.current && (action || (readVersion === readSequence.current && !actionsInFlight.current));
    let refresh = false;
    try {
      const payload = action && route !== "/start" ? { ...body, version: viewRef.current?.version } : body;
      const response = await apiFetch("/api/consultation/example" + route, { method: action ? "POST" : "GET", headers: { "X-Emviz-Token": token, "Content-Type": "application/json" }, cache: "no-store", ...(action ? { body: JSON.stringify(payload) } : {}) });
      const result = await response.json();
      if (!response.ok) { refresh = action && response.status === 409; throw new Error(typeof result.error === "string" ? result.error : "The consultation request failed."); }
      if (current()) {
        setView(result as View);
        setError((previous) => action || previous?.source === "read" ? undefined : previous);
        if (route === "/message" || route === "/discard") setMessage("");
      }
    } catch (caught) {
      if (current()) {
        const message = caught instanceof Error ? caught.message : "The consultation request failed.";
        setError((previous) => !action && previous?.source === "action" ? previous : { source: action ? "action" : "read", message });
      }
    } finally {
      if (action) {
        actionsInFlight.current--;
        setPending(false);
        if (refresh) void request("");
      }
    }
  }, [enabled, token]);
  useEffect(() => { void request(""); }, [request, revision, modelStale]);
  useEffect(() => {
    if (!view?.active?.pending) return;
    let stopped = false;
    let timer: number;
    const poll = () => { timer = window.setTimeout(async () => { await request(""); if (!stopped) poll(); }, 250); };
    poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [request, view?.active?.pending]);
  return { view, message, setMessage, error, request, pending };
}

export function ExampleConsultationPanel({ enabled, token, revision, modelStale, node, occurrenceId, onReturn }: { enabled: boolean; token?: string; revision?: string; modelStale: boolean; node?: ProjectNode; occurrenceId?: string; onReturn: (ref: Ref) => void }) {
  const { view, message, setMessage, error, request, pending } = useExampleConsultation(enabled, token, revision, modelStale);
  const { active, saved } = view ?? {};
  const target = active ?? saved;
  const selected = node?.type === "gwt" ? node : undefined;
  if (!enabled || !token || (!selected && !target)) return null;
  return <section className="consultation-panel scenario-consultation" aria-label="Scenario consultation">
    <h3>Scenario consultation</h3>
    <p>Read-only. Review a proposed change to one scenario. This never changes the YAML.</p>
    {!target && selected ? <ScenarioSelection selected={selected} occurrenceId={occurrenceId} revision={revision} modelStale={modelStale || pending} request={request} /> : null}
    {target ? <ScenarioTarget target={target} active={active} saved={saved} alsoShownIn={view?.alsoShownIn ?? []} onReturn={onReturn} message={message} onMessage={setMessage} request={request} /> : null}
    {error ? <p role="alert">{error.message}</p> : null}
  </section>;
}
