---
bump: patch
---
On a window up to 991 pixels wide, **Draft diff** now leaves the same gap between the added, removed and changed counts and the text below them as the other diffs do. The text used to touch the counts.

## Compatibility

Only the spacing in the **Diff** panel of **Draft diff** changes, and only on these narrow windows.

## Verification

Measured in Chromium on Linux x64 with a real server and a scripted agent, at ten widths from 320 to 1440 pixels: the gap is 13 pixels up to 991 pixels wide, as in **Session diff** and **Turn diff**, and no other gap in the panel changed. `pnpm check`, `pnpm test`, and the panel, diff review, validation and feedback browser checks passed.

Not run: macOS, Windows, and browsers other than Chromium.
