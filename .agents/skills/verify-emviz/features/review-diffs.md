# Review session and turn changes

The viewer separates the current model, changes since the fixed session baseline, and changes captured for the latest completed feedback request.

## Sub-features

- `diff-current` shows current canonical files.
- `diff-same-model` gives one folder the same Stories in `emviz serve` and `emviz diff`.
- `diff-session` compares against the startup Git SHA or labeled snapshot fallback.
- `diff-turn` compares claim-time and reply-time snapshots.
- `diff-versions` exposes old and new node content.
- `diff-connections` marks the node whose YAML lists a changed connection and names it under **Changes**.
- `diff-domain` marks an Event whose `domain` changed and names both values under **Changes**.
- `diff-external-io` marks a Processor whose external inputs or outputs changed and names the old and new entries under **Changes**.
- `diff-count` shows on **+N more events** how many of its Events were added, removed and changed.
- `diff-inside` shows on the header of a collapsed Story how many items inside it were added, removed and changed.
- `diff-inside-status` shows there, apart from those numbers, how many Slices inside it have another `status`.
- `diff-opening-status` opens a diff that only changed statuses at the first changed Slice or its collapsed Story.
- `diff-rename` shows a renamed Slice or Story once, with its old and new name.
- `diff-narrow` keeps the Diff list above **Details** on a window up to 661 pixels wide.
- `diff-canvas` keeps the Canvas above the **Diff** list up to 991 pixels wide, and beside it on wider windows.
- `diff-named` names every changed place: nodes in the list, and Timeline, order, Actor and status changes with their values before and after.
- `diff-frozen` keeps a completed turn unchanged by later file edits.
- `diff-private-mock` shows `<hidden>` where a text repeats the Mock URL or protected path of either version.

## How to get to it (user POV)

- Choose **Current**, **Session diff**, or **Turn diff** in **Model view** on the **Agent** tab.
- Open **Details**, select a changed node, and choose **Old version** or **New version**.
- Use added, removed, or changed filters in the diff panel.

## Driving it with Playwright and the CLI

Preconditions:

- Complete both feedback requests in [Send feedback and receive a reply](feedback.md).
- The first batch changes command and query fields. The second batch changes the GWT description.
- The fixture has an initial Git commit.

