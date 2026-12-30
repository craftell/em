# emviz verification map

The core feedback journey and all 17 app browser cases passed on 2026-10-18 at `d8cb291`. See the [verification skill](../SKILL.md) for retained evidence. Real-server actor and two-machine remote-access journeys remain unexecuted.

The [verification skill](../SKILL.md) owns launch, doctor, evidence, and cleanup. Read it before driving a feature.

## Preconditions

Use the disposable Orders fixture created by `packages/app/tests/feedback.browser.mjs`. It contains **PlaceOrder**, **OrderStatus**, **OrderPlaced**, and **Duplicate order**. Use the URL, token, PID, project path, and current node IDs returned by that run.

Never share a fixture, agent ID, port, or browser profile between verification runs. A run must not attach to an existing user session.

## Features

- [Import a project folder or individual files](import-folder.md) uses real Chromium file choosers against the built manual-import viewer. It needs neither the Orders fixture nor a feedback session.
- [Jump to a Slice](slice-jump.md) checks explicit moves, repeated Timeline steps, filters and return to the previous place.
- [Trace where each field comes from](field-sources.md) checks findings, **Fields** in Details, a diff, an export and a folder import for fields without a source.
- [Select model context](select-context.md) covers ordinary nodes, GWT details, and stable source identity.
- [Send feedback and receive a reply](feedback.md) covers Details and Agent tabs, an unsent per-node Queue, explicit batch Send, and the external CLI loop.
- [Review session and turn changes](review-diffs.md) covers current files, fixed baselines, and frozen turn snapshots.
- [Stop, resume, close, and export](session-lifecycle.md) covers lifecycle controls and read-only standalone files.
- [Build and open the public sample](public-sample.md) covers the standalone page that GitHub Pages serves, in a new browser.
- [Print usage and reject wrong names](command-arguments.md) covers `--help`, unknown commands, and missing folders in the terminal. It needs neither the Orders fixture nor a browser.

- [Inspect actor tags and filtered flows](actors.md) covers registry metadata, OR selection, bounded system context, and frozen diff/export values. This journey is unexecuted.

- [Access from another private-network machine](remote-access.md) covers explicit IP binding, authenticated browser bootstrap, Host and Origin rejection, and remote cleanup. This journey is unexecuted.

- [Inspect feature timelines](feature-timelines.md) covers branch and join layout,
  timeline selection, actor filtering, legacy compatibility, validation, diff,
  and offline export. It was executed on 2026-10-19 on top of `ec87e4a` and passed, and passed
  again at `0c746e7` for the emviz 0.6.0 release candidate; run it with `pnpm --filter @emviz/app test:browser:timelines`.

- [Compare slice occurrences](slice-occurrences.md) covers repeated definitions,
  inline screen states, sibling navigation, camera preservation, narrow widths,
  and story-only compatibility. Run it with
  `pnpm --filter @emviz/app test:browser:occurrences`.

- [Inspect connections and navigate the canvas](canvas-navigation.md) covers
  Auto/Intra-slice only/All edge visibility, canonical sidebar connections, story
  accordions and project/timeline-scoped persistence, domain-only proxy edges,
  explicit focus, stable selection viewports, and mouse/trackpad input. Run
  `pnpm --filter @emviz/app test:browser:zoom` for the [zoom controls and
  touch journey](canvas-navigation.md#zoom-controls-and-touch) and
  [Fit View and Story names](canvas-navigation.md#fit-view-and-story-names). The original
  navigation suite passed 19 Chromium cases on 2026-10-19 at `af8f7c8`, including the
  original nine cases and toolbar/sidebar reachability checks. A separate
  built-CLI Chrome pass confirmed core controls against a disposable project.
  Run `pnpm --filter @emviz/app test:browser:navigation` with
  `EMVIZ_EVIDENCE_DIR` set to retain fresh captures. Physical-device and native
  Safari paths remain unexecuted; see the journey's coverage and gap lists.

- [Open and close Canvas validation](canvas-validation.md) uses the real CLI
  and the repository model in Chromium. It checks guide visibility and normal
  Close clicks with Details open on narrow canvases, also while a reload notice
  shows, and that the button leaves the end of each narrow diff panel and
  **Details** in narrow saved HTML of **Current** readable.

- [Open screen design links](screen-links.md) covers node and sidebar links,
  new tabs, keyboard access, stable canvas state, validation, diff, and standalone
  URL preservation. The real-server journey (`scripts/screen-links-journey.mjs`)
  and the 4 fixture cases (`pnpm --filter @emviz/app test:browser:links`) passed
  on 2026-10-19. The companion skill eval cases are authored only and have not
  been run by an agent.

- [Screen Mock display and offline export](screen-mock.md) covers Current rendering, Diff non-acquisition, offline export, and local retrieval through the normal npm CLI on supported Linux.

- [See model reloads and load failures](model-reload.md) covers the
  **Model reload failed** banner from the Details tab, the **Updated from disk**
  notice and node outlines, and the Turn diff notice after a post-reply edit.
  The real-server journey (`scripts/model-reload-journey.mjs`) passed 8 checks
  on 2026-11-29 at `f2947e6`. The original user report was not reproduced.

- [Subscription consultation](subscription-consultation.md) covers the
  C-17 proposal and explicit apply, OS-isolated mock Agent, draft recovery, stale YAML
  warning, and discard. Its real-CLI Chromium journey passed on 2026-12-22.
  Real model services, other operating systems, and power loss remain untested.

- [Actor and Event domain lanes](actor-domain-lanes.md) covers the lane views on every view, the first view, scoped settings, camera preservation, fit at narrow widths, and placement of collapsed stories retained by Actor filters.

- [One-row Details panel on a narrow view](compact-idle-details.md) covers the
  lower panel with nothing selected, folding it over a selected node, and the
  views that keep their panels.

- [Lane names on a narrow view](narrow-lane-labels.md) covers names beside
  narrow lanes after switching views, with the real CLI.

- [Processor external I/O lanes](external-io-lanes.md) covers explicit input and output, Processor Details, and non-interference. It has been run with the real CLI and an isolated model.

- [Navigate Stories and Event producers](chapter-navigation.md) covers overview,
  explicit producer navigation, return history, filters, and narrow widths.

## Proof reporting

Record each entry point you exercised. The real-server script covers search selection, an unsent queue across reload, a two-node batch and a GWT turn without `crypto.randomUUID`, diff review, stop, resume, close, and export. The fixture-driven suite also checks Edit, Remove, and exact retry after a failed response and reload. The existing GWT browser suite covers additional list, keyboard, and canvas paths with fixtures.

A pass through one entry point does not verify all entry points. Report missing preconditions and skipped paths. Keep screenshots, video, trace, CLI output, and file contents outside the disposable project.

- [Scene value sources and branches](scene-value-sources.md) — draft journey for exact occurrence links, F2 and business branches.

- [Scene examples](scene-examples.md) covers scene-specific GWT cards, Details, and selection recovery. A real CLI run is recorded in the journey.

- [Scenario consultation](scenario-consultation.md) covers a pinned scene and
  example, read-only comparisons, draft recovery, and freshness warnings with
  a real CLI and a deterministic Agent-protocol client.

- [Read Slice status](slice-status.md) covers status colors, completion counts,
  the status filter, Timelines, collapsed Stories, diff text, saved HTML, models
  without statuses, and unknown statuses. Run it with
  `pnpm --filter @emviz/app test:browser:slice-status`.
