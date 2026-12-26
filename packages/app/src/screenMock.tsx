import React, { useState } from "react";
import type { ProjectNode } from "./types";

const canvasHeight = 84;
const frameGap = 8;
export const canvasMockSpace = canvasHeight + frameGap;

export type MockFailure = "missing" | "unreadable" | "invalid-image" | "file-limit" | "total-limit";

export type MockEntry =
  | { status: "ready"; mime: "image/png" | "image/jpeg" | "image/svg+xml"; base64: string }
  | { status: "unavailable"; reason: MockFailure };

const failureMessages: Record<MockFailure, string> = {
  missing: "File not found",
  unreadable: "File could not be read",
  "invalid-image": "Invalid image",
  "file-limit": "Image exceeds the file size limit",
  "total-limit": "Image exceeds the total size limit"
};

export type CurrentMockTable = {
  bindings: Record<string, string>;
  entries: Record<string, MockEntry>;
};

export type MockView =
  | { kind: "current"; mocks?: CurrentMockTable }
  | { kind: "diff" };

export function mockForScreen(view: MockView, canonicalId: string): { path: string; entry: MockEntry } | undefined {
  if (view.kind !== "current" || !view.mocks) return undefined;
  const path = Object.hasOwn(view.mocks.bindings, canonicalId) ? view.mocks.bindings[canonicalId] : undefined;
  const entry = path && Object.hasOwn(view.mocks.entries, path) ? view.mocks.entries[path] : undefined;
  return path && entry ? { path, entry } : undefined;
}

export function mockForNode(view: MockView, node: ProjectNode) {
  if (node.type !== "screen" || node.screenType !== "user") return undefined;
  return mockForScreen(view, node.canonicalId ?? node.id);
}

export function ScreenMock({ mock, detail = false }: { mock: { path: string; entry: MockEntry }; detail?: boolean }) {
  const [failedSource, setFailedSource] = useState<string>();
  const { entry } = mock;
  const source = entry.status === "ready" && ["image/png", "image/jpeg", "image/svg+xml"].includes(entry.mime) &&
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(entry.base64) && entry.base64.length > 0
    ? `data:${entry.mime};base64,${entry.base64}` : undefined;
  const unavailable = !source || failedSource === source;
  return <section className={detail ? "screen-mock screen-mock-detail" : "screen-mock"} aria-label="Screen mock" style={{ marginTop: frameGap }}>
    <div className="screen-mock-frame" style={{ height: detail ? 112 : canvasHeight }}>
      {unavailable ? <span>Mock unavailable</span> : <img src={source} alt="Screen mock" onError={() => setFailedSource(source)} />}
    </div>
    {detail ? <div className="screen-mock-reference"><code>{mock.path}</code>{unavailable ? <span> · {entry.status === "unavailable" ? failureMessages[entry.reason] : "Image could not be displayed"}</span> : null}</div> : null}
  </section>;
}
