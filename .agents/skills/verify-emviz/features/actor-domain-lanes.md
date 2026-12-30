# Actor and Event domain lanes

A preliminary isolated CLI and Chromium run exercised the lane views, a shared screen, explicit domain, Branch/Join, scoped restoration, pan, zoom, and fit. The full journey below covers additional paths.

On 2026-12-27, step 1 passed for emviz 0.24.0 on Linux with Chromium 149. So did
the reload in step 4, for each layout in **All stories**, and the diff and
standalone export. Separate settings per timeline were checked in unit tests only.

On 2026-12-27, step 7 passed for emviz 0.25.0 on Linux x64 with the real CLI and
Chromium, on a three-Story shop at 1440, 680, and 390 pixels and a 40-Story model
with one full and unassigned domain rows.

On 2026-12-27, step 8 passed for emviz 0.25.1 on Linux x64 with the real CLI and
Chromium 149, at 1440 and 680 pixels.

On 2026-12-27, step 9 passed for the 0.26.2 change on Linux x64 with the real CLI
and Chromium 149, at 1440, 680, and 390 pixels. The selection, **Edges**, and
unproduced-Event parts ran at 1440 pixels only. The Timeline part ran with three
Events from outside the Timeline, not with five.

On 2026-12-28, step 10 passed for the 0.27.12 change on Linux x64 with the real CLI
and Chromium, in 29 views with 77 open Stories, at 1440 and 390 pixels. All 77 failed
on 0.27.11.

On 2026-12-28, the parts of steps 1 and 4 about the lane buttons passed for emviz 0.28.0
on Linux x64 with the real CLI and Chromium, at 1440, 1024, 680, and 390 pixels. Browser
storage from a 0.27.13 page with レーンなし picked opened in Expanded. A diff, a saved HTML, and
both kinds of import had the same cards, lines, and camera as in 0.27.13.

## Lanes on every view

Run `pnpm build`, then `pnpm --filter @emviz/app test:browser:lanes-every-view`. It drives
the built CLI with a disposable model through `emviz diff`, a session's **Session diff** and
**Turn diff**, a saved Current and a saved diff opened from disk with no network, and both
kinds of import. It checks the lane names and buttons, where each diff opens, the marks on
collapsed Event names, the names at 390 pixels, and the notice at 320 × 600.

On 2026-12-28 it passed for emviz 0.29.0 on Linux x64 with the built CLI and Chromium.

## Sub-features

Every view offers compact lanes (**Compact**) and expanded lanes (**Expanded**): Current, `emviz diff`, **Session diff**, **Turn diff**, saved HTML, **Import folder** and **Import files**. Expanded lanes separate single-actor, shared, and unassigned screens, and explicitly registered Event domains from unassigned Events. Shared screens remain one node. Compact and expanded preserve selection and camera; preferences are scoped by project and timeline, and a diff shares them with Current.

## How to get to it (user POV)

Open an isolated Event Modeling project with the built CLI as described in the main skill. Use Current and select **Compact** or **Expanded** in the toolbar. Use an isolated copy of the repository Event Model, including Onboarding, Checkout, and the Branch/Join timeline. Add explicit domain identifiers to selected Event Registry entries in the copy and leave others unassigned.

## Driving it with Chromium

