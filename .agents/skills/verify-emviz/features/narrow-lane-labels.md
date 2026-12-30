# Lane names on a narrow view

The real-CLI journey passed on Linux with Chromium for emviz 0.18.3, compared
with a build of 0.18.2, and for 0.18.4 compared with a build of 0.18.3. It does not cover physical phones, touch panning, or
other browsers. On 2026-12-28 it passed for emviz 0.28.0, compared with a build of 0.27.13.
It has started from **Expanded** since then, because Current no longer hides the lanes.

## How to get to it (user POV)

In a window up to 850 pixels wide, open the Ordering timeline, select a command,
press **Fit View** in **Expanded**, then select **Compact**. At 390 × 844 pixels, Screens and Commands /
Queries are readable without another action. **Expanded** and wider windows place
names as before.

## Drive it

```sh
pnpm build
export EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout
# The baseline: a checkout of the version before the change, installed and built.
EMVIZ_CLI=/path/to/baseline/packages/cli/dist/index.js EMVIZ_RECORD_ONLY=1 \
  node .agents/skills/verify-emviz/scripts/narrow-lane-labels-journey.mjs
EMVIZ_BASELINE=/path/to/that/run/geometry.json \
  node .agents/skills/verify-emviz/scripts/narrow-lane-labels-journey.mjs
```

The script takes the Ordering fixture from
`packages/app/tests/fixtures/ordering.mjs`, opens it with the built CLI, and
cleans up its project, server, and browser. `verification.json` records the
script's source SHA and, separately, the launched CLI's version and source SHA.

In the narrow compact view it checks that switching keeps the camera and
selection, that names appear at once, that no name covers a card, control,
branch condition, or other name after switching and five pans, that no moved
name covers a drawn line, and that a lane with no free space gets no name.

With a baseline it holds the camera Fit View chose to the baseline's zoom and
within 2 pixels. It then moves onto the baseline's camera and checks that manual
Fit View, narrow expanded, and both 1440 × 900 views have the same names,
positions, and branch arrows.

Use a baseline with the same Fit policy for this equality check. From 0.31.0 the space beside the controls depends on the measured lane names.
Across that change, run without `EMVIZ_BASELINE` and inspect both sets of
geometry for containment and overlaps, not identical camera coordinates.

Before the fix, the compact view at 390 × 844 showed 0 names right after
switching and 5 after Fit View.
