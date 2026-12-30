# Compare slice occurrences and screen states

This journey covers a Feature v1 timeline whose `step.slice` entries repeat one
slice definition with different inline `screen_state` values. It also checks a
story-only timeline from the same model.

## Setup

Use a disposable model with one cart slice and one cart story. The cart command
produces `CartUpdated`; its fields include `items`. The lifecycle timeline has
three steps, `add`, `remove`, and `add-again`, each selecting the same slice. The
states are 追加前 with no items, 削除後 with 商品A, and 再追加後 with 商品A and
商品B. Chain the steps with `after`. Add a second, story-only timeline for the
same story. Do not edit the repository Event Model.

## Drive

Build the current app, then run:

```sh
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  pnpm --filter @emviz/app test:browser:occurrences
```

The fixture-driven journey uses the real parser and app in isolated Chromium
contexts at 1440px and 390px. It intercepts only model API responses; it does
not inject Canvas selection state.

1. Choose **Cart lifecycle**. Confirm three slice cards represent one definition,
   in add/remove/add-again order, with 追加前, 削除後, and 再追加後 labels.
2. At 1440px, confirm the header reports one slice definition and three scenes.
   At 390px, confirm the toolbar wraps without horizontal page overflow.
3. Select the screen in the 削除後 card using a normal click. Confirm Details
   shows the 削除後 state with 商品A, the occurrence ID
   `["cart","lifecycle","remove"]`, and the cart slice definition path.
4. Record the viewport transform. Choose 再追加後 under **Same definition**.
   Confirm Details changes to 商品A and 商品B while the viewport transform stays
   unchanged. Confirm the sibling list still has all three scenes.
5. Retain the 1440px and 390px screenshots outside the checkout.
6. At both widths, choose **Expanded** and **Compact** in turn, then open a saved HTML, and
   run Fit View in each. Confirm that the whole name and ID of every state can be read, also a long
   name that wraps, and that no card or lane name covers them.
7. Choose **Legacy cart**. Confirm one story-level slice card, no occurrence-state
   badges, and no scene count. Confirm the original model still loads.

For the existing-operations journey, also check canonical-node navigation, GWT lists and search, collapsed stories, field highlighting, and Query links to nearest preceding Event producer scenes, including a branch join. Record these separately; the fixture above does not cover all of them.

The screenshots and parser/app tests prove the fixture-driven browser behavior,
not a real CLI server or a physical device. For a real-CLI check, open the same
disposable model through the built CLI, repeat steps 1 through 7, and retain new
evidence. Do not describe that check as run unless it actually executes.

For step 6, also use a model whose states wrap to two and three lines, with a Slice
title that wraps and a Slice without a state beside them. Lengthen one state in the
YAML while the viewer is open, collapse and expand Stories, filter by an Actor, and
open a saved HTML offline. On 2026-12-27, on Linux with Chromium, the built 0.26.3
CLI covered 3 to 5 of the 10 to 13 titles, names and IDs in each of these views,
and 0.26.4 covered none.
Steps 1 through 5 and 7 were not repeated against the real CLI.

## Gotchas

Do not force-click a slice group: its visible child nodes can intercept pointer
events. Select the occurrence's screen node instead. Do not replace selection
with an application state setter. A screen-state ID is local to its occurrence;
only the occurrence identity combines feature, timeline, and step IDs.
