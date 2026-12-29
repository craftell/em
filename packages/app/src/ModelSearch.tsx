import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ProjectNode } from "./types";
import { searchNodes } from "./searchNodes";

export function ModelSearch({ nodes, onSelect, onJump, blockedBy }: {
  nodes: readonly ProjectNode[];
  onSelect: (id: string) => void;
  onJump: (id: string) => void;
  blockedBy: (id: string) => string | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const results = useMemo(() => searchNodes(nodes, query), [nodes, query]);
  const activeIndex = index < results.length ? index : 0;
  const active = results[activeIndex];
  const open = results.length > 0;
  const change = (value: string) => {
    setQuery(value);
    setIndex(0);
  };

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key !== "/" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [role="textbox"], [contenteditable], .panel')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useLayoutEffect(() => {
    const menu = list.current;
    if (!menu) return;
    const resize = () => {
      menu.style.maxHeight = `${Math.max(0, Math.min(380, window.innerHeight - menu.getBoundingClientRect().top - 12))}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(menu.closest(".toolbar")!);
    window.addEventListener("resize", resize);
    return () => { observer.disconnect(); window.removeEventListener("resize", resize); };
  }, [open]);

  useLayoutEffect(() => {
    list.current?.querySelector(".search-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(node: ProjectNode, jump: boolean) {
    if (jump && blockedBy(node.id)) return;
    if (jump) onJump(node.id);
    else onSelect(node.id);
    change("");
    if (jump) input.current?.blur();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && query) {
      change("");
      input.current?.focus();
    } else if (!active || event.target !== input.current) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setIndex((activeIndex + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter") choose(active, active.type === "slice");
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return <div className="search-box" onKeyDown={onKeyDown}>
    <input ref={input} aria-label="Search event model" aria-keyshortcuts="/" value={query} onChange={(event) => change(event.target.value)}
      aria-controls={active ? "search-results" : undefined} aria-activedescendant={active ? `search-${activeIndex}` : undefined}
      placeholder="Search by name or type  /" />
    {active ? <div ref={list} className="search-results" id="search-results">
      {results.map((node, i) => {
        const slice = node.type === "slice";
        const reason = slice ? blockedBy(node.id) : undefined;
        const context = slice ? [node.storyName, node.stepId].filter(Boolean).join(" · ") : "";
        return <div key={node.id} className={`search-row${active === node ? " search-active" : ""}`}>
          <button type="button" id={`search-${i}`} aria-label={`${node.label} ${node.type}`} aria-description={[context, reason].filter(Boolean).join(". ") || undefined}
            onClick={() => choose(node, false)}>
            <span>{node.label}{context && <span className="search-context">{context}</span>}</span>
            <small>{node.type}</small>
          </button>
          {slice && (reason ? <span className="search-blocked">{reason}</span> : <button type="button" className="search-jump" onClick={() => choose(node, true)}
            aria-label={`移動 ${node.label} ${context}`} title="移動 (Enter)">移動</button>)}
        </div>;
      })}
    </div> : null}
  </div>;
}
