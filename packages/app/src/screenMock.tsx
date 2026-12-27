import React, { useState } from "react";
import type { CurrentMockTable, MockEntry, MockFailure } from "@emviz/parser/screen-mock-view";
import type { ProjectNode } from "./types";

export type { CurrentMockTable } from "@emviz/parser/screen-mock-view";

const canvasHeight = 84;
const frameGap = 8;
export const canvasMockSpace = canvasHeight + frameGap;

const failureMessages: Record<MockFailure, string> = {
  missing: "File not found",
  unreadable: "File could not be read",
  "invalid-image": "Invalid image",
  "file-limit": "Image exceeds the file size limit",
  "total-limit": "Image exceeds the total size limit",
  "reader-unavailable": "Local image reading is not supported in this environment",
  "decoder-unavailable": "The required image validator is not available",
  "folder-unavailable": "The approved image folder could not be opened",
  "browser-unsupported": "Images from an imported folder are shown only in Chrome and Edge",
  "folder-not-given": "Local images need emviz serve --screen-mock-dir",
  "https-not-enabled": "URL images need emviz serve --screen-mock-https",
  "url-pending": "The image is still downloading",
  "url-blocked": "The URL does not lead to a public address",
  "url-redirected": "The URL redirects. Use the final image URL",
  "url-failed": "The image could not be downloaded",
  "folder-required": "Images are shown only for a model opened with Import folder",
  "check-timeout": "The image check did not finish in time"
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
