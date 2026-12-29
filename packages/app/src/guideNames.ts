import type { Rect } from "./laneLabel";

export type StorySpan = Rect & { id: string; nodeId: string; name: string };

export function guideNames(stories: readonly StorySpan[], priority: StorySpan, paneWidth: number, obstacles: readonly Rect[], row: number) {
  const height = row >= 40 ? 26 : 20;
  const top = Math.max(1, row - height - 14);
  const bottom = top + height;
  const placed: Rect[] = [];
  if (bottom + 2 > row) return [];
  const names = [];
  for (const story of [priority, ...stories.filter((item) => item.id !== priority.id)]) {
    const width = Math.min(paneWidth - 16, story === priority ? 264 : 212);
    const center = (story.left + story.right) / 2;
    const left = Math.max(8, Math.min(center - width / 2, paneWidth - width - 8));
    const right = left + width;
    const overlaps = (rect: Rect) => rect.right + 6 > left && rect.left < right + 6 && rect.top < bottom + 2 && rect.bottom + 2 > top;
    if (placed.some(overlaps) || obstacles.some(overlaps)) continue;
    placed.push({ left, right, top, bottom });
    const justifyContent = center < left + width / 3 ? "flex-start" : center > right - width / 3 ? "flex-end" : "center";
    names.push({ story, style: { left, top, width, height, justifyContent } });
  }
  return names;
}
