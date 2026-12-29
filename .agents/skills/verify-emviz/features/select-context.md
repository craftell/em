# Select model context

Select a graph node to inspect its current reference, source file, and connected nodes before sending feedback.

## Sub-features

- `select-command` opens an ordinary command.
- `select-gwt` opens the actual GWT scenario rather than its summary card.
- `select-source` shows the source path and canonical slice YAML.
- `select-narrow` selects any search result with a normal click on a 320 pixel wide window.
- `select-long-name` shows a whole long name in the **Details** heading, beside **Focus selected node**.
- `select-long-connection` shows a whole long name in the **Connections** list of **Details**.
- `select-long-producer-field` shows a whole long command name under **Event producers** and a whole long field name under **Fields**.
- `select-copy` copies a captured node reference.
- `select-without-moving` preserves the viewport across canvas, search, history,
  and connection selection. [Jump to a Slice](slice-jump.md) covers deliberate camera moves.

## How to get to it (user POV)

- Click a node on the canvas.
- Search by node name in **Search event model** and select its result.
- Click a GWT scenario in its summary.
- Open **All scenarios** from GWT details and choose a scenario.

## Driving it with Playwright

Preconditions:

- Doctor confirms the owned Orders fixture.
- **Current** is selected.
- The initial model snapshot contains command and GWT node IDs.

- **Search.** Fill `page.getByLabel("Search event model", { exact: true })` with `PlaceOrder`. Click `page.locator(".search-results").getByRole("button", { name: "PlaceOrder command", exact: true })`. The complementary region named **Node details** contains `event-model/features/orders/place-order.slice.yaml`.
- **Narrow search.** At 320 by 568 pixels, search for `subscription` in the repository model. Scroll within the list as needed. Click each visible name at the position where it shows, with `page.mouse.click`, and check the **Details** heading. No toolbar button, notice, or Validation button covers a result, and each result can be brought into the window. Repeat in **Session diff** and a saved HTML. `locator.click()` first scrolls clipped containers, so it can pass on a result that starts off screen.
- **Long name.** In the repository model, search `ExistingCustomerForRegistration` and click the result. The heading wraps, every character is inside **Details**, and none is under **Focus selected node**. Repeat in **Session diff** and a saved HTML, at 320, 390, 768, and 1440 pixels wide. `pnpm --filter @emviz/app test:browser:chapter` checks this in **Current**.
- **Long connection.** In the repository model at 320 pixels wide, search `CustomerRegistered` and click the event. Scroll **Details** down with the wheel to `PendingWelcomeEmailsForWelcomeEmailProcessor` under **Connections**. Every character is inside its button, and every button is inside the panel. Click it, and the heading shows that query. Repeat in **Session diff** and a saved HTML. `scrollIntoView` can also move the panel sideways and hide this fault. `pnpm --filter @emviz/app test:browser:chapter` checks this in **Current**.
- **Long producer and field.** The repository model has no name that is long enough. In a disposable copy, rename `RegisterCustomer` to a command name of 66 characters, and give that command and `CustomerRegistered` a field name of 66 characters. At 320 and 1440 pixels wide, select the event and scroll **Details** down only. Every character under **Event producers** and **Fields** is inside its button, and every button is inside the panel. Click the field and check it again, because the selected field is bold and wider. Repeat **Fields** in **Session diff** and a saved HTML. **Event producers** exists only in **Current**. `pnpm --filter @emviz/app test:browser:chapter` checks this in **Current**.
- **Canvas.** Click `page.locator('.react-flow__node[data-id="' + command.id + '"]')`. The same source and reference appear. Use the ID read from the real model, not an assumed slug.
- **GWT.** Search `Duplicate order` and click the exact result `Duplicate order gwt`. Details show the description and Given, When, and Then. Open **All scenarios**, then click the exact scenario button in `page.getByRole("complementary", { name: "GWT scenarios" })`.
- **Viewport.** Record the canvas pan/zoom transform before selecting by canvas, search, Back/Forward history, and incoming/outgoing connection. Assert each selection changes Details without moving the camera. Use the name, not **移動** or Enter in the search field. Hovering a connection must also preserve the transform. Use **Focus selected node** for a deliberate move; on an open Slice check the [first card](slice-jump.md); if its story is collapsed, focus the story summary without expanding unrelated stories. An outside-timeline connection may switch to All stories without automatically fitting. See the [canvas navigation journey](canvas-navigation.md) for edge modes, collapse persistence, and gestures.
- **Copy.** In **Node details**, open the summary containing **Copy for LLM**. Click the button named **Reference Stable em:// node handle**. Read the clipboard through an approved browser clipboard capability and compare it with the visible reference.
- **Evidence.** Capture the action in a trace, then save the details screenshot and ARIA snapshot. Compare the displayed source YAML with the fixture file.

## Gotchas

- The seeded fixture has one GWT scenario. A **+ more** control requires a larger fixture and is not covered by this fixture.
- Ordinary node labels can repeat across slices. Use IDs from the same snapshot together with source paths to verify identity. IDs can change when names collide.
- A diff can contain removed nodes. Select **Current** before checking editable feedback context.
- Clipboard access may need browser permission. Report that path as unverified if the permission is unavailable.

The navigation suite passed the canvas, search, history, connection-click and
hover viewport checks on 2026-10-19 at `af8f7c8`. It also passed explicit focus on
a collapsed same-name legacy story summary. A real-server Chrome pass confirmed
canonical sidebar connections and collapsed focus. Outside-timeline camera
stability was not separately asserted; keep that part of the checklist open.

On 2026-12-25 the **Narrow search** step passed for emviz 0.20.4 with the built CLI
and Chromium on Linux, in **Current**, **Session diff**, and a saved HTML, with a
disposable copy of the repository model. A mouse click selected each of eight
results at 320, 390, 768, and 1440 pixels. With an update notice showing, it did so
in **Current** at the same widths. The other steps above were not rerun.

On 2026-12-27 the **Long name** step passed for emviz 0.26.5 with the built CLI and
Chromium on Linux, in **Current**, **Session diff**, and a saved HTML, with a
disposable copy of the repository model. It covered that name and one of 66
characters at 320, 390, 680, 768, 1024, and 1440 pixels. In 0.26.4 both names were
cut off in all 36 cases. The other steps above were not rerun.

On 2026-12-27 the **Long connection** step passed for emviz 0.26.6 with the built CLI
and Chromium on Linux, in **Current**, **Session diff**, and a saved HTML, with a
disposable copy of the repository model in which one command name has 66 characters.
It read all 2,100 names in the Connections of every node at 320, 390, 680, 768, 1024,
and 1440 pixels. In 0.26.5, 57 of them were cut off. The click was checked in
**Current** only. The other steps above were not rerun.

On 2026-12-27 the **Long producer and field** step passed for emviz 0.26.7 with the
built CLI and Chromium on Linux, in **Current**, **Session diff**, and a saved HTML. It
read every button of both lists on every node, with no field selected and with each field
selected in turn, at 320, 390, 680, 768, 1024, and 1440 pixels. No name was cut off. In
0.26.6, 30 of 384 readings under **Event producers** and 252 of 13,176 under **Fields**
were cut off. A mouse click was checked in **Current** at 320 pixels only. The other steps
above were not rerun.
