# Queue feedback and receive a batch reply

A user collects messages about selected nodes in the Agent sidebar. The browser sends them together only after the user chooses Send to Agent.

## Sub-features

- `feedback-tabs` keeps Details inspection separate from Agent controls.
- `feedback-connect` reports the external agent's poll activity.
- `feedback-queue` captures each node, reference, revision, and message without sending.
- `feedback-edit` edits message text or removes an unsent item without changing its target.
- `feedback-send` submits one ordered batch.
- `feedback-retry` preserves the exact batch ID and contents through an uncertain response.
- `feedback-reply` records one reply for the batch and turns the agent's edits into a draft.
- `feedback-draft` shows the draft as **Draft diff**, with its changed files, **Apply** and **Discard**, and keeps it across restarts.

## How to get to it

Select a current node, then open the **Agent** tab in the right sidebar. **Details** remains the default tab and retains source, connections, fields, findings, and GWT inspection.

## Drive with Playwright and the CLI

Use the owned fixture after Doctor passes. Keep one agent ID and one foreground poll.

1. Open `page.getByRole("tab", { name: "Agent", exact: true })`. Before starting the CLI poll, verify **Agent disconnected** even though the viewer refreshes.
2. Run `emviz poll` with the owned URL, token, and agent ID. Verify **Agent connected**.
3. Select **PlaceOrder**. Fill the **Feedback message** textarea in the **Node feedback** form. Click **Add to Queue**.
4. Read the real session snapshot. It must still be idle. Queueing must not release the waiting agent poll.
5. Select **OrderStatus**, open **Agent**, and queue its message. Choose **Refresh**, then reload the page and reopen **Agent**. The **Feedback Queue** region must retain both items without sending.
6. Click **Send to Agent**. The real CLI poll must return one request whose ordered `items` preserve both node IDs, messages, references, and revisions.
7. Verify **Working** and that `projectRoot` is the project. Edit both targets in the draft copy under `draftRoot`, add a comment line to `events.yaml` there, validate, and reply once with the returned request ID.
8. Read the reply under **Latest request** without opening **Feedback history**. Verify the reply text, that the canonical files are unchanged, and that **Draft diff** opens with both edits. At 390 by 664 pixels, **Apply** and **Discard** must show in the **Diff** panel before any scroll. Older requests stay under the closed **Feedback history**.
9. **Changed files** must list the comment that no node shows, and the diff must show a field that the proposal removes. With only the session token, `apply` and `discard` must answer 403, and a tab opened from `url` must have both buttons disabled.
10. Choose **Discard** and compare every YAML file byte for byte with its earlier content. Restart; no draft may return and the `emviz/feedback` state folder must be empty. After every restart open the new `viewerUrl` in the same tab; the page must load again even when only the fragment differs.
11. Propose again. From **Draft diff**, send one more request. Restart the server before answering it; the next poll must return the same request ID. Restart again after the reply; the draft must still show.
12. With the draft waiting, complete a request for **Duplicate order** the way an older skill does, by editing the file under `projectRoot`. **Turn diff** must show it in the Canvas and the draft must remain. In **Draft diff**, **Apply** must write no file and say why.
13. Restore the file and choose **Apply**; every YAML file must equal the earlier content plus the draft. Restart; no draft may return and the state folder must be empty.
14. Complete another turn for **Duplicate order** by editing the file under `projectRoot` and confirm it shows as **Turn diff**.
15. Propose a change to two files. Restart with a `--require` preload that kills the server after it renames the first model file, choose **Apply**, confirm that one file is new and one old, then restart without the preload. Every file must be new, with no `.emviz-` temporary file, no draft and an empty state folder.

The app browser suite verifies Edit, Remove, selection changes, reload recovery, stopped sessions, and an uncertain Send. Its retry case uses intercepted responses and requires identical batch IDs, item IDs, targets, revisions, and messages after reload. It does not replace the real CLI journey. Queue and server unit suites cover stale revisions and whole-batch rejection.

Use **Search event model** and assert the composer heading before queueing an offscreen node. Do not force-click a graph node behind the sidebar. A stale item must stay visible and must not be silently rebased.

For reselection, fill a command draft, press Escape, and click the command center
with ordinary pointer coordinates. Check the composer heading before its value.
Repeat after a session switch and verify that the new session starts empty.

## Evidence

Keep screenshots before Send, while Working, and after the reply. Save the actual CLI request and reply plus before-and-after YAML. Record Details and Agent at desktop and narrow widths. Verify no floating session panel covers the sidebar.

## Limits and failure cases

A batch accepts 1 to 20 items, at most 4,000 characters per message, and 16,000 message characters in total. The batch HTTP body limit is 128 KiB. Other routes retain 32 KiB. Replies accept 8,000 characters.

The server rejects the whole batch if any captured revision or reference changed. A model edit before claim cancels the whole submitted turn. Stop cancels submitted work, the unanswered request included, and preserves a waiting draft and the browser-local queue items. Closing the server preserves the unanswered request too. It cannot stop an external process or undo its edits.

A poll timeout means poll again. An invalid YAML edit causes reply rejection. Fix the file and retry the same reply without repeating edits. Never replace the real CLI journey with intercepted responses.
