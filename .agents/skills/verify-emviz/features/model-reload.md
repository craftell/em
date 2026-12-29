# See model reloads and load failures

Executed on 2026-11-29 at `f2947e6` with the command below. All 8 checks
passed with no page errors, and cleanup removed the disposable project.
Evidence is retained outside the checkout at
`/home/kfukuyama/fm-homes/personal/data/em-emviz-reload-banner/browser/2026-11-29T12-49-30-806Z-fa08c609/`.
The companion skill eval cases are authored only; no agent evaluation has run.

On 2026-12-25 the journey passed for emviz 0.20.4 with 9 checks, including the
320 pixel search in step 4. That check fails when the results open under the
alert.

On 2026-12-27 it passed for emviz 0.21.1 with 9 checks. Step 4 now also checks the
parser's cause in the alert, and that check fails on emviz 0.21.0.

Read the [verification skill](../SKILL.md). Use an isolated project and a
dedicated browser profile. Do not attach to an existing user session.

## Run

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  node .agents/skills/verify-emviz/scripts/model-reload-journey.mjs
```

The script creates a disposable one-slice project with a Git baseline, opens it
with the built CLI, and runs the doctor. Its test agent uses real `poll` and
`reply` child processes and edits only the disposable slice file. It does not
intercept browser requests or inject application state. It closes the browser
and its own server, then removes the project.

## Browser journey

1. Open the model. Select **Register** with search and keep the **Details** tab
   open. Confirm that no canvas notice is shown.
2. Add a field to **Register** and a new **Account** query on disk. Confirm that
   **Updated from disk · 1 changed, 1 added** appears, that only **Register**
   and **Account** are outlined, and that the selection, camera transform, and
   sidebar tab are unchanged. Details must show the new field.
3. Wait. The notice and outlines must clear on their own after about six
   seconds.
4. Break the slice YAML. With **Details** still open, confirm that the
   **Model reload failed** alert shows `path:line:column` matching the session
   API's `errorSource`, shows the parser message, and keeps the last valid
   model on the canvas. No update notice may appear. Set the window to 320 by
   568 pixels, search `register`, and click each result with the mouse where it
   shows. Results open over the alert, and each click must select its node.
5. Restore the last valid content. The alert must clear, and no update notice
   may appear because the shown model did not change.
6. Queue and send feedback on **Register**. The test agent edits the slice and
   replies. Confirm the update notice appears, then open **Turn diff**. The
   update notice must clear, and no post-reply notice may appear yet.
7. Edit the slice by hand after the reply. Confirm that the **Changed after
   reply** notice appears, that **Turn diff** still shows the reply-time model,
   and that no update notice appears. Open **Details**; the notice must remain.
8. Choose **Show Current**. **Current** must be pressed, the notice must clear,
   and Details must show the manual edit.

## Edits that no node carries

Use a disposable Git copy of `event-model` and `.event-modeling`, with
`docs/examples/customer-onboarding.feature.yaml` under
`event-model/features/customer-onboarding/`. Open it with `emviz serve` and
select the Timeline **Customer view**. Make one edit per fresh copy:

- Add a scene with `story: welcome` to **Customer view**: **1 Timeline change**.
- Rename **Customer view**: **1 Timeline change**.
- Change a `screen_state` value of a scene that has a `slice`:
  **1 Timeline change**.
- Swap two Slices in `event-model/stories/subscription-checkout.yaml`:
  **1 other change**.

After each edit, open **Session diff**. **Timeline changes** and **Other
changes** must hold as many rows as the notice counted. A status change still
reads **1 status change**, and a comment added to a YAML file reads
**no node changes**.

On 2026-12-29 these six edits passed for emviz 0.29.9 on Linux with Chromium,
driven by a one-off Playwright script. The model reload journey does not make
them.

## Narrow windows

The script uses one window size. At 390, 768, and 1440 pixels wide, repeat steps
2 and 4 in **Session diff** and step 7 in **Turn diff**. Each notice stays on
screen with no line squeezed to a few letters, and **Show Current** takes a
normal click. Up to 991 pixels the **Diff** panel starts below the notice.

On 2026-12-25 this passed for emviz 0.20.6 with the built CLI and Chromium 149 on
Linux, with a test agent that used real `poll` and `reply`.

## Evidence

Each run keeps numbered screenshots and ARIA snapshots for each step, a
Chromium video, the slice YAML at each stage under `fixture/`,
`stale-session.json`, `doctor.json`, `terminal.json` with redacted tokens, and
`verification.json` with the tested revision and each passed check.

## Gaps

- The original user report's command, version, view, warning text, and manual
  reload are unknown. This journey covers the stale cases fixed here; it does
  not reproduce that report.
- `emviz diff` servers, browser imports, and standalone exports do not reload
  from disk and show none of these notices. They are not exercised here.
- A project opened from a different directory than the edited files is not
  exercised.
- Removed nodes are counted but cannot be outlined because they are no longer
  drawn. The journey does not delete a node.
