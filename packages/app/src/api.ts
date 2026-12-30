/** Values the viewer link carries in its fragment, kept for this tab so that the address bar stays clean. */
const linkKeys = { token: "emviz.viewerToken", review: "emviz.reviewKey" } as const;
const linkValues: Partial<Record<keyof typeof linkKeys, string>> = {};

function readLink(): void {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const names = Object.keys(linkKeys) as (keyof typeof linkKeys)[];
  for (const name of names.filter((name) => fragment.has(name))) {
    const value = fragment.get(name) ?? "";
    linkValues[name] = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
    try {
      if (linkValues[name]) window.sessionStorage.setItem(linkKeys[name], linkValues[name]);
      else window.sessionStorage.removeItem(linkKeys[name]);
    } catch {}
  }
  if (names.some((name) => fragment.has(name))) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  for (const name of names) {
    if (!linkValues[name]) {
      try { linkValues[name] = window.sessionStorage.getItem(linkKeys[name]) ?? undefined; } catch {}
    }
  }
}

// A newer link opened in this tab, after a restart on the same port, differs only in its fragment, and the browser
// does not load the page again for that: the tab would stay on the stopped server's model and keys.
globalThis.window?.addEventListener?.("hashchange", () => {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  if (Object.keys(linkKeys).some((name) => fragment.has(name))) window.location.reload();
});

/** Whether this tab was opened from a link that lets the person apply or discard an Agent's draft. */
export function canReviewDrafts(): boolean {
  readLink();
  return Boolean(linkValues.review);
}

export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(path, window.location.href);
  if (url.origin !== window.location.origin || url.username || url.password || !url.pathname.startsWith("/api/")) {
    throw new Error("API requests must stay on this server.");
  }
  const headers = new Headers(init.headers);
  readLink();
  if (linkValues.token && !headers.has("X-Emviz-Token")) headers.set("X-Emviz-Token", linkValues.token);
  if (linkValues.review) headers.set("X-Emviz-Review", linkValues.review);
  return fetch(url.href, { ...init, headers, redirect: "error" });
}

export function createClientRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}
