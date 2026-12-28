# One-row Details panel on a narrow view

The real-CLI journey passed on Linux with Chromium for emviz 0.19.0, compared
with a build of 0.18.5. It passed again on 2026-12-25 for emviz 0.20.2, compared
with a build of 0.20.1. On 2026-12-28 it passed for emviz 0.28.0 and for 0.29.0 without a baseline.
It does not cover physical phones, touch input, or other browsers.

## How to get to it (user POV)

In CLI Current, a saved Current view or an import, on a window up to 700 pixels wide, keep **Details** selected with
no node and no scenario list open. Only the **Details** and **Agent** tabs remain
at the bottom. Select a node to open Details, and press Escape to return to the
row. While a node other than a GWT scenario is selected, the button next to the
tabs folds Details to the row and opens it again.

## Drive it

```sh
pnpm build
export EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout
# The baseline: a checkout of the version before the change, installed and built.
EMVIZ_CLI=/path/to/baseline/packages/cli/dist/index.js EMVIZ_RECORD_ONLY=1 \
  node .agents/skills/verify-emviz/scripts/compact-idle-details-journey.mjs
EMVIZ_BASELINE=/path/to/that/run/geometry.json \
  node .agents/skills/verify-emviz/scripts/compact-idle-details-journey.mjs
```

Use a baseline of 0.29.0 or later. Before it, the saved view, import and diff had no
lane buttons, and the saved view and import had a lower Details panel while idle.

The script uses the Ordering fixture and a copy of the repository model, and
cleans up its projects, servers, and browser. `geometry.json` records the panel,
tab row, canvas, and camera of each state.

At 390 × 844 and 680 × 900, on the Ordering timeline, it checks that the idle
panel is one tab row, also with a much larger tab font, that the canvas and its
controls end above it, and that selecting and clearing keep the camera. It pans
the drawing away and checks that Fit View brings the cards and both branch arrows
inside the canvas, then uses Validation and both tabs by keyboard and pointer.
It also folds Details over the `reject` step's PlaceOrder, which the open panel
covers completely, and checks that the card shows again at the same camera, still
highlighted as selected. There it drives the button with Enter and Space, selects
the `place` step's occurrence, clears
with Escape, opens Validation and the Agent tab, and enlarges the tab font. It
checks the button at 700 pixels and the unchanged right panel at 701 and 1200.

With the repository model it opens a node, a scenario, scenario consultation, and
the scenario list. It checks the 1200-pixel right panel, the offline export and
manual import (one tab row while idle, the fold button on a selected node), and the
diff view, with and without a selected node, and with a
baseline holds the panel and canvas boxes of the first three to it. In the
390-pixel diff view it holds only the canvas box to the baseline, and checks that
Details is the lower 30% and that a normal click on a **Diff** list row opens it.

`390-reject` and `680-reject` in `geometry.json` give the visible height of the
card before selecting, after selecting, and folded.
`selectedCardInsideCanvas` in `geometry.json` says whether the lowest command
card was still visible after selecting it. The panel does not move the camera.
