# Trace scene value sources and branches

This journey covers explicit occurrence references in the CLI Current view.
`event_values` are examples, not records of actual events.

## Sub-features

Trace a receiver field to a particular Event occurrence; distinguish absent,
broken, and malformed declarations; inspect branch conditions and bases; navigate
across timelines and return. Confirm edge modes, collapsed stories, lanes, and
Actor filtering. Confirm unchanged legacy YAML, diff, standalone export, and
manual import.

## How to get to it (user POV)

Open a disposable model using the built CLI. Its cart Timeline has two ItemAdded
occurrences with example line IDs L1 and L2, and a removal whose source is L1.
Its stock Timeline has examples 2 and 0; its order Timeline branches to place
or reject and names each stock Event field as a basis. Add separate malformed,
broken, and unspecified examples. Never change the repository Event Model.

## Driving it with Chromium

Select the removal occurrence, inspect the L1 source, navigate to the first
addition and return, checking the original selection, camera position, and
collapsed stories match the state before travel. Open a branch destination in a
different Timeline and verify its occurrence. Select both order destinations
and navigate to their stock bases. Check all three diagnostic states and that an F2 Timeline remains
selectable. Check branch and source edges in Auto, All, and Intra-slice only,
with one and both stories collapsed, both lane views, and an Actor filter.
With cards expanded, verify each stock condition is close to its own arrow and
trace that arrow to the matching place or reject scene. After Fit View at narrow
width and after switching lanes, check both conditions and their complete arrows
remain inside the Canvas.
Compare the same legacy model, diff, export, and imported folder against the
baseline. Record screenshots and command output outside the checkout.

## Gotchas

Use the actual CLI server and disposable model for live proof; the browser
regression may intercept API responses and does not replace it. Do not infer
which scene produced a value from `after`. Verify navigation by occurrence ID,
not display name. This journey is a draft until executed and recorded.
