# App browser checks

With workspace dependencies and Chromium already available, run offline checks from the repository root:

```sh
pnpm --filter @emviz/app^... build
pnpm --filter @emviz/app build
pnpm --filter @emviz/app test:browser
```

The suite starts Vite on an available loopback port and drives the full app in Chromium. Model, validation and diff requests are intercepted with local fixtures. Clipboard writes are captured in the page. No project server or cloud service is needed.

Coverage includes compact counts (0, 1, 3, 4, 100), stable diagram geometry and zoom, direct details, all-scenario lists, same-named scenarios and slices, keyboard access, focus restoration, source/reference/context copying, global search and history, long content, narrow screens, panel scrolling, and normal node inspection.

The separate unit suite remains `pnpm test`. Name-filter coverage includes trimmed case-insensitive substrings, name-only and slice-only matching, empty results and clearing, definition order, duplicate selection, keyboard round trips, scroll restoration, and reset on slice switches. Standalone checks use the existing Export menu on the built app, stop that server, and open the saved file with 4 and 100 scenarios while checking that no HTTP requests occur. Real graph diffs are exercised in both the live app and saved HTML: filtered counts and order, hidden added/removed/changed cases, old/new content, panel-only search and stable geometry. Build the app again after changing production code before running browser checks.

The saved HTML (4/100 cases) and both live/saved diff inputs also run the same keyboard round trip: Enter opens the overview list, Tab reaches search and a hidden result, Enter returns to the list, and Escape restores the opener. Assertions check visible focus outlines, actual list/detail scroll offsets at a 600px viewport, and unchanged summary text, node coordinates, pan and zoom after each step. The four-case list does not require scrolling; the 100-case and diff lists do. This exercises AC06/AC08.

Diff checks also compare the merged order with explicit input-derived IDs, assert remaining counts for every filter, and verify structured When content and reference/source identity while switching versions. Each selection checks that the summary and diagram geometry remain unchanged.

## Panel overlap check

After `pnpm build`, run `pnpm --filter @emviz/app test:browser:panels`. Run it for
every change to where the Viewer's parts sit (`src/panels.css`) or to their size.
It drives the built CLI with a disposable copy of the repository model and
compares the boxes of the toolbar, notices, **Diff** list, Validation, **Details**
or **Agent**, the **!** button, and the guide at 18 widths from 320 to 1280 pixels,
600 and 844 pixels high, in Current, Session diff, saved HTML of both, with
Validation open, and after a failed reload. Only an opened Validation may cover
another part, where `meantToCover` says.
At 320 and 360 pixels wide and 600 pixels high it also scrolls **Details** and
**Source** in Current to the end with the mouse wheel and reads the last line.
Set `EMVIZ_EVERY_WIDTH=1` to run every width from 320 to 1280 pixels, for a change to
those widths.

## Folder import journey

After `pnpm build`, run `pnpm --filter @emviz/app test:browser:import`. The test
uses Chromium's directory chooser, not a model response fixture. It imports
copies of the repository model with default and custom paths and checks the
Event, Story, and Slice paths shown in **Details**. See the
[folder import verification journey](../../../.agents/skills/verify-emviz/features/import-folder.md)
for evidence and limits.

## Feature timeline journey

`tests/timelines.browser.mjs` runs the feature timeline journey against a disposable project. It copies this repository's `event-model/` into a temporary Git repository, installs the sample feature file from `docs/examples/`, starts the built CLI (`emviz open`) and drives Chromium with Playwright. It needs the built CLI and app, so build everything first.

```sh
pnpm build
pnpm --filter @emviz/app test:browser:timelines
```

Set `EMVIZ_EVIDENCE_DIR` to keep evidence outside the worktree. The default is `artifacts/timelines` (ignored by Git). Each run writes a video, a trace, numbered screenshots, ARIA snapshots, `checks.json`, `verification.json`, `terminal.json` and `doctor.json`. The trace holds the session token, so do not share it.

Covered: timeline selection, sibling stacking, successor placement, a join step after two predecessors, rapid selector changes, selection and search limits, Details navigation outside the timeline, actor filtering, `after`-only edits (canonical and rendered edges unchanged), session diff (selector disabled, all stories, layout notice), feedback on a feature-file slice, invalid files (schema version, missing step, cycle, repeated story, repeated slice, duplicate feature ID, incomplete header), removal of the feature file, and standalone export reopened from `file://` (live and diff) with no HTTP requests.

## Canvas navigation regression

`tests/navigation.browser.mjs` is the new regression entry point:

```sh
pnpm build
pnpm --filter @emviz/app test:browser:navigation
pnpm --filter @emviz/app test:browser:zoom
```

The zoom suite starts the built CLI with a disposable copy of the repository
model. It checks a moving two-touch midpoint at 390px, then single-finger pan
and a tap. At 320px it checks the selected heading after each zoom step, the
percentage reset, keyboard scope, Fit View, Focus and Back. At 390px it also
checks the selected name, moving to another Story by keyboard, previewing by
tap and hover, and returning to the same folded overview. Other cases check
keyboard access to the narrow toolbar menu, the second Actor on a Screen and
the first Screen clear of zoom controls after a jump from Story overview.
In Session diff, hit-test Fit View and the destination above the Diff list.
These are Chromium inputs, not physical touchscreen tests.

