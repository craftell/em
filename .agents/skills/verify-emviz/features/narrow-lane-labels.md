# Lane names on a narrow view

The real-CLI journey passed on Linux with Chromium for emviz 0.18.3. It does not
cover physical phones, touch panning, or other browsers.

## How to get to it (user POV)

Open the Ordering timeline at 390 × 844 pixels, press **Fit View** in **現行配置**,
then select **集約** or **展開**. Lane names are readable without another action.

## Drive it

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  node .agents/skills/verify-emviz/scripts/narrow-lane-labels-journey.mjs
```

The script takes the Ordering fixture from
`packages/app/tests/scene-links.browser.mjs`, opens it with the built CLI, and
cleans up its project, server, and browser. It checks that switching keeps the
camera and selection, that names appear at once, that no name covers a card,
control, branch condition, or other name after switching, Fit View, and five
pans, that a lane with no free space gets no name, and that the 1440 × 900 views
still show names with both branch arrows. Screenshots and measured rectangles
are saved with the run.

Before the fix, the compact view at that size showed 0 names right after
switching and 5 after Fit View.
