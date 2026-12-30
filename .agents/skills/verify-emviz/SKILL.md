---
name: verify-emviz
description: >-
  Drive the emviz browser and external-agent CLI against an isolated Event
  Modeling project. Use to verify feedback, current and diff views, session
  lifecycle, and read-only exports with durable browser and file evidence.
---

# Verify emviz

The core feedback journey passed on 2026-10-18 at `d8cb291`, including the merged host-aware API helpers, two-node batches, reload recovery, GWT feedback, frozen diffs, stop, resume, close, and offline export. Screenshots, ARIA snapshots, videos, trace, CLI output, and canonical YAML survived cleanup. Evidence is retained outside the checkout at `/home/kfukuyama/fm-homes/personal/data/emviz-0.5.0/browser/2026-10-18T12-36-22-490Z-cc95f06f/`.

The app browser suite also passed all 17 cases, including queue editing, removal, exact retry after an uncertain response and reload, GWT navigation, and actor fixtures. The full real-server actor journey and two-machine remote-access journey remain unexecuted. Their feature files keep their draft labels.

The [feature timeline journey](features/feature-timelines.md) was executed on 2026-10-19
on top of `ec87e4a` with `pnpm --filter @emviz/app test:browser:timelines`. It passed,
including all seven invalid-input cases and the offline export. It passed again on
2026-10-19 at `0c746e7` for the emviz 0.6.0 release candidate: 1 test, 20 recorded
checks. That run's evidence is retained outside the checkout at
`/home/kfukuyama/fm-homes/personal/data/emviz-0-6-0/timelines/2026-10-19T05-04-48-440Z-79133afe/`.
Selecting a historical timeline in a diff is not tested because the selector is
disabled there.

The [canvas navigation journey](features/canvas-navigation.md) passed 19 Chromium
regression cases on 2026-10-19 at `af8f7c8`, including the original nine cases.
The same revision passed the real-server feedback and timeline journeys. The
existing app browser suite passed all 17 cases on that production code after
correcting its pre-existing offscreen-click harness race. See the journey's run
record for the exact commands and coverage.

A separate `chrome-devtools-axi` pass used a disposable built-CLI project and
confirmed edge modes, canonical sidebar connections, collapse/proxies/reload,
timeline-scoped preferences, explicit collapsed focus, and sidebar hit targets.
Evidence is under
`/home/kfukuyama/fm-homes/personal/data/emviz-canvas-navigation/`.
Navigation recordings and per-case captures are in
`final-navigation/navigation-2026-10-19T08-28-57-057Z/`.
The full real-server actor registry journey, two-machine access, physical
trackpads, native Safari gestures, and real macOS/Windows devices remain
unexecuted. Synthetic gesture checks are not physical-device verification.

The [subscription consultation journey](features/subscription-consultation.md)
passed with a deterministic OS-isolated mock Agent and the built CLI on Linux
on 2026-12-22. The apply journey also exercised explicit C-17 application,
rejection after a separate edit, duplicate requests, and forced termination
before and after replacement with disposable ext4 files. The journey also
records how to check that the same Agent answers the next question after a
reply exceeds the 32 KiB limit. These checks do not verify a real model service
or sign-in.

Read the [feature map](features/README.md) before choosing a journey. Use a checkout containing the feedback implementation.

## Launch

