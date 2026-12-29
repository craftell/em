import { useRef, useState } from "react";
import type { CanvasSize, CanvasViewport } from "./canvasViewport";
import type { Rect } from "./laneLabel";
import type { toFlow } from "./layout";
import { guideNames, type StorySpan } from "./guideNames";

type GuideNode = ReturnType<typeof toFlow>["nodes"][number];

export type GuideActions = {
  onStory: (id: string, nodeId: string) => void;
  onFocus: () => void;
};

export function StoryGuide({ nodes, pane, view, branchTop, obstacles, actions }: {
  nodes: GuideNode[];
  pane: CanvasSize;
  view: CanvasViewport;
  branchTop: number;
  obstacles: readonly Rect[];
  actions: GuideActions;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<string>();
  const project = (node: GuideNode) => {
    const left = view.x + node.position.x * view.zoom;
    const top = view.y + node.position.y * view.zoom;
    const right = left + (node.measured?.width ?? node.initialWidth ?? 0) * view.zoom;
    const bottom = top + (node.measured?.height ?? node.initialHeight ?? 0) * view.zoom;
    return { left: Math.max(0, left), right: Math.min(pane.width, right), top: Math.max(0, top), bottom: Math.min(pane.height, bottom) };
  };
  const visible = (rect: Rect) => rect.right > rect.left && rect.bottom > rect.top;
  const stories = nodes.flatMap((node) => {
    if (node.hidden || node.data.projectNode.type !== "story" || !node.data.storyId) return [];
    const rect = project(node);
    return visible(rect) ? [{ ...rect, id: node.data.storyId, nodeId: node.id, name: node.data.projectNode.label }] : [];
  }).sort((a, b) => a.left - b.left || a.top - b.top);
  if (pane.width < 80) return null;
  const selected = nodes.find((node) => node.data.selected && !node.data.filteredBy);
  const owner = stories.find((story) => story.id === selected?.data.storyId);
  const mark = selected && !selected.hidden ? project(selected) : owner;
  const target = selected && mark && visible(mark) ? {
    ...mark, id: owner?.id ?? selected.id, nodeId: selected.id, name: selected.data.projectNode.label
  } : undefined;
  if (!stories.length && !target) return null;
  const distance = (story: StorySpan) => Math.hypot((story.left + story.right - pane.width) / 2, (story.top + story.bottom - pane.height) / 2);
  const current = stories.find((story) => story.id === preview) ?? target ?? stories.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  // Stacked scenes share the strip above the branches. The gap between scenes may be only a few pixels high.
  const row = Math.min(branchTop, ...stories.map((story) => story.top), target?.top ?? Infinity);
  const names = guideNames(stories, current, pane.width, [...obstacles, ...stories], row);
  return <div className="story-guide">
    {stories.map((story) => <button key={story.id} type="button" tabIndex={-1} aria-label={`Show Story name: ${story.name}`}
      className={`story-guide-segment${story.id === current.id ? " is-current" : ""}`}
      style={{ left: story.left, width: story.right - story.left, top: story.top - (branchTop < story.top ? 9 : 12) }}
      onPointerMove={(event) => { if (event.pointerType === "mouse" && !event.buttons) setPreview(story.id); }}
      onClick={() => setPreview(story.id)} />)}
    {target && mark && <span className="story-guide-mark" style={{ left: mark.left, top: mark.top, width: mark.right - mark.left, height: mark.bottom - mark.top }} />}
    {names.map(({ story, style }) => <div key={story === current ? "current" : `other:${story.id}`} className="story-guide-slot" style={style}>
      <button type="button" ref={story === current ? primary : undefined} className={`story-guide-name${story === target ? " is-selected" : ""}`}
        title={story.name} aria-keyshortcuts="ArrowLeft ArrowRight" aria-label={`${story === target ? "Focus" : "Open Story"} ${story.name}`}
        onBlur={(event) => { if (!event.relatedTarget?.closest(".story-guide")) setPreview(undefined); }}
        onClick={() => {
          if (story === target) actions.onFocus();
          else actions.onStory(story.id, story.nodeId);
        }}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && preview) {
            event.stopPropagation();
            setPreview(undefined);
          }
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const index = stories.findIndex((item) => item.id === story.id);
          const next = event.key === "ArrowLeft" ? (index < 0 ? stories.length : index) - 1 : index + 1;
          setPreview(stories[next]?.id ?? story.id);
          primary.current?.focus();
        }}><span>{story.name}</span></button>
    </div>)}
  </div>;
}
