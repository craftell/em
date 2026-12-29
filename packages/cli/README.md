# emviz

Interactive visualizer for Event Modeling YAML projects.


## Show Screen Mocks

With emviz 0.21.0 or later on Linux x64, or 0.26.0 or later on macOS and Windows,
grant a directory you manage:

```sh
npx emviz serve . --screen-mock-dir event-model/mocks
```

Use the complete viewer URL. `screen.mock: checkout.svg` resolves below
`paths.event_model_dir/mocks/`. The flag is required, and emviz does not read
outside its argument. The macOS and Windows reader has a weaker guarantee against
files replaced during a read. On an unsupported system or with a missing reader or image
validator, the model opens without reading the affected images. Details gives the
reason. The other CLI modes are unchanged.

With emviz 0.23.0 or later, `screen.mock` can be a public `https://` image URL.
It is downloaded only when you allow it, on any operating system:

```sh
npx emviz serve . --screen-mock-https
```

With emviz 0.22.0 or later, **Import folder** in Chrome or Edge also shows the
chosen folder's Screen Mocks, without the flag. See the
[Screen Mock boundary](https://github.com/craftell/em/blob/main/docs/screen-mock-retrieval.md)
for OS and tool requirements.

With emviz 0.30.0 or later, `serve` also takes `--host <IP>` with either Screen
Mock flag, so another machine on your private network can see the images:

```sh
npx emviz serve . --host "$TAILSCALE_IP" --screen-mock-dir event-model/mocks
```

On macOS and Windows, the files come from a weaker reader, so use `--host` there only with a folder
that nobody else can change while the server runs.

## Viewer commands

```sh
npx emviz
npx emviz .
npx emviz sync .
npx emviz diff HEAD~1
npx emviz diff --from ../old-model --to .
pnpm dlx emviz
```

`emviz [project-dir]` starts the local viewer in the foreground. With no directory, the browser offers manual import. Project mode creates `.event-modeling/graph.json` when the sidecar is missing. `emviz sync` creates or updates the sidecar explicitly.

`emviz --help` lists every command, and `emviz <command> --help` prints the usage of one. An unknown command, a missing folder, or a folder without a model ends with an error. It starts no server and writes no file.

## Host and security

`--host <IP>` and `--host=<IP>` select the listening address for foreground,
`serve`, `open`, and `diff` commands. The default is `127.0.0.1`.

```sh
emviz . --host "$TAILSCALE_IP"
emviz open . --host "$TAILSCALE_IP"
emviz diff HEAD~1 --host "$TAILSCALE_IP"
emviz . --host ::1
```

Use a specific IP assigned to the server machine. IPv4 and IPv6 literals are
supported. IPv6 viewer URLs use brackets. Wildcards such as `0.0.0.0` and `::`,
DNS names, URLs, and scoped IPv6 addresses are rejected. The server does not
discover an address, enable Tailscale, or change firewall rules.

For remote listeners, every API request requires the session capability,
including model reads and session snapshots. The server accepts only the
configured IP and actual listening port in the Host header. An Origin header
must match that exact HTTP origin. This does not authorize other hosts or CORS
origins.

For remote project sessions, the printed `viewerUrl` contains the capability in
a URL fragment. Remote manual-import and diff modes print the complete viewer
link without feedback connection JSON. The browser
removes the fragment and keeps the capability in tab-scoped session storage so
reloads work. Static app files do not contain the capability. Anyone with the
private viewer link can read the model and control its feedback session.
Never post the link or token in shared logs, tickets, screenshots, or public chat.

Use an encrypted private network such as Tailscale with appropriate access rules.
emviz uses plain HTTP. On an ordinary LAN or the public Internet, model data and
capabilities are visible in transit. Do not expose this server through a public
proxy. Close the owned server when finished to invalidate its capability.

Browsers can block clipboard APIs on non-loopback HTTP origins. If a copy button
does not work, select and copy the displayed text manually. Some existing copy
controls do not show a failure message.

CLI `poll`, `reply`, `stop`, and `close` accept a clean HTTP origin using a
concrete IP or the legacy `localhost` alias. They reject credentials, paths,
queries, fragments, DNS destinations, and redirects. Use exactly the returned
`url`; `viewerUrl` is for the browser.

`pnpm dev` starts Vite's manual-import development app. It is separate from the
project server and this CLI option.

## Consultations

A separate subscription consultation supports the `SubscriptionStatusForCustomerAccount.latestFailureReason` example. It asks for the audience, then lets the user review two C-17 payment-status cases, save the proposal, and restore it after closing or restarting the viewer. On supported Linux local ext4 regular files, **Apply to YAML** explicitly writes the two reviewed cases together. This action requires `findmnt` and Python 3 to check the filesystem and attributes; if either check is unavailable, apply is hidden. The viewer compares the displayed draft and all model YAML again before replacement; a mismatch or unsupported file keeps the draft without writing. Do not save the same file from another application at the same time: a save between the final check and replacement can be lost. Power-loss recovery is not guaranteed. Discard removes the saved proposal. Conversation history is not restored and there is no dedicated undo.

A named GWT scenario can also be consulted from its Canvas scene or All stories. The consultation keeps the selected source, scenario and scene fixed while another node is selected. **Return to scenario** restores the original selection. The panel lists other scenes showing the same definition, shows before and after field values, and warns if the target changes or cannot be located. It distinguishes unrelated model changes. Save and discard use a separate scenario draft; scenario proposals cannot be applied to YAML. Unnamed or ambiguous scenarios cannot be consulted.

The user starts a separate consultation Agent. The server does not invoke a model provider. On Linux, the Agent runner requires Python 3, Landlock ABI 3 or later, and the statically linked Codex CLI 0.159.2. Other versions are rejected because the runner relies on this version's refresh-endpoint override. The executable and service must be trusted.

Before each question, a separate read-only Codex run sends a fixed, non-project prompt to the model service. This checks the sign-in and allows Codex to refresh its normal authentication file outside the isolated consultation; it can consume usage or incur charges. It does not send the question or model data. The isolated run receives the question and either limited C-17 context or the selected scenario's name, description, items, values, known fields, scene ID and screen state, without access to the model files or a shell. After a clarification, the next request also includes the immediately preceding user message and Agent question; this exchange is held only for the active session. The source path is not sent. Its refresh endpoint is blocked so a later 401 cannot rotate credentials without saving them. If authentication fails, the consultation asks the user to check their Codex sign-in without displaying the error details. Other operating systems have not been verified. Real model-service behavior depends on the installed Agent, sign-in, network, and service availability.

`emviz open` returns a separate `consultationToken`. Keep it private, as with the feedback token. Set it in `EMVIZ_CONSULT_TOKEN` without putting its value in shell history, then start:

```sh
emviz consult-agent --url "$URL" --project "$PROJECT_DIR" --agent "$CODEX_EXECUTABLE"
```

The project must match the open server. An Agent started with an older CLI cannot receive scenario consultations; restart it with the current CLI. The Agent runner stops on SIGINT or SIGTERM. The regular feedback Agent uses a different capability and can edit YAML; do not use it to apply a consultation proposal.

If a subscription reply exceeds the server's 32 KiB request-body limit, the
viewer reports that the Agent could not answer. Ask again without restarting
`consult-agent`.

Subscription and scenario drafts use separate versioned JSON files outside Git. An empty `.git` directory in an ancestor does not block storage; non-empty `.git` directories and `.git` files do. Linux uses `${XDG_STATE_HOME:-~/.local/state}/emviz/drafts`; macOS uses `~/Library/Application Support/emviz/drafts`; Windows uses `%LOCALAPPDATA%\\emviz\\drafts`. The filename is keyed to the canonical project path, so moving the project does not move its draft. The store is replaceable, but the current format has no migration or multi-server coordination. Process termination recovery was checked; power loss and simultaneous independent servers were not.

## External-agent commands

These commands connect an agent that the user starts separately. The server does not invoke an LLM, call a model provider, or edit canonical YAML on the agent's behalf.

### open

```sh
emviz open <project-dir>
```

Starts a detached server and exits after startup. The default host is `127.0.0.1`.
Standard output contains a JSON object with `url`, `viewerUrl`, `token`, `pid`, and
`next_step`. Open `viewerUrl` in the browser. Use the clean `url` for CLI commands.
The token authorizes feedback operations. The PID identifies the server owned by
this open command.

Keep the token private. Each server has its own in-memory session and history.

### poll

```sh
emviz poll --url "$URL" --token "$TOKEN" --agent "$AGENT_ID"
```

Waits for up to 25 seconds and exits with one JSON result.

- `status: "request"` includes `request` and `next_step`. The request includes its ID, feedback message, selected node reference, source path, source YAML, connected context, and project root. A batch adds `clientBatchId` and an ordered `items` array. Each item includes its captured ID, node ID, reference, revision, message, source path, YAML, and context. The top-level node identifies the first item. The top-level message and context include every item for older agents.
- `status: "timeout"` means no request arrived during this poll. The agent can poll again.
- `status: "stopped"` ends the agent's loop.

An agent uses a stable, unique ID and one foreground poll at a time. It processes each request serially and replies before polling again. A competing agent or a second in-flight poll receives an error.

### reply

```sh
emviz reply "$REQUEST_ID" "$REPLY_TEXT" --url "$URL" --token "$TOKEN" --agent "$AGENT_ID"
```

Completes a claimed request with a reply from the same agent. The agent edits the project's canonical YAML directly before replying. A successful reply freezes the completed turn's after snapshot.

The agent must describe its actual edits and checks. A failed reply does not imply that file edits were rolled back.

### stop

```sh
emviz stop --url "$URL" --token "$TOKEN"
```

Stops feedback and releases waiting polls. The viewer stays open, and files remain unchanged by the stop operation. **Resume session** in the browser reopens feedback. An agent whose poll loop exited must start polling again.

### close

```sh
emviz close --url "$URL" --token "$TOKEN"
```

Closes the owned local server. Its in-memory request history ends with the process. This is the cleanup command for a server started by `open`.

## Feedback limits

The browser's **Add to Queue** holds unsent items. **Send to Agent** submits the entire queue as one request. A session accepts one queued or working request at a time. Another request receives a busy error. A batch accepts 1 to 20 items, at most 4,000 characters per message, and at most 16,000 message characters in total. Replies accept at most 8,000 characters. The batch endpoint has a 128 KiB body limit. Other HTTP request bodies retain the 32 KiB limit. The session retains the latest 20 request records. Legacy single-node retries are recognized while their records remain in visible history. Batch receipts last for the server session, up to 1,000 distinct accepted batches. At capacity, new batches fail until the server restarts. An exact retry remains valid after its visible history row expires, but the old reply is no longer available.

Project feedback reads at most 512 model files and 8 MiB per snapshot. Discovery stops after 10,000 directory entries. Configured sources and symlink targets must stay inside the selected project root. A selected source is limited to 64,000 characters, and connected context to 128,000 characters. Captured context across a batch is limited to 1 MiB.

The additive `POST /api/feedback/batch` accepts `{ clientBatchId, items: [{ id, nodeId, reference, revision, message }] }`. All items must refer to the same current snapshot. Invalid or stale items reject the whole batch before any agent receives it. Reusing an ID with different ordered contents fails. Existing `POST /api/feedback/request` clients remain supported.

Feedback operations require the session token. Loopback viewers obtain the token
from their same-origin session snapshot. Remote viewers use the private
`viewerUrl` described below. The agent passes the token through `--token`.

## Review views

**Current** shows the current model on disk.

**Session diff** compares the current model with a fixed Git baseline captured at startup. If Git cannot provide a usable baseline, the viewer labels the startup snapshot fallback. Later commits do not move the session baseline.

**Turn diff** compares the snapshot at request claim with the snapshot after a successful reply. A batch has one claim, one reply, and one turn diff for all of its items. It remains frozen after completion. Changes made manually during that interval also appear in the turn diff. The diff does not establish authorship.

Feedback is unavailable for removed, stale, or ambiguous selections, for disconnected sessions, and in **Turn diff**. Manual imports and standalone exports remain read-only.

## Slice status

A Slice file may write `status:`. The viewer shows it, counts what is done, and
`emviz diff` lists status changes. See the repository README.

## Agent workflow

The [emviz skill](../../skills/emviz/SKILL.md) gives the full agent procedure.
The existing [em-feedback skill](../../skills/em-feedback/SKILL.md) delegates to it. The agent opens the project, gives the user the URL, polls, handles one request, replies, and polls again.

Idle poll timeouts continue the loop. The agent must stay active or use a supported
continuation mechanism. A detached server does not wake an idle LLM, and a skill
file alone cannot provide background execution.

The agent preserves unrelated file edits and does not commit, reset, or stash automatically. Restarting the server discards history, so an interrupted agent must re-read the project before continuing.

## Verification

The [verify-emviz guide](../../.agents/skills/verify-emviz/SKILL.md) records the executed local real-server feedback journey and the 17 fixture browser cases. The real-server actor journey, two-machine remote-access journey, and the full startup-baseline fallback browser journey remain unexecuted. Those local checks do not start a real LLM. Its browser script starts an isolated project and real CLI processes. It records screenshots, video, a Playwright trace, CLI output, and canonical file contents outside the disposable project.
