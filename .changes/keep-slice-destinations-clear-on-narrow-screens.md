---
bump: patch
---
On narrow screens, the diagram has more room and jumping to a Slice keeps
its first card clear of the zoom buttons. Actor names wrap instead of getting
cut off. In a diff up to 991 pixels wide, the list scrolls below the diagram,
with the change counts first.

## Compatibility

Up to 850 pixels wide, open **...** for **Edges**, **Expand all stories**
and **Collapse all stories**. Search, Back, Forward and Fit View stay in
reach without opening a menu. Wider toolbars and model files are unchanged.
Export again to use the new layout in saved HTML.

## Verification

At 320 × 844 in Chromium on Linux, the repository example had 622 pixels
of diagram height instead of 484. With Details open it had 467 instead of
370. Browser checks covered the menu by keyboard, both ends of a Slice
jump, Back and Forward, Story overview, diffs, saved HTML and folder import.
Physical touchscreens, trackpads and Safari were not tested.