Run from the repository root with Node 20.19 or later and pnpm 10.30.0. Install dependencies and Chromium only when the operator permits installation.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
node --test packages/app/tests/feedback.browser.mjs
```

If dependencies and Chromium already exist, skip their installation commands.

The script creates a fresh temporary Event Modeling project with one story, one slice, one command, one query, one event, and one GWT scenario. It creates a Git commit only in that disposable fixture. It then runs the built CLI's `open` command in a child process.

The detached server binds to an available loopback port. The script verifies the returned PID, session token, project root, populated graph, and fixed baseline SHA before browser actions. The first external CLI poll must make the agent connected.

The script does not start an LLM. Its test agent uses real `poll` and `reply` child processes and edits only the temporary canonical YAML. It does not intercept browser requests or inject application state.

Set `EMVIZ_HEADED=1` to watch Chromium. Set `EMVIZ_EVIDENCE_DIR` to an absolute evidence parent directory when the default repository `artifacts/feedback/` is unsuitable. Each run creates a unique subdirectory.

The script closes its browser and owned server after success or failure. If close fails, it reports the owned PID and leaves the scratch project for recovery. Treat that run as failed until cleanup succeeds.

## Doctor

The script runs a read-only doctor check before driving the browser. For an instance you opened manually, keep its returned URL, token, PID, and disposable project path. Run:

```sh
EMVIZ_TOKEN="$TOKEN" node .agents/skills/verify-emviz/scripts/doctor.mjs "$URL" "$PROJECT" "$PID"
```

The helper checks process liveness, loopback URL, matching token, exact project root, non-stale state, and a populated graph. It prints identity and baseline metadata without the token.

Run doctor whenever the UI looks wrong. Do not drive a server merely because port 5173 answers. Never attach to a user's existing modeling session.

## Drive

Run the complete feedback journey:

```sh
node --test packages/app/tests/feedback.browser.mjs
```

The journey disables the browser's `crypto.randomUUID` API to exercise the shared request-ID helper used on plain HTTP IP origins. This local check does not prove access from another machine.

The journey selects **PlaceOrder** and **OrderStatus** through **Search event model**. It opens **Agent**, uses **Add to Queue** for each node, and proves that queueing, Refresh, and a full page reload do not send. **Send to Agent** releases one real CLI poll with both items. The test agent edits both targets in canonical YAML and replies once. The browser then checks **Session diff** with **Old version** and **New version**.

A second batch targets **Duplicate order**, a GWT scenario. After that reply, the script checks **Turn diff**, makes a later manual file edit, and proves that the completed turn remains frozen. It also exercises browser stop and resume, CLI stop, server close, and a standalone export after shutdown.

Use the exact selectors in the feature files when extending the journey. Treat unreachable controls, missing fixture data, and unexpected disabled states as failures. Do not replace a user action with an internal state setter.

For the existing GWT and standalone regressions, run:

```sh
pnpm --filter @emviz/app test:browser
```

The [actor journey](features/actors.md) adds registry tags, multi-selection, bounded system context, and historical metadata checks. Its browser recording and screenshots remain unexecuted for the actor change.

That older suite uses intercepted API fixtures for many checks. Its pass does not replace the new real-server feedback journey.

## Verify Screen Mock display

Use the [Screen Mock journey](features/screen-mock.md) to check Current,
comparison, and offline export against the local npm package. Keep the
focused browser fixtures separate from proof of native file acquisition.

After a change to `serve --host` with Screen Mocks, run the package journey.
It serves on a non-loopback address added to the isolated loopback link, so it
does not show access from another device.

## Verify folder import

Run the [folder import journey](features/import-folder.md) after changing the
manual-import viewer. It selects disposable copies of the repository model in
Chromium, including a layout with configured Event Registry and Story paths.
The journey uses the built viewer without a feedback session.

## Canvas and story controls

After building the app and CLI, run the [Slice jump journey](features/slice-jump.md)
for explicit search moves and the navigation suite for ordinary selections:

```sh
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  pnpm --filter @emviz/app test:browser:navigation
pnpm --filter @emviz/app test:browser:slice-jump
pnpm --filter @emviz/app test:browser:zoom
```

Include the [narrow toolbar](features/canvas-navigation.md#narrow-toolbar)
and [Screen Actor names](features/actors.md#screen-actor-names) when checking
that a Slice is readable after the jump.

The navigation suite starts its own Vite server and isolated Chromium contexts with
intercepted model fixtures. When `EMVIZ_EVIDENCE_DIR` is set, it saves a video,
screenshot, ARIA snapshot, and viewport measurement per page. `captures.json`
maps artifact IDs to test names. Set `EMVIZ_HEADED=1` for a visible browser.
Do not build during a browser run; Vite can reload the page mid-assertion.

The toolbar reserves its actual wrapped height. Actors choices float over the
canvas without changing that height. The navigation suite checks normal clicks
at 1440, 1280, 1024, and 680px, plus open-Actors sidebar access and unchanged
toolbar height at 1440, 1024, and 680px without camera-transform changes.
At 320px it clicks every search result in **Current** and in a diff.
Never force-click an obscured control to turn a failed journey into a pass.

For the lower-left controls, run the real-CLI
[Canvas validation journey](features/canvas-validation.md). For long names
in **Validation** and **Stories**, run the shared
[long-name check](features/chapter-navigation.md#long-names-in-the-stories-menu).

On 2026-11-07 an isolated real-server timeline run checked the header after
selecting Onboarding overview and the Customer actor. The counts were 3 stories,
3 slices, and 6 events for the timeline, then 2 stories, 2 slices, and 6 events
with the actor selected. Chrome captures before and after the layout fix are in
`/home/kfukuyama/fm-homes/personal/data/emviz-header-counts-actors/`. The full
registry-edit actor journey remains unexecuted.

The same fixture reproduced an Actors dropdown growing the toolbar from 59 to
about 294 pixels. After the fix, Chrome measured 59 pixels in both states and
captured `dropdown-before-open.png` and `dropdown-after-open.png` in that
directory. The navigation suite also checked the overlay at three widths.

Also rerun the existing browser and timeline suites. The
[canvas navigation journey](features/canvas-navigation.md) is the acceptance
checklist, including storage failures, project/timeline isolation, explicit
focus, and platform/device paths. Do not claim every checklist item is automated
or passed merely because the entry point exists.

Choose **All** in **Edge visibility** and **Expand all stories** when a test
compares the complete rendered domain-edge set. Auto hides cross-slice edges
until a slice or node is selected; collapsed stories may replace visible domain
edges with proxies. Neither display choice changes canonical connections.
Sidebar incoming/outgoing connections remain available. Selection, search,
ordinary selection history, connection clicks/hover, and story toggles must not
move the viewport. **Focus selected node** is an explicit camera action. Check
[Fit View and Story names](features/canvas-navigation.md#fit-view-and-story-names)
separately: Back after a fit restores the previous camera.

The distributable skill's new eval cases are authored expectations. Record an
agent-evaluation result only after an actual evaluation run.

## Verify actor and Event domain lanes

Follow the [lane journey](features/actor-domain-lanes.md) for the CLI Current view.

Follow the [narrow lane names journey](features/narrow-lane-labels.md) for lane
names right after switching views on a narrow window.

## Verify the one-row Details panel on a narrow view

Follow the [one-row Details journey](features/compact-idle-details.md) for the
CLI Current lower panel on a narrow window, with nothing selected and folded over
a selected node.

## Verify Processor external input and output lanes

Follow the [external I/O lane journey](features/external-io-lanes.md).
The journey has been run against an isolated model with the real CLI and Chromium.

## Verify slice occurrences and screen states

Follow the [slice occurrence journey](features/slice-occurrences.md) for repeated
Feature v1 definitions, inline screen states, comparison navigation, camera
preservation, narrow widths, and story-only compatibility.

## Verify Story and Event producer navigation

Follow the [Story navigation journey](features/chapter-navigation.md) for CLI
Current. The browser regression uses repository data, but the real CLI journey
is a separate check.

## Verify screen links

The [screen links journey](features/screen-links.md) and
`pnpm --filter @emviz/app test:browser:links` cover external design links.
They passed on 2026-10-19 (see the feature file for the revision and evidence).
Run the real-server journey with:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  node .agents/skills/verify-emviz/scripts/screen-links-journey.mjs
```

