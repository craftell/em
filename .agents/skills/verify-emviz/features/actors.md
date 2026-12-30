# Inspect actor tags and filtered flows

DRAFT. The full real-server actor registry-edit journey below remains unexecuted.
Fixture-driven actor cases ran in the app browser suite at `af8f7c8`. The two
sidebar cases passed unchanged after correcting the open Actors layout; both
also passed on clean `main` at `4e27ddd`, confirming a product regression rather
than a test error. The separate navigation case and real-server Chrome capture
check that open actor choices do not cover sidebar controls. This evidence does
not establish the registry-edit, frozen-metadata, or remote journeys below.

Read the [verification skill](../SKILL.md). Use an isolated fixture. Do not attach to an existing user session.

## Screen Actor names

Run `pnpm --filter @emviz/app test:browser:zoom` after building. In the
repository example jump to **View Subscription Status**. Read **Customer**
and **Support Agent** on the **Subscription Status** Screen without scrolling.
Check the last character on the card itself, not in the Actors filter. The
text can be present in the DOM but cut off by the card. Check the same names
in Details after selecting the Screen. This does not exercise registry edits.

## Fixture

Create an actors registry with Visitor and Support, distinct quoted hex colors, and display names. Give one user screen both actors and another only Support. Keep a third screen unassigned.

Connect the first screen's slice through an event to a system slice, then through another event to a second system slice. Add GWT cases to the first slice. Leave both processors without actors.

## Browser journey

1. Open **Actors** in the toolbar. Confirm that both actor names and their color markers appear.
2. Select Visitor. Confirm that the matching user slice, its GWT cases, and its event endpoints remain visible.
3. Confirm that the first system slice has a **Related** label and no actor chip. Confirm that the second system slice stays hidden.
4. Add Support. Confirm OR selection includes the Support screen.
5. Select **Unassigned screens** and verify that it matches only unassigned user screens.
6. Confirm the header counts match the filtered stories, slices, and events, and hidden stories leave no empty layout rows. Clear the selection and confirm that the full graph and its initial layout return.
7. Combine actor selection with a diff filter. Confirm that existing hidden nodes stay hidden and no line has a hidden endpoint.
8. Change an actor ID on a screen. In the diff view, select either the old or new actor and find the changed screen.
9. Change the registry's display name and color. Confirm that **Old version** retains old values and **New version** shows the new values.
10. Export a standalone HTML file. Stop the owned server, open the file, and repeat actor selection.

## Data checks

- Run the parser, validator, graph, and CLI unit suites. Check registry absence, empty registry, custom path, invalid references, and system actor rejection.
- Confirm that a registry-only edit changes the live snapshot revision.
- Complete a feedback turn after a registry edit. Make another registry edit and confirm that **Turn diff** stays frozen.
- Import a legacy project without a registry and confirm that existing actor IDs still appear.

## Evidence

Run `pnpm --filter @emviz/app test:browser`. The GWT case `diff actor filtering preserves former membership and frozen Old version chips` keeps **Actors** open after checking Customer. Type **Screen 0** into **Search event model** and click the result without forcing the click or closing **Actors**. Confirm **Details** shows Customer and Auditor in **Old version** and Admin in **New version**. This fixture-driven case does not verify the full real-server registry journey.

The emviz 0.9.1 release candidate passed all 17 GWT browser cases and the 21 navigation cases in Chromium. A built CLI diff of two copies of the onboarding example also kept the Visitor filter open and checked while selecting **Sign Up** and comparing the Visitor and Support chips.

Capture the initial graph, Visitor selection with its related processor, old and new tags, and the standalone export when running the full journey. Save matching ARIA snapshots, video, trace, commands, and exit codes outside the fixture directory. Mark any unexecuted path explicitly. Do not remove this draft label until the real journey and evidence checks pass.
