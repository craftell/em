import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import type { ProjectNode } from "./types";

type Draft = {
  id: string;
  sourcePath: string;
  query: string;
  cases: { name: string; before: string; after: string }[];
};
type ConsultationView = {
  active?: {
    nodeId: string;
    sourcePath: string;
    query: string;
    field: string;
    reply?: { kind: "clarification" | "unsupported" | "error"; text: string };
    proposed?: Draft;
    pending: boolean;
    basedOnOlderRevision: boolean;
  };
  saved?: { draft: Draft; basedOnOlderRevision: boolean };
  comparisonUnavailable: boolean;
};

type Props = {
  enabled: boolean;
  token?: string;
  revision?: string;
  modelStale: boolean;
  node?: ProjectNode;
  field?: string;
  nodes: ProjectNode[];
  onFocus: (id: string) => void;
};

export function ConsultationPanel({ enabled, token, revision, modelStale, node, field, nodes, onFocus }: Props) {
  const [view, setView] = useState<ConsultationView>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const sequence = useRef(0);
  const pendingVersion = useRef(0);

  const read = useCallback(async () => {
    if (!enabled || !token) return;
    const version = ++sequence.current;
    try {
      const response = await apiFetch("/api/consultation", { headers: { "X-Emviz-Token": token }, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not read the consultation.");
      if (version === sequence.current) { setView(body as ConsultationView); setError(undefined); }
    } catch (caught) {
      if (version === sequence.current) setError(caught instanceof Error ? caught.message : "Could not read the consultation.");
    }
  }, [enabled, token]);

  useEffect(() => { void read(); }, [read, revision, modelStale]);
  useEffect(() => {
    if (!view?.active?.pending) return;
    const timer = window.setInterval(() => void read(), 250);
    return () => window.clearInterval(timer);
  }, [read, view?.active?.pending]);

  const command = async (action: string, body: object = {}) => {
    if (!token) return;
    const version = ++sequence.current;
    setError(undefined);
    if (action !== "discard") { pendingVersion.current = version; setPending(true); }
    else { pendingVersion.current = 0; setPending(false); }
    try {
      const response = await apiFetch("/api/consultation/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Emviz-Token": token },
        body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "The consultation request failed.");
      if (version === sequence.current) {
        setView(result as ConsultationView);
        if (action === "message" || action === "discard") { setMessage(""); setEditing(false); }
      } else {
        void read();
      }
    } catch (caught) {
      if (version === sequence.current) setError(caught instanceof Error ? caught.message : "The consultation request failed.");
    } finally {
      if (pendingVersion.current === version) { pendingVersion.current = 0; setPending(false); }
    }
  };

  if (!enabled || !token) return null;
  const active = view?.active;
  const saved = view?.saved;
  const selected = node?.type === "query" && node.label === "SubscriptionStatusForCustomerAccount" && field === "latestFailureReason";
  const sourceDraft = active?.proposed ?? saved?.draft;
  const sourceRef = active ?? saved?.draft;
  const targets = sourceRef ? nodes.filter((item) => item.type === "query" && item.label === sourceRef.query && item.sourcePath === sourceRef.sourcePath) : [];
  const showSaved = Boolean(saved && !active?.proposed);
  const justSaved = Boolean(saved && active?.proposed && JSON.stringify(saved.draft) === JSON.stringify(active.proposed));
  if (!selected && !active && !saved) return null;

  return <section className="consultation-panel" aria-label="Subscription consultation">
    <h3>Subscription consultation</h3>
    <p>This review does not write YAML. The separate feedback queue below can request file edits.</p>
    {!active && !saved ? <>
      <p>Select the subscription status query's latestFailureReason field to start.</p>
      <button type="button" disabled={!selected || !revision || modelStale || pending} onClick={() => void command("start", { nodeId: node?.id, revision, field })}>Start consultation</button>
    </> : null}
    {active ? <>
      <p>Consulting <strong>{active.query}.{active.field}</strong> for C-17.</p>
      {!sourceDraft ? targets.length === 1 ? <button type="button" onClick={() => onFocus(targets[0].id)}>Return to source</button> : <p>The source could not be located uniquely. Select it again.</p> : null}
      {active.reply ? <p role="status">{active.reply.text}</p> : null}
      {active.reply?.kind === "clarification" ? <button type="button" disabled={pending} onClick={() => void command("retarget")}>Use customer payment status</button> : null}
      {active.proposed && !editing ? <button type="button" onClick={() => setEditing(true)}>Ask another question</button> : null}
      {!active.proposed || editing ? <>
        <label htmlFor="consultation-message">Consultation message</label>
        <textarea id="consultation-message" value={message} maxLength={4000} onChange={(event) => setMessage(event.target.value)} />
        <p>Your message and limited query context are sent to the isolated Agent.</p>
        <button type="button" disabled={pending || !message.trim()} onClick={() => void command("message", { message })}>Ask Agent</button>
        {active.pending ? <p role="status">Waiting for the isolated Agent.</p> : null}
      </> : null}
    </> : null}
    {sourceDraft ? <>
      <h4>{showSaved ? "Last saved draft" : "Proposed changes"}</h4>
      {justSaved ? <p role="status">Draft saved.</p> : null}
      <p>Source: <code>{sourceDraft.sourcePath}</code> · {sourceDraft.query}</p>
      {view?.comparisonUnavailable ? <p role="alert">The current YAML could not be read. The draft's base cannot be compared.</p> : (active?.proposed ? active.basedOnOlderRevision : saved?.basedOnOlderRevision) ? <p role="alert">This draft is based on an earlier version of the YAML.</p> : null}
      {targets.length === 1 ? <button type="button" onClick={() => onFocus(targets[0].id)}>Return to source</button> : <p>The source could not be located uniquely. Select it again.</p>}
      {sourceDraft.cases.map((item) => <article key={item.name}>
        <h5>{item.name}</h5>
        <p>Before</p><pre>{item.before || "No existing example"}</pre>
        <p>Proposed</p><pre>{item.after}</pre>
      </article>)}
      {active?.proposed ? <button type="button" disabled={pending} onClick={() => void command("save")}>Save draft</button> : null}
      <p>The canonical YAML is not changed by this review.</p>
    </> : null}
    {active || saved ? <button type="button" onClick={() => void command("discard")}>Discard consultation</button> : null}
    {pending ? <p role="status">Waiting for the consultation request.</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}