- **Session.** Click `page.getByRole("group", { name: "Model view" }).getByRole("button", { name: "Session diff", exact: true })`. Both edited nodes appear changed. The baseline label equals the fixture's initial 40-character commit SHA.
- **Versions.** Select **PlaceOrder**. Click the exact **Old version** button in **Node details**. Its fields and source YAML lack `customerId`. Click **New version**. Both include `customerId`.
- **Turn.** On **Agent**, click the exact **Turn diff** button. Open **Details** and select **Duplicate order**. Old and New versions show the respective GWT descriptions. The second turn changes the GWT node and leaves the command unchanged.
- **Freeze.** Add `manualNote: string` to the command after the second reply. **Current** and **Session diff** show it. **Turn diff** stays unchanged and contains no `manualNote`.
- **Filter.** In `page.locator(".diff-counts")`, click the button whose name includes `changed`. The remaining graph contains changed nodes. Use the exact **Show full graph** button to clear the filter.
- **Changed lines.** Select the changed command in the **Diff** list. The list row shows its name, kind and Slice, with no internal ID. **Details** opens, and its **Changes** section lists the added field line with `+` and any removed line with `−`. Select the changed GWT and check its **Then** step.
- **Connections.** In a disposable model, change one list at a time: add and remove a `produces` name, add and remove a `from_events` name, and remove a `reads` and an `executes` name. Each edit puts one row in the **Diff** list, for the Command, the Query or the screen that lists it. **Changes** shows the key and name under **Connections** with `+` or `−`, and **Updated from disk** reads `1 changed` in **Current** and in **Session diff**. Repeat one removal in **Turn diff**, `emviz diff`, and a saved HTML of each.
- **Rename and Slice edits.** Renaming a Query and the `reads` entry counts the Query as one added and one removed, and the screen as changed. Scenarios that name the Query count as changed too. Adding or deleting a Slice adds or removes its nodes and changes none.
- **Event domain.** In a disposable model with a `domain` on several Events, edit only the `domain` of one Event in `event-model/events.yaml`: change it, add it, and remove it, one at a time. `emviz diff` counts one changed node, the Event has the **changed** mark in its new lane, and **Changes** shows the old and new value under **Domain** with `−` and `+`. Check that two equal models show **No node changes.** Repeat the change in **Session diff**, where **Updated from disk** reads `1 changed`, in a saved HTML offline, with the changed filter, and with every Story collapsed.
- **External inputs and outputs.** In a disposable model, declare one input and one output in the `external_io` of the Welcome Email Processor. Then edit only that list, one edit at a time: change a `signal`, a `system` and a `direction`, add an entry, and remove one. `emviz diff` counts one changed node, the Processor, and **Changes** shows the old and new entries under **External input and output** with `−` and `+`. **Old version** lists the old entries. A reorder says **Only the order changed.**, and two equal models show **No node changes.** Repeat one change in **Session diff**, where **Updated from disk** reads `1 changed`, in **Turn diff**, and in a saved HTML offline.
- **Changes inside a count.** In two disposable copies of the repository model, give **Subscription Checkout** six Events in one domain row: change the fields of `PaymentFailed`, and let `CollectPayment` produce one more Event in each copy, each with its own name. Open `emviz diff` and choose **Collapse all stories**. The count reads **+3 more events** with **1 added**, **1 removed** and **1 changed**, has the amber outline, and covers no other chip. A count with no changed Event has no outline and no badge. The marked names and the counts add up to the Events in the **Diff** list. Each filter names or counts only its own kind. Press a badge and confirm that the Story opens. Repeat in **Session diff** and a saved HTML.
- **Changes inside a collapsed Story.** In two disposable copies of the repository model, change one kind of item at a time in `collect-payment.slice.yaml`: a Command field, a Query field, the text of a scenario, the Slice name, and an `external_io` entry of the Processor. For a user screen, remove its `reads` in `view-customer-home.slice.yaml`. Open `emviz diff`, choose **Collapse all stories**, and read the Stories in **Compact** and in **Expanded**. Only the Story of that Slice reads **Inside 1 changed** and has the amber outline. Then combine a Command field, a renamed scenario and a changed Event: the header reads **1 added**, **1 removed** and **2 changed** in both layouts, the numbers match the **Diff** list, and they cover no chip. Each filter leaves only its own number. An open Story has no numbers. Rename the Story too, or keep it in one copy only: the badge on its corner and a green or red outline speak of the Story itself. A changed Slice `status` alone gives none of these numbers; see the next step. Repeat in **Session diff**, **Turn diff** and a saved HTML offline, and check that **Current** has no numbers.
- **Status changes inside a collapsed Story.** In two disposable copies of the repository model, add `status: done` to `collect-payment.slice.yaml` in one copy. In `emviz diff`, choose **Collapse all stories**. In **Compact** and in **Expanded**, only that Story reads **Inside 1 status change** and has the amber outline, and **Changed** stays 0. Then change the status of more Slices, rename one of them and change a Command field: the status number stands beside **changed**, wraps inside the Story and covers no chip. Under each filter and each Actor it equals the Slices that read `old → new` once the Stories are open. Repeat in **Session diff**, **Turn diff** and a saved HTML offline, and check that **Current** has no numbers.
- **Opening at a status change.** In a disposable copy of the repository model, change only `status:` in `collect-payment.slice.yaml` and run `emviz diff` in a window 1000 by 700 pixels. The `old → new` text shows on the Canvas as it opens. Choose **Collapse all stories** and reload: the Story that reads **Inside 1 status change** shows. Also change a Query field in the same file and a status in a Slice to its left: the diagram opens where it does with the field change alone.
- **Renamed Slice.** In a disposable model, change only `slice:` in one Slice file. **Session diff** counts one changed node. The Slice header reads `Old name → New name`, no card or header covers another, and **Changes** lists both names. Add a `status`, then rename again: the header still starts with the baseline name. Change a field and a scenario name in the same file, and only those are marked. Repeat with an 80 character name, with and without spaces: both names wrap inside the Slice and the cards start below them. Check the added, removed and changed filters, a saved HTML offline, **Turn diff**, and `emviz diff`.
- **Renamed Story.** In a disposable model, change only `name:` in one file under `event-model/stories/`. **Session diff** counts one changed node. The Story header reads `Old name → New name`, no Slice or card is marked, and **Changes** lists both names. Rename again: the header still starts with the baseline name. In `emviz diff`, combine the rename with a field change, a renamed Slice, a deleted Slice, and a Slice moved to another Story, one at a time, and only those are marked. Swap the names of two Stories, and both count as changed. Repeat the rename for a Story with an ID in a Feature file. Check the three filters, **Collapse all stories**, a saved HTML offline, and **Turn diff**.
- **Narrow window.** At 390 by 844 pixels, click a **Diff** list row normally in **Session diff**, **Turn diff**, `emviz diff`, and a saved HTML. The **Details** heading for that node shows below the list. At 662 pixels and wider the two panels sit side by side. The [validation journey](canvas-validation.md) covers the end of each panel under the **!** button.
- **Canvas.** At 1024 by 844 pixels, switch from **Current** to **Session diff**. The nodes in the middle of the Canvas stay in the middle. Click **Fit View** where it shows, right of the **Diff** panel. No node is behind the panel. Return to **Current** and check that the camera is back. Repeat **Fit View** in **Turn diff**, `emviz diff`, and a saved HTML. At 320, 680 and 768 pixels, click **Fit View** without forcing the click. Jump to **View Subscription Status** and read the second Actor on the Screen. Check that neither panel covers the zoom controls. Scroll the list below the diagram and open a changed row. This uses the repository example and `test:browser:zoom`.
- **Same model.** In a disposable model, list one Slice in `stories/Billing.yaml` and `stories/account.yaml`. `emviz serve` and `emviz diff <dir> <dir>` both list **Billing** before **account** and give the Slice to **account**.
- **Named changes.** In disposable copies of a small model with one Timeline, make one edit at a time: add a step; change `value_sources`, `event_values`, `screen_state.name`, `examples` and the Timeline `name`; swap two Slices in a Story; change the `notes` of a Command and of a Query. Each `emviz diff` names the Timeline, step and field under **Timeline changes**, the order under **Other changes**, or the Command or Query in the node list with **Notes** in **Changes**. Two equal models show **No node changes.** and neither section. Repeat one edit of each section in **Session diff**, **Turn diff** and a saved HTML offline, and at 390 by 844 pixels.
- **Private Mock values.** In a disposable Git project, commit a user screen with an invented signed `https://` URL in `screen.mock`. Then remove the `mock` line and repeat the URL in the description of a scenario. Run `emviz diff HEAD`. Select the scenario in the **Diff** list: **Changes** ends the added line with `<hidden>`. `/api/model`, `/api/diff`, `/api/validation` and the HTML saved from **Export** do not contain the URL. Repeat with the `mock` line in the working tree only.
- **Evidence.** Save each visible comparison and the read-only session and turn diff responses. Keep the YAML before and after the manual edit.

