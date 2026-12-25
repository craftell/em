# Review session and turn changes

The viewer separates the current model, changes since the fixed session baseline, and changes captured for the latest completed feedback request.

## Sub-features

- `diff-current` shows current canonical files.
- `diff-session` compares against the startup Git SHA or labeled snapshot fallback.
- `diff-turn` compares claim-time and reply-time snapshots.
- `diff-versions` exposes old and new node content.
- `diff-connections` marks the node whose YAML lists a changed connection and names it under **Changes**.
- `diff-narrow` keeps the Diff list above **Details** on a window up to 661 pixels wide.
- `diff-frozen` keeps a completed turn unchanged by later file edits.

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
- **Narrow window.** At 390 by 844 pixels, click a **Diff** list row normally in **Session diff**, **Turn diff**, `emviz diff`, and a saved HTML. The **Details** heading for that node shows below the list. At 662 pixels and wider the two panels sit side by side.
- **Evidence.** Save each visible comparison and the read-only session and turn diff responses. Keep the YAML before and after the manual edit.

## Gotchas

- Turn diffs contain all changes between claim and reply, including simultaneous manual edits. They do not establish agent authorship.
- The main script verifies a Git baseline. To verify fallback, seed a separate project without Git and require `baseline.kind` to be `startup` with an explicit fallback label.
- Feedback is disabled in **Turn diff** and for removed or stale nodes.
- A new queued request can temporarily have no turn comparison. Wait for claim and successful reply before asserting a completed turn.
- A later commit must not move the session baseline. Record the initial SHA before making that separate regression case.

## Run record

On 2026-12-25 the **Connections** and **Rename and Slice edits** steps passed with
the built CLI and Chromium on Linux at 1440 by 900 pixels, against a disposable
copy of the repository model and a test agent that used real `poll` and `reply`.
No page errors and no external requests were recorded. The other steps above were
not rerun.

On 2026-12-25 the **Narrow window** step passed for emviz 0.20.2 with the built
CLI and Chromium on Linux, against a disposable copy of the repository model and
a test agent that used real `poll` and `reply`. The other steps above were not
rerun.