1. With empty browser storage, confirm the initial layout is Expanded at 1440, 680, and 390 pixels, with every lane name shown beside the first Story, also for a model with many Stories and for one without actors or domains. Confirm the toolbar offers only Compact and Expanded. Select compact and then expanded; inspect the lanes, nodes, edges, and Details.
2. Select the shared screen through each actor filter. Confirm there is one node and all actor chips remain. Confirm explicit and unassigned Events are distinct, including boundary Events.
3. Pan and zoom, select a node, and switch between compact and expanded. Compare the selected ID and viewport transform. Check selection when switching from Current.
4. Switch timelines and reload. Confirm each project and timeline restores its own lane setting, and that a timeline without a choice opens in Expanded. Pick **レーンなし** in emviz 0.27, open the same project at the same address with the new CLI, and confirm it opens in Expanded and then keeps Compact over a reload. Confirm a diff, a standalone export, and both kinds of import show the lane names and both buttons.
5. At 1440, 680, and 390 pixels, exercise search, Details, pan, zoom, and fit. At 1440 pixels with the standard model, confirm the toolbar menu remains on the search row. At 1024 pixels and with a Timeline at 1440 pixels, search after the toolbar wraps; confirm the entire result list remains visible, including a long identifier and its type, and select a different result in each lane view. Check every edge against the unobscured Canvas. After fit, confirm Ctrl or Command scroll and browser-input pinch zoom in the intended direction. Report browser-input results separately from directly dispatched gesture events; neither establishes a physical trackpad or Safari result. At a readable zoom, focus an explicitly assigned Event and pan until its lane starts offscreen; confirm its domain label remains visible without covering a card. At a readable scale, bring a lane label beside the zoom controls, validation button, and navigation help; confirm it stays visible and clear of each. In Branch/Join, confirm the visible unassigned Event lane has its name.
6. In a Timeline consultation, use Return to source for a node outside the Timeline with the preceding All stories Story collapsed. Confirm selection and camera target the displayed destination. Exercise connections, GWT, consultation, and application using their existing journeys. Record screenshots and node geometry outside the checkout.

7. In Expanded, choose **Stories** → **Story overview**. Confirm one **Actors** row, each Event once in its domain row or **Unassigned domain**, lines only between Events the model connects, no overlapping chips, and a zoom of at least 50% starting at the first Story. Select a chip and check Details; search for an Event counted in **+N more events** and confirm it is named; press that button and confirm the Story opens. Expand one Story and confirm its cards return while the others keep chips. Confirm **Compact** shows headers only.

8. Open a disposable project with three Slices and one Story that lists only the first. Give one of the other two a title of 30 characters or more. In Expanded, Compact, and **Story overview**, confirm that each Slice outside the Story has its own lanes below it and that no card covers a Slice title. Repeat with one actor selected under **Actors**. Confirm the same in a saved HTML, with the Story open and collapsed. In 0.25.0 the title was partly covered in the lanes, and all three Slices shared one spot without lanes.

9. Open a disposable project with two Stories and six Slices that no Story lists. Give these Slices seven Events in one domain, one of them with a name of 30 characters or more. Choose **Stories** → **Story overview**. Confirm that each of the seven Events has a card with its whole name inside its own Slice, that no **+N more events** chip stands outside a Story, that no cards overlap, and that every lane tall enough for a name has one beside it. Select one of these Events and confirm its blue lines and Details. Set **Edges** to **All** and confirm that the reads into the Queries of these Slices are drawn. Add five Events that no command produces and confirm that each has a card left of the Stories, in its domain row. In a Timeline with every Story collapsed, confirm that the Events from outside it have cards too. In 0.25.2 only three of the seven names could be read.

10. Open a disposable project with one Story of one Slice and one Story of three. In Compact and Expanded, in a Timeline, in `emviz diff`, and in a saved HTML, confirm that every Slice of an open Story stays inside it, with the same space on the left and right. In 0.27.11 the last Slice ran past the right edge.

For the filtered collapsed-story regression, include the feature file from
`docs/examples/customer-onboarding.feature.yaml` in the disposable model. In
**All stories** and **Onboarding overview**, choose **All** under **Edges**,
click **Collapse all stories**, and select only **Customer** under **Actors**.
Use the canvas fit control. Check Compact, Expanded, and a saved HTML: the **Register customer**
header stays separate from the other stories and still connects to **View
customer home**. The Timeline continues to show external Events without their
owning stories. This check reproduced overlap before the 0.12.1 fix and passed
after it in Chromium 149 at 1440 × 900, in all six combinations of that version,
which still offered レーンなし in Current.

Run `pnpm --filter @emviz/app test:browser:lanes` for the repository-model browser regression. It uses an intercepted model API and does not replace the real CLI journey.

## Gotchas

A recorded run must name the tested commit and which actions actually passed. Browser storage is origin-scoped, so a changed CLI port may prevent restoration. The authored eval cases are not agent evaluations until they run.
