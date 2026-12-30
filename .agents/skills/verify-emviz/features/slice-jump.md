# Jump to a Slice and return

## Run the browser checks

From the repository root with Chromium available:

```sh
pnpm build
pnpm --filter @emviz/app test:browser:slice-jump
```

The script starts the built CLI on a disposable copy of the repository model.
It adds a **Visits** Timeline with two steps for **View Customer Home**. The
steps share a Slice definition. Compare the step, not just the Details title.

- At 390 pixels, try each combination of both Stories open or folded, no
  selection or either step selected, and either step as the destination. After
  a jump, only the destination needs to open. Compare Timeline, step, folds
  and viewport transform before the jump, after **Back** and after **Forward**.
- Check **Tab** then **Enter** on the name, **Escape** with results open, `/`
  inside the search field and a composing Enter event. None should move the
  camera. Search `slice` and press **↑** to scroll to the last result.
- With **Visitor** selected under **Actors**, search for **View Subscription
  Status**. Enter must leave the filter, camera and history intact. The result
  should explain why there is no **移動**.
- At 320 pixels, tap **移動** for that Slice without the filter. Check the
  **Subscription Status** card inside the canvas and the Slice name in Details.
  Check that the zoom never drops below the initial overview during the jump.
  Fold Details and jump again. Compare the result with clicking the name and
  using **Focus selected node**. Keep [ordinary selection](select-context.md)
  and [Focus inside a folded Story](canvas-navigation.md) separate.

## Check the view and timing

For visual checks, use a fresh copy of the repository model without **Visits**.
Follow the parent skill's launch, identity and cleanup checks. Start with no
selection. Press **/**, enter **View Subscription Status**, then press **Enter**.
Check the heading and first card between the toolbar and inspector. When they
are too far apart, look for the name in Details. Check **Back** once, then
**Forward**. Repeat with the search box and **移動**.

At 320 × 844, open **Stories** → **Story overview** in CLI Current. Repeat
the jump. Check the first Screen against the zoom controls and the edges of
the canvas, not the bounds of the previous summary chip. With images, wait
for them to load and check again. One **Back** must restore both the folded
Stories and the camera. Compare with **Collapse all stories** in **...**,
which does not move the camera.

Compare the same destination in both builds at 1440 × 900, 390 × 844 and
320 × 844 with light and dark OS preferences. For a build without **移動**,
click the result name, use Focus and count any scrolling needed to read the
heading. Count entering the whole name as one action. Record the actual card,
title and canvas bounds, zoom, action count, time from confirmation to the last
camera change, and intervals between changed frames. Alternate builds five
times. Capture screenshots separately from timings. Use only public examples
in pictures. Browser taps and dispatched composition events do not establish
what a physical touchscreen or a particular IME does.
