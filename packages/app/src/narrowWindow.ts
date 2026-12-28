import { useSyncExternalStore } from "react";

function subscribe(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

/** Whether panels.css lays the window out as narrow. The width itself is written only there. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribe, () => getComputedStyle(document.documentElement).getPropertyValue("--narrow-window").trim() === "1");
}
