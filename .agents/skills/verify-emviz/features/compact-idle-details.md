# Idle Details row on a narrow view

The real-CLI journey passed on Linux with Chromium for emviz 0.18.4, compared
with a build of 0.18.3. It does not cover physical phones, touch input, or other
browsers.

## How to get to it (user POV)

In CLI Current on a window up to 700 pixels wide, keep **Details** selected with
no node and no scenario list open. Only the **Details** and **Agent** tabs remain
at the bottom. Select a node to open Details, and press Escape to return to the
row.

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

The script uses the Ordering fixture and a copy of the repository model, and
cleans up its projects, servers, and browser. `geometry.json` records the panel,
tab row, canvas, and camera of each state.

At 390 × 844 and 680 × 900, on the Ordering timeline, it checks that the idle
panel is one tab row, also with a much larger tab font, that the canvas and its
controls end above it, and that selecting and clearing keep the camera. It pans
the drawing away and checks that Fit View brings the cards and both branch arrows
inside the canvas, then uses Validation and both tabs by keyboard and pointer.
With the repository model it opens a node, a scenario, scenario consultation, and
the scenario list. It checks the 1200-pixel right panel, the offline export,
manual import, and the diff view, and with a baseline holds their panel and
canvas boxes to it.

`selectedCardInsideCanvas` in `geometry.json` says whether the lowest command
card was still visible after selecting it. The panel does not move the camera.