The script uses its own disposable project, serves, diff server, and Chromium
profile, and cleans them up. Historical browser passes above do not verify this
feature. The node icon and Details link are exercised separately, with
keyboard access, new-tab destinations, opener isolation, stable canvas state,
old-version diff URLs, and standalone URL dependencies.

The new modeling, lint, extraction, and viewer eval cases are authored
expectations. Do not report them as agent-evaluation passes without a run.

## Verify model reloads

The [model reload journey](features/model-reload.md) covers the canvas notices
for a failed reload, an update from disk, and a Turn diff older than the files.
It passed 8 checks on 2026-11-29 at `f2947e6`; see the feature file for the
evidence location and gaps. Run it with:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  node .agents/skills/verify-emviz/scripts/model-reload-journey.mjs
```

The script uses its own disposable project, server, test agent, and Chromium
profile, and cleans them up. It edits only the disposable slice file.

## Evidence

The script prints its run directory. The default is `artifacts/feedback/<run-id>/`, outside the disposable project.

Each successful run must retain:

- Screenshots before feedback submission, while working, after replies, in diff views, after stop, and in the standalone export.
- Matching ARIA snapshots and a Chromium video under `video/`.
- `trace.zip` with user actions and resulting browser state.
- `terminal.json` with commands, standard output, standard error, and exit codes. Redact both session and consultation tokens, including in the output from `open`.
- Canonical slice YAML before edits, after each reply, and after the later manual edit.
- `doctor.json`, `diffs.json`, the exported HTML, and `verification.json`.

Inspect both the browser result and files. A reply alone does not prove that YAML changed. A screenshot alone does not prove that a request reached the external CLI.

Open the trace with:

```sh
pnpm exec playwright show-trace artifacts/feedback/<run-id>/trace.zip
```

Replace `<run-id>` with the actual directory printed by the run. Keep traces private while the server is alive because traces can include its temporary session token. Close the server before sharing artifacts, and inspect them for secrets first.

Report the exact command, revision tested, outcome, artifact directory, and any untested feature-map entry. Never substitute generated images for captured browser screenshots.

## Cleanup

The test uses `emviz stop` to release waiting polls and `emviz close` to stop only the server that its own `open` command created. It closes Playwright before checking that video and trace files exist. It removes the disposable project only after server shutdown.

For a manually opened verification instance:

```sh
node packages/cli/dist/index.js stop --url "$URL" --token "$TOKEN"
node packages/cli/dist/index.js close --url "$URL" --token "$TOKEN"
```

Confirm that the owned URL no longer answers. Remove only the fixture directory you created. Do not kill processes by name, reset the repository, or delete the evidence directory.

Wrap CLI close calls with `closeVerificationSession` from
[`scripts/verify-emviz-session.mjs`](../../../scripts/verify-emviz-session.mjs).
The error reports the owned PID and an exit code, signal, or missing exit status.
Do not print the original subprocess error or command line.

If the test reports a cleanup error, retain the fixture path and the owned PID.
Resolve that exact instance before rerunning. A failed cleanup remains a failed verification.

## Helpers

- `packages/app/tests/feedback.browser.mjs` runs the real-server journey through Node's test runner.
- `scripts/model-reload-journey.mjs` runs the real-server reload notice journey.
- `scripts/doctor.mjs` checks an already opened verification instance without mutation.

Both scripts have executable entry points. Use the explicit `node` commands above for consistent behavior.

After a successful real run, update the tested revision and evidence location above. Use `/maintain-verification-skill` when that skill is available to keep the feature map aligned with future UI changes.

## Wrapped screen labels

On 2026-11-16, a disposable one-slice model with a four-line screen label and a command reproduced overlap in the built viewer. After the fix, the same viewer kept a gap between them. The Chrome captures are at `/home/kfukuyama/fm-homes/personal/data/emviz-long-screen-label-overlap/before.png` and `after.png`. The navigation browser test `wrapped screen labels leave room above the next row` covers the regression. This does not verify long labels on other node types.

## Verify scene value sources and branches

Follow the [scene value sources journey](features/scene-value-sources.md). Its
live CLI journey is a draft until an actual run is recorded.

## Verify scene examples

Follow the [scene examples journey](features/scene-examples.md). A real CLI
run is recorded there.

## Verify scenario consultation

Follow the [scenario consultation journey](features/scenario-consultation.md).
The recorded pre-review run used a built CLI, Chromium, and a deterministic
Agent-protocol client, not a real model service.
