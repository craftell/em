---
bump: major
---
Feedback from the Agent tab now produces a draft that you review before your YAML changes. The agent edits a copy of the model files. After its reply the canvas shows **Draft diff** with the added and removed lines of each changed node and file, and you choose **Apply** or **Discard**. You can ask for further changes to a waiting draft. **Apply** writes nothing when a file it would change was edited after the request, and names that file. A waiting draft and a sent, unanswered request now survive a restart. This works for every node and any agent that uses the updated skills.

## Compatibility

- The separate consultation for two fixed examples is removed, with the `consult-agent` command and the `consultationToken` that `open` returned. Drafts it saved under `emviz/drafts` are no longer read.
- A poll result gains `draftRoot`, the copy the updated skills edit. `projectRoot` is still the project, so an agent that keeps editing it, as with an older copy of the skills, still gets a **Turn diff** and its edits are applied at once.
- **Apply** and **Discard** work only in a tab opened from the printed `viewerUrl`. That link now ends in a `#review=` key, on loopback too.
- A project opened through a link is read and written where the link led at start, and `projectRoot` names that directory. If the path leads elsewhere later, **Apply** writes nothing until emviz is restarted.
- In **Draft diff**, **Turn diff** and **Session diff**, a private Mock value shows as `<hidden>` wherever it is repeated.
- While a request waits or is being worked on, **Apply** is unavailable.
- Feedback sessions now keep state, including copies of the model files, in the user's emviz state folder. The YAML format is unchanged.
- Known limitation: if the project folder is moved and a different project takes its old location while a proposal is waiting, **Apply** can write into the other project. Decide or discard a waiting proposal before you move or replace a project folder.
- Known limitation: a private Mock value that exists only in a proposal can still appear in the agent's reply text in the browser.

## Verification

Run on the final code, on Linux x64 (WSL2): `pnpm check`, `pnpm test`, `pnpm skills:validate`, `pnpm sample:build`, each Chromium journey in `packages/app/tests` run on its own, and the packaged and portable Screen Mock journeys. The feedback journey uses a real server and covers Discard, a follow-up request, restarts, a refused Apply, Apply, an interrupted Apply that recovers at the next start, a direct edit by an older agent while a draft waits, and the refusal of the session token alone. Unit tests stop an Apply part way, and a bounded check runs every order of send, claim, reply, edit, Apply, Discard and restart up to a fixed length. The agent in these checks is scripted.

Not run: macOS, Windows, power loss, and any real model service.