## Gotchas

- Turn diffs contain all changes between claim and reply, including simultaneous manual edits. They do not establish agent authorship.
- The main script verifies a Git baseline. To verify fallback, seed a separate project without Git and require `baseline.kind` to be `startup` with an explicit fallback label.
- Feedback is disabled in **Turn diff** and for removed or stale nodes. While a draft waits, a fourth view, **Draft diff**, appears and feedback is sent from it.
- A new queued request can temporarily have no turn comparison. Wait for claim and successful reply before asserting a completed turn.
- A later commit must not move the session baseline. Record the initial SHA before making that separate regression case.

## Run record

The **Private Mock values** step passed after emviz 0.31.0 with the built CLI and Chromium on
Linux x64 at 1440 by 900 pixels, against a disposable copy of the repository model. With the
`mock` line in the working tree only, the responses were checked without the browser. On the
build before the change the model response and the saved HTML held the URL. The other steps
were not rerun by hand.

The **Status changes inside a collapsed Story** step passed for emviz 0.29.5 with the built CLI
and Chromium on Linux x64, against disposable copies of the repository model, at 1440 by 900
pixels. The wrapped header was also measured at 390 by 844 pixels. On 0.29.4 such a Story had
no mark in either layout. The other steps were not rerun by hand.

The **Changes inside a collapsed Story** step passed for emviz 0.29.4 with the built CLI and
Chromium on Linux x64, against disposable copies of the repository model, at 1440 by 900
pixels. On 0.29.3 a changed Command left the Story unmarked in both layouts. The other steps
were not rerun by hand.

The **External inputs and outputs** step passed for emviz 0.29.3 with the built CLI and
Chromium on Linux x64, against disposable copies of the repository model, at 1440 by 900
pixels, and at 390 by 844 pixels for one `emviz diff`. It failed on 0.29.2. The other steps
were not rerun by hand.

The **Changes inside a count** step passed for emviz 0.29.2 with the built CLI and Chromium
on Linux x64 at 1440 by 900 pixels, in `emviz diff`, **Session diff** and a
saved HTML. On 0.29.1 the count had no mark. The other steps were not rerun by hand.

The **Event domain** step passed for emviz 0.29.1 with the built CLI and Chromium on
Linux x64, against disposable copies of the repository model, at 1440 by 900 pixels and,
for `emviz diff` and the saved HTML, at 390 by 844 pixels. It failed on 0.29.0. The other
steps were not rerun by hand.

The **Renamed Story** step passed for emviz 0.27.9 with the built CLI and Chromium on
Linux x64 at 1440 by 900 pixels, against disposable copies of the repository model. The
Story with an ID was checked in `emviz diff` only. The other steps were not rerun by hand.

On 2026-12-28 the **Same model** step passed for emviz 0.27.4 with the built CLI on
Linux. The model responses of `serve` and `diff` were compared, and the **Stories**
list of `serve` was inspected in Chromium at 1100 by 700 pixels. The other steps
above were not rerun.

On 2026-12-25 the **Connections** and **Rename and Slice edits** steps passed with
the built CLI and Chromium on Linux at 1440 by 900 pixels, against a disposable
copy of the repository model and a test agent that used real `poll` and `reply`.
No page errors and no external requests were recorded. The other steps above were
not rerun.

On 2026-12-25 the **Narrow window** step passed for emviz 0.20.2 with the built
CLI and Chromium on Linux, against a disposable copy of the repository model and
a test agent that used real `poll` and `reply`. The other steps above were not
rerun.

On 2026-12-25 the **Canvas** step passed for emviz 0.20.3 at 1024 and 1440 pixels
with the built CLI and Chromium on Linux, in **Session diff**, **Turn diff**,
`emviz diff`, and a saved HTML of each session view. The other steps above were
not rerun.

The **Renamed Slice** step passed for emviz 0.27.5 with the built CLI and Chromium on
Linux x64 at 1440 by 900 pixels, against a disposable copy of the repository model.
The field, scenario and 80 character names were checked in `emviz diff` only. The
other steps above were not rerun by hand.
