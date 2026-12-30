---
bump: patch
---
On a window up to 991 pixels wide, such as a phone, **Draft diff** now shows **Apply** and **Discard** beside the **Diff** heading as soon as the agent replies. They used to start below the edge of the panel, so you had to scroll it to find them.

A message about them, such as why **Apply** wrote nothing, comes right below the buttons.

## Compatibility

On these windows the added, removed and changed counts of **Draft diff** move below the buttons and the text about the proposal. On a phone, scroll the **Diff** panel to see them. Wider windows, **Session diff** and **Turn diff** look the same as before.

## Verification

A real server and a scripted agent, on Linux x64:

- In Chromium at 14 window sizes from 320 to 1440 pixels wide, **Apply** and **Discard** show in full when the draft opens. In 1.0.0 they were cut off at every size up to 991 pixels wide except 768 by 1024.
- In Chromium and in WebKit at 390 by 664 pixels, tapping **Discard** left the YAML as it was and tapping **Apply** wrote the draft.
- The **Diff** panel of the draft at 992 and 1440 pixels wide, and of **Session diff** at 390, 768 and 1440, is the same image as in 1.0.0.

`pnpm check`, `pnpm test`, `pnpm skills:validate` and the browser checks for feedback, diff review, panels, zoom, validation, long panel names, Slice status, timelines, lanes, scenarios and navigation passed.

Not run: a physical phone, Safari, macOS, Windows, and an agent evaluation of the new skill case.