Navigation status: all 19 Chromium cases passed on 2026-10-19 at `af8f7c8`, including all
original nine cases. Set `EMVIZ_EVIDENCE_DIR` to an outside-worktree directory to
save per-page videos, screenshots, ARIA snapshots and viewport measurements.
`captures.json` maps artifact IDs to test names. Set `EMVIZ_HEADED=1` to watch.
Build before starting a browser run; concurrent builds can trigger Vite reloads.
See the [canvas navigation verification journey](../../../.agents/skills/verify-emviz/features/canvas-navigation.md)
for exact coverage, retained evidence and remaining platform/device gaps.
Synthetic Meta-wheel and native-gesture events do not prove physical trackpads
or Safari behavior.

Required checks include:

- Auto (default) intra-slice edges, every incident cross-slice edge for a selected
  slice, and only incident cross-slice edges for a selected ordinary node;
  Intra-slice only and All overrides.
- Canonical incoming/outgoing sidebar connections in every display mode.
- Per-story counts and accordion controls, Expand all stories / Collapse all
  stories, project-and-timeline-scoped stable-ID persistence, and safe fallback
  for malformed or unavailable localStorage.
- Collapsed-story proxy edges derived from actual domain edges, never timeline
  `after` chronology.
- Unchanged viewport after selecting a result by name, ordinary selection
  history, connection clicks/hover and story toggles. Focus centers an ordinary
  node or its collapsed Story summary. For an open Slice, compare Focus with
  Enter in search or **移動** in the [Slice jump journey](../../../.agents/skills/verify-emviz/features/slice-jump.md).
  Run `pnpm --filter @emviz/app test:browser:slice-jump` after building the CLI
  to check the first card and Back/Forward across repeated Timeline steps.
- Space-drag over nodes/edges with editable exclusions and keyup/blur cleanup;
  vertical wheel pan, Shift horizontal pan, cursor-centered macOS Cmd+wheel and
  Windows Ctrl+wheel zoom, two-axis trackpad pan and pinch, and unaffected sidebar
  scrolling.
- Meaningful regression paths in Current, diff views, and offline exports.
- Toolbar/sidebar hit targets at 1440, 1280, 1024 and 680px, including open
  Actors choices. Controls must work with normal clicks, not forced clicks.

The old same-name YAML identity case had an offscreen forced-click race that
also failed on clean `main` at `4e27ddd`. It now uses visible source-scoped
search for command and scenario selection. The two actor cases were not edited;
the product layout fix restores their original normal-click paths.

When a browser assertion compares all rendered domain edges, first choose
**All** in **Edge visibility** and expand stories. The default Auto mode and
collapsed summaries intentionally change rendered edges without changing the
canonical graph. The existing timeline `after`-only checks must keep comparing
canonical endpoints too, rather than passing because those edges are hidden.

After implementation changes, rerun the existing browser and timeline suites
against a fresh build. Never present this checklist, a synthetic event test,
or a prior-release pass as a real-device verification.

## Canvas validation regression

Run `pnpm --filter @emviz/app test:browser:validation` after `pnpm build`.
The built CLI serves a disposable copy of the repository model. Chromium checks
that the validation trigger and count leave the guide visible at desktop widths.
At narrow widths, a normal click closes Validation while Details stays selected.
It then breaks the copied YAML and checks that Validation still closes, and that a
narrow Session diff shows the whole reload failure above a usable Diff list.
It also scrolls the Diff list, Details, and Agent to the end on narrow windows and
checks that the validation button covers no text there. It also exports
**Current**, opens the saved file offline, and checks that the last YAML line
in **Details** stays readable after scrolling at 320 to 450 pixels wide. The
button still opens and closes Validation with ordinary clicks.
See the
[Canvas validation journey](../../../.agents/skills/verify-emviz/features/canvas-validation.md).

## Connection identity regression

The live and saved-HTML suite now parses actual YAML with 12 slices sharing command, query, and scenario names. It verifies direct incoming/outgoing neighbors, navigation to the correct source file, copied connection context, unique canvas IDs, deduplicated references, and disconnected GWT nodes. Hand-built graph fixtures alone cannot catch parser-generated ID collisions.

The parser suite checks both disk and browser loading with 40 same-named definitions, colliding slugs and paths, duplicate references, repeated GWT names, missing event references, and legitimate cross-slice event consumption. The graph suite also verifies that diff views keep removed edges attached to the correct source file when slice titles and command names repeat.

## Local implementation check (2026-09-14)

Existing production edits were retained. This pass strengthened input-derived diff ordering, remaining counts, structured old/new content, source identity, and duplicate/removed-ID collision checks in both live and exported views.

- `rtk proxy pnpm --filter '@emviz/app^...' build` and `rtk proxy pnpm --filter @emviz/app build`: passed. Vite reported the existing >500 kB bundle advisory.
- `rtk proxy pnpm --filter @emviz/parser --filter @emviz/graph --filter @emviz/validator --filter @emviz/app check`: passed.
- `rtk proxy pnpm --filter @emviz/parser --filter @emviz/graph --filter @emviz/validator --filter @emviz/app test`: 25 tests passed (parser 4, graph 5, validator 2, app 14).
- `rtk proxy pnpm --filter @emviz/app test:browser`: all 7 tests present at that point passed, including the strengthened export/diff assertions.
- After adding the collision scenario, `rtk proxy node --test --test-name-pattern='diff duplicate names' tests/gwt.browser.mjs` from `packages/app`: the additional test passed in live and saved modes.
- `rtk git diff --check`: passed. The Git index remained empty.

These are implementation checks, not independent verification or review approval. No dependencies were installed and no external service was accessed.
