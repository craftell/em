# emviz

**[Try the sample in your browser](https://craftell.github.io/em/)**. Nothing to install: search the public example model and select a node to read its details.

`emviz` is an interactive visualizer for Event Modeling YAML projects. It renders stories, slices, screens, processors, commands, events, queries, and GWT cases as a directed graph so you can inspect model structure and trace behavior across slices.

It is not a YAML editor. The canonical model stays in your Event Modeling files; `emviz` helps you understand the graph, find validation issues, and copy precise context for LLM-assisted edits.

![emviz overview](docs/images/emviz-overview.png)

## Features

1. **Visualize Event Modeling YAML**
   - Story lanes and slice groups show the narrative flow; story headers show slice counts and can collapse to summaries.
   - Feature files group stories and timeline layouts, including branches and visual joins.
   - Screens, processors, commands, events, queries, and GWT cases are rendered as graph nodes.

2. **Trace connections**
   - Click a node to inspect incoming and outgoing connections.
   - Choose Auto, Intra-slice only, or All for canvas edge visibility; sidebar connections stay available.
   - Search by node name, type, or source path.
   - Select a field name to see where data flows through events and queries.

3. **Review validation findings**
   - Open the validation drawer to inspect errors and warnings.
   - Focus findings directly on the related graph node.
   - Detect stale `.event-modeling/graph.json` selectors and other model drift.
   - Name each Query or Event field that has no source (emviz from 1.0.0). A
     Query field can take it from an Event it reads, an Event field from a
     Command that produces it; otherwise declare it in
     [`field_sources`](skills/_shared-source/references/yaml-format.md#field-sources).

4. **Copy context for LLM workflows**
   - Copy `em://...` node references with source context.
   - Copy YAML excerpts, connected context, or an edit-prompt scaffold.

5. **Send feedback to your own agent**
   - Start your LLM agent separately and use the `emviz` skill to open the viewer and receive feedback.
   - Open the Agent sidebar, queue feedback for one or more nodes, then send the batch and review the reply.
   - The agent edits a draft copy. Review the difference on the canvas, then choose **Apply** or **Discard** (emviz from 1.0.0; earlier versions let the agent edit your YAML directly). The local server does not invoke an LLM or commit changes.

6. **Compare model versions**
   - Run `emviz diff` against a git ref or another project directory.
   - Review added, removed, and changed nodes on the same canvas.
   - Filter the canvas to focus on one kind of change.

7. **See what is done**
   - Record a `status` on each Slice and see it as a color, a mark, and a completion count.

![emviz node detail](docs/images/emviz-node-detail.png)

## Quick Start

Run `emviz` from the root of an Event Modeling project:

```sh
npx emviz .
```

The CLI prints a local URL:

```text
  ->  Local:   http://127.0.0.1:5173/
Project: /path/to/your/project
```

If `.event-modeling/graph.json` is missing, `emviz` creates it on first project-mode startup.

## Access from another machine

The default listener stays on `127.0.0.1`. To use a second machine on your
tailnet, bind to this server machine's specific Tailscale IP:

```sh
emviz . --host "$TAILSCALE_IP"
emviz open . --host "$TAILSCALE_IP"
```

Set `TAILSCALE_IP` to the address assigned to the machine running emviz.
Open the printed viewer link on the other machine. A remote viewer link includes
a private capability in its fragment. Keep that link private.

Use an encrypted private network such as Tailscale. emviz serves HTTP, so an
ordinary LAN or public connection can expose model data and tokens in transit.
This option does not configure Tailscale, firewall rules, or port forwarding.
Wildcard addresses and DNS bind names are rejected. See the
[host and security reference](packages/cli/README.md#host-and-security) for limits.

## Companion Skills

Install the companion skills together before using the agent workflows:

```sh
gh skill install craftell/em
```

The installed skills provide:

1. `em-model` for creating canonical Event Modeling YAML.
2. `em-extract` for extracting candidate models from code or an Understand Anything knowledge graph.
3. `em-lint` for validating Event Modeling YAML.
4. `emviz` for opening the viewer and keeping the active agent in a feedback loop.
5. `em-feedback` as the existing entry point to the same workflow.

The distributable skills live under `skills/`. Ask your running agent to use
`emviz`, or invoke `/emviz` if your agent supports slash commands. Install all
companion skills so modeling and validation references are available. Installing
skills does not install the CLI. The launcher uses a project-local CLI or
the latest npm release, looked up once, when package execution is permitted.

### Display Screen Mocks

In the CLI on Linux x64, macOS or Windows, put your image under `event-model/mocks/`
and set `screen.mock: checkout.svg` on the user screen. Grant that directory
when starting the viewer:

```bash
npx emviz serve . --screen-mock-dir event-model/mocks
```

Open the complete URL printed by the CLI. Current displays validated PNG, JPEG,
and SVG images on the Canvas and in Details, and Export embeds them in the saved
HTML. macOS and Windows need emviz 0.26.0 or later; Linux x64 needs installed
image tools. Other platforms still open the model and explain why the image is
unavailable when you use this option. `emviz open` and comparison views do not
read Mock images.

With emviz 0.30.0 or later, add `--host "$TAILSCALE_IP"` to show the images on
another machine of your private network. This also works with
`--screen-mock-https`:

```bash
npx emviz serve . --host "$TAILSCALE_IP" --screen-mock-dir event-model/mocks
```

On macOS and Windows, the files come from a weaker reader, so use `--host` there only with a folder
that nobody else can change while the server runs.

Anyone with the complete printed URL can then see the images. See
[Access from another machine](#access-from-another-machine).

With emviz 0.23.0 or later, `screen.mock` can also name a public `https://` URL
of a PNG, JPEG or static SVG. Nothing is downloaded unless you start the viewer
with the URL flag, which works on every operating system:

```bash
npx emviz serve . --screen-mock-https
```

Add `--screen-mock-dir` to the same command to show local images too. The CLI
refuses hosts that do not resolve to public addresses and does not follow
redirects.

With emviz 0.22.0 or later, **Import folder** in Chrome or Edge 108 and later
shows the images below the chosen folder's `event-model/mocks/`, on any
operating system and without a flag. Chrome and Edge 108 to 115 need emviz 0.26.3
or later. Other browsers show a reason. See the
[Screen Mock boundary](docs/screen-mock-retrieval.md) for runtime requirements.

## Usage

1. **Open a project**

   ```sh
   npx emviz .
   ```

   Loads the current directory as an Event Modeling project. This is the normal daily-use mode.

2. **Update the visualizer sidecar**

   ```sh
   npx emviz sync .
   ```

   Creates or updates `.event-modeling/graph.json`. Existing node IDs are preserved when possible.

3. **Use manual import mode**

   ```sh
   npx emviz
   ```

   Opens the browser app for read-only inspection. In Chromium, choose **Import folder** and select the project root, not the `event-model` subfolder. The viewer resolves `.event-modeling/config.yaml` and the model paths from the selected root. From emviz 0.24.1, it finds the same Slices as `npx emviz .`, including those in `src/features` when the configuration has no `paths.features_dir`. From emviz 0.27.6, `serve`, `diff`, `sync`, and **Import folder** also agree on the findings and on projects with their own folder names or Slice extension.

   **Import files** opens a model whose files are together in one folder, such as a download. Choose all of them at once, including the Event Registry (`events.yaml`). From emviz 0.22.1, the viewer tells what each file is from its contents. It stops and names the file when it cannot tell. From emviz 0.27.11, the file dialog lists every file, and the viewer also opens Slices whose names end in your own `paths.slice_extension`, such as `.slice`. You do not have to choose `config.yaml` for that. Other files, such as a picture, are ignored. It does not show Screen Mocks.

4. **Export a standalone HTML file**

   Use the `...` menu in the top-right toolbar and choose `Export`. The exported HTML embeds the current model and can be opened without the project server.

5. **Compare two versions**

   ```sh
   npx emviz diff HEAD~1
   ```

   Compares the current project with a git commit, branch, or tag. The current working tree is used as the target.

   ```sh
   npx emviz diff --from HEAD~1 --to .
   npx emviz diff --from ../old-event-model --to .
   ```

   `--from` is the base model and `--to` is the target model. Each side can be a git ref or an Event Modeling project directory.

## Work with an external agent

Start your preferred LLM agent in the project directory. Ask it to use the [emviz skill](skills/emviz/SKILL.md), for example:

```text
Use emviz to open this project's Event Model and keep handling my browser feedback.
```

In this repository, the same request opens emviz's own Event Model.

The agent runs `emviz open .` and gives you the returned `viewerUrl`. The default viewer stays local. Open that URL and select **Agent** in the right sidebar. Select a node, write feedback, and choose **Add to Queue**. Repeat for other nodes, review the queue, then choose **Send to Agent**. Queueing does not contact the agent. The agent receives every queued item together, edits the YAML files, and replies once for the batch. It replies before polling for your next message. Each idle poll lasts up to 25
seconds; a timeout starts another poll.

The viewer runs as a detached local server. The LLM must remain active to read
requests and make edits. A skill file cannot wake a finished or suspended agent.
If your agent cannot continue, it must report that monitoring stopped. Resume the
skill in that agent to continue with the existing session.

Use **Current** to inspect files on disk, **Session diff** to compare with the fixed session baseline, and **Turn diff** to review the most recent completed request. A turn diff includes every file change between claim and reply, including concurrent manual edits. It does not identify who made each change.

In emviz from 1.0.0, an agent's proposal shows as **Draft diff**: the current YAML against the agent's draft. Your files change only when you choose **Apply**, which writes nothing if a file it would change was edited after the request. **Apply** and **Discard** work in the tab opened from the `viewerUrl` link. A turn diff shows a change only when an agent with an older skill edited your files directly.

**Stop session** stops feedback. **Resume session** starts accepting feedback again, but you must restart the external agent's poll loop after it exits. Restarting the server discards request history. In emviz from 1.0.0, a draft waiting for Apply or Discard and an unanswered request survive the restart.

Queue items retain their original node, reference, and file revision. Edit or remove an item before sending. Selection changes and Refresh preserve unsent drafts and queue items. If the model changes, remove stale items and queue them again from the current node. The viewer never silently retargets or sends them.

An uncertain Send keeps the same batch ID and contents for a retry. Stop session cancels submitted work but preserves unsent browser feedback. It cannot stop an external process or undo file edits. Agent connected reflects the external agent's poll activity, not the viewer's own refreshes.

See the [CLI command reference](packages/cli/README.md) for session commands, limits, and cleanup.

## Actors

Define optional actor names and colors in `event-model/actors.yaml`:

```yaml
actors:
  Visitor:
    name: Visitor
    color: "#2563EB"
  Support:
    name: Support team
    color: "#7C3AED"
```

Reference the IDs in existing user screens. A screen can have several actors:

```yaml
slice: Register Customer
screen:
  type: user
  name: Sign Up
  actors: [Visitor, Support]
  reads: [ExistingCustomerForRegistration]
  executes: [RegisterCustomer]
```

Actor IDs are case-sensitive, nonempty strings without surrounding whitespace. Names are optional and default to the ID. Colors are optional, quoted six-digit hex values. Missing colors use a stable palette based on the ID. Colors identify tags; node fills keep their modeling meaning.

Without a registry file, existing `screen.actors` values remain valid and supply the actor list. With a registry file, undeclared references produce validation findings and still display their IDs. Invalid names, colors, IDs, duplicate references, and malformed registries also produce findings. System screens cannot declare actors.

Use **Actors** in the toolbar to select one or more actors. Selections match any selected actor. **Unassigned screens** selects user screens without actors. Clear the selection to restore the full graph.

A matching screen retains its complete slice, GWT cases, and connected events. Directly adjacent system slices remain visible as **Related** context. Context expansion stops after one system slice; it does not follow an entire automation chain or assign user actors to processors. Existing story and diff restrictions still apply. The viewer closes gaps left by filtered-out stories and slices. A collapsed story that remains as the endpoint of a matching connection has its own space in the layout.

Diff views match both old and new actor references. Actor name or color edits mark affected screens as changed, and old versions retain their original tags. Standalone HTML includes the actor metadata and filter controls.

To place the registry elsewhere, set `paths.actors_file` in `.event-modeling/config.yaml`. The default follows `paths.event_model_dir`. Keep the file inside the project directory.

## Screen links

A user screen can link to a Figma design or another external page:

```yaml
slice: Register Customer
screen:
  type: user
  name: Sign Up
  url: https://www.figma.com/design/example/Sign-Up
```

Replace the example URL with your design link. `screen.url` is an optional
absolute HTTP or HTTPS URL, valid only on `screen.type: user`. Existing
models need no migration. Relative paths, local files, unsupported schemes,
credentials, whitespace, control characters, and backslashes are rejected.

Click the link icon at the top-right of a Screen node, or the reference link in
**Details**, to open the destination in a new tab. Keyboard users can focus and
activate the link. Opening it does not select a node, pan, or zoom the canvas.
Figma opens as an external page.

Standalone HTML preserves the URL. Opening it still requires the destination's
availability and any required authentication. The CLI does not fetch or bundle
the linked page.

## Feature timelines

Keep related stories and their timeline layouts in one `.feature.yaml` file under
`paths.features_dir`. Each story references separate slice files. A timeline's
`after` constraints place stories without adding domain dependencies.

The [feature timeline reference](docs/feature-timelines.md) describes the versioned
schema, stable IDs, parallel placement, validation, and legacy compatibility.
The [customer onboarding sample](docs/examples/customer-onboarding.feature.yaml)
shows two stories after registration and reuses stories in another timeline.

Stories outside a timeline have no narrative order. The viewer lists them by the
character code of their file paths, so `Billing.yaml` comes before `account.yaml`.
Files in `paths.stories_dir` come before the stories of feature files. When two
stories list the same Slice, the later one owns it.

## Business map

A feature is one business. An optional `business-map.yaml` in the model folder
orders features in time, with named branches, and the viewer draws them on one
map that opens into each business's stories. See the
[business map reference](docs/business-map.md).

## Slice status

A Slice file may record its progress with one optional top-level key:

```yaml
status: doing   # external, todo, doing, done
slice: Register Customer
```

`done` means the change is merged into the main branch and was checked to
behave as the Slice describes. `external` marks a Slice outside this system.

When any Slice has a status, the viewer paints Slice headers with the status
color, mark, and name, shows `完了 done/total` overall, on each Story (also
collapsed), and in the Timeline list, and offers a status filter that dims the
other Slices. `external` is left out of the total, a Slice used in several
places counts once, and a Slice without a status is shown as 未設定 and counts
as not done. A diff lists status changes as `todo → done`, apart from changed
items. A saved HTML file keeps the colors, counts, and filter offline. The
viewer does not edit statuses.

`.event-modeling/config.yaml` can rename, recolor, add, or remove statuses. A
written list replaces the four defaults, and `counts_as` decides how each one
counts:

```yaml
slice_statuses:
  external: { counts_as: excluded }
  todo: { counts_as: not_started }
  doing: { counts_as: in_progress }
  review: { name: In review, color: "#7c3aed", counts_as: in_progress }
  done: { counts_as: done }
```

An unknown status or a wrong entry is a validation error (ST1, ST2). A model
without statuses looks as before. emviz 0.26.7 and earlier ignore statuses,
except that importing chosen files there rejects a config that holds
`slice_statuses`.

## Diff View

`emviz diff` opens the normal canvas with diff metadata layered onto the graph. Node fills keep their semantic colors. Added nodes have green outlines and badges, changed nodes have amber outlines and badges, and removed nodes are dashed red ghosts. Edge colors show the same change statuses.

A renamed Story or Slice is one changed item whose header reads `Old name → New name`. The Slices and cards inside it are marked only when they changed themselves. A Slice whose file moved shows as removed and added, and so does a Story without an ID.

A diff opens at its first added, removed, or changed item, or at its first Slice status
change when it has no such item, with the same lanes as Current. The header of a
collapsed Story shows how many items inside it were added, removed, or changed, such as
**Inside 2 changed**. It counts Slices, screens, Processors, Commands, Queries,
scenarios, and Events, in **Compact** and **Expanded**. Slices with another `status` have their
own number, such as **1 status change**. In **Expanded**, a collapsed Story also
marks each added, removed, or changed Event name, and **+N more events** shows how many
of its Events were added, removed, or changed. Switching to **Session diff** or
**Turn diff** does not move the diagram.

The **Diff** panel also names the changes that no node carries, with their values before and
after. **Timeline changes** lists the steps and step fields of each Timeline, and
**Business map changes** lists the business map's order and conditions, and
**Other changes** lists reorders and Actor and status entries. Timeline layouts are not drawn
side by side. `screen.mock` and file paths are not compared.

![emviz diff overview](docs/images/emviz-diff-overview.png)

The left panel summarizes changed nodes and provides filters for added, removed, and changed graph elements.

![emviz diff changed filter](docs/images/emviz-diff-changed-filter.png)

## Input Files

`emviz` expects the Event Modeling YAML layout produced by the `em-model` and `em-extract` workflows:

```text
.event-modeling/
  config.yaml
  graph.json

event-model/
  events.yaml
  actors.yaml     # optional
  stories/
    *.yaml
  features/
    **/*.feature.yaml # optional stories and timeline layouts
    **/*.slice.yaml
```

`.event-modeling/config.yaml` is owned by the modeling workflow. `.event-modeling/graph.json` is owned by `emviz` and stores visualizer selectors and node IDs. Keeping that sidecar separate avoids adding visualizer-only IDs to canonical slice YAML.

## Interface

1. **Toolbar**
   - Shows story, slice, and event counts, and completion with a status filter when Slices have a status.
   - Provides Back and Forward for selections and places on the canvas.
   - Searches nodes by name, type, or source path.
   - Sets edge visibility and expands or collapses all stories in the current view. At 850 pixels wide or less, open **...** for these controls. Search, Back and Forward stay on the toolbar.

2. **Canvas**
   - Shows stories and slices as background groups.
   - Draws behavior flow from screen / processor to command, command to event, and event to query.
   - Keeps the viewport stable during selection, hover, and story toggles.
   - Provides explicit Focus selected node, zoom, and fit controls.
   - In a diff up to 991 pixels wide, the diagram sits above the scrollable Diff list so that neither the list nor Details blocks those controls.

3. **Right sidebar**
   - **Details** retains source, connections, fields, findings, and GWT inspection.
   - **Agent** contains the feedback composer, unsent Queue, Send, session controls, history, and model views.
   - Shows the selected node type, current reference, source path, and source excerpt.
   - Lists incoming and outgoing connections.
   - Provides `Copy for LLM` actions for reference, YAML, context, and edit prompt.

4. **Validation drawer**
   - Open it from the `!` button: in the lower-left corner above the navigation guide, or in the toolbar on a window up to 850 pixels wide.
   - Use `Focus` on a finding to jump to the related node.

## Canvas controls

**Edge visibility** defaults to **Auto**. It shows intra-slice edges, plus all
incident cross-slice edges when a slice is selected or the selected node's
incident cross-slice edges when an ordinary node is selected. **Intra-slice only**
hides cross-slice edges regardless of selection; **All** shows eligible domain
edges within the current timeline and filters. Hidden lines do not remove
connections from Details or canonical YAML.

Collapse individual story headers, or use **Expand all stories** /
**Collapse all stories**. Preferences stay in the browser, scoped by project
and timeline with stable IDs. Summary connections represent real domain edges;
timeline `after` order does not create connections.

The canvas draws lanes behind the cards: in Current, in diffs, in saved HTML, and in
imported folders and files. It opens in **Expanded**, with one lane for each person and
each Event domain. **Compact** has fewer lanes: one for all screens and one for all
Events. The browser keeps your choice for each project and timeline, and a diff shares
it with Current. An imported model without an ID in `.event-modeling/graph.json` opens
in **Expanded** each time. Through 0.31.0 the two buttons read 展開 (Expanded)
and 集約 (Compact).

With **Expanded** lanes, a collapsed Story keeps one chip for each set
of people who use it and one for each Event name, in that Event's domain row.
Blue lines run from an Event to the Events the model records next, after a Query
reads it. With every Story collapsed, the screen rows become one **Actors** row;
in CLI Current, **Stories** → **Story overview** also opens the canvas at a readable zoom. A row
of a Story names at most four Events, and counts the rest. **Compact** collapses to
Story headers only.

An Event outside every Story keeps its card in **Story overview**, from emviz
0.26.2, so you can read each name in full. Zoom in to read the smaller text.

A Slice that no Story lists is still on the Canvas. From emviz 0.25.1, these
Slices stand below the Stories, each with its own lanes.

An Event that no command produces belongs to no Slice. It stands in an Event lane in
the column of the first Slice. In a Timeline, under an Actor filter, and with every
Story collapsed in **Expanded**, it stands in a column left of the Stories.

In CLI Current, **Stories** opens an overview or a Story's slices. All stories
has no specified order; a Timeline shows its declared order without creating
connections. **Open producer** on an Event opens its producer in All stories
and selects that Event. If an Actor filter hides the destination, clear it first.
Back and Forward restore the previous place after an explicit move.

To open a Slice, press **/** or click **Search event model**, type its name, then
press **Enter** in the search box or choose **移動** beside the result. Exact Slice
names come first. Use the arrow keys or scroll to see more matches. Check the
Story and Timeline step when a name occurs more than once. If a filter excludes
the Slice, the result names the filter instead of offering **移動**.

A jump opens just the Story it needs. **Back** restores the selection, position,
zoom, Story folds and Timeline, even on the first jump. **Forward** revisits it.
**Focus selected node** on an open Slice shows the same view: the heading and
first card together, or the card with the name in **Details** if they are far apart.
Focus on a folded Story's contents still centers the Story summary.

To inspect a result without moving, click its name or use **Tab** and **Enter**
on the name. This keeps an open **Agent** tab in place. **Escape** dismisses
results first. Ordinary selection history, connection clicks, hover and Story
toggles still leave the camera in place.

The lower-left percentage shows the current zoom. Click it to return to
**100%**. Use **+** and **−** there or on the keyboard. From **Fit View**,
at most six presses of **+** reach 75% or more. A visible selection stays in
view. If the selection is offscreen, use **Shift+2** to focus it instead.
These keys work on the canvas, not in search or the sidebar.

**Fit View** (**Shift+1**) shows both ends of the diagram and the branch labels
without changing the selection or folding Stories. **Back** once restores the
previous view. Other zoom controls do not add Back entries. To read summaries
instead, use **Stories** → **Story overview** in CLI Current with **Expanded** lanes.

Below 50%, a line above each Story marks its span. The blue outline marks the
selection. Point to a line or tap it to see the Story name, then activate the
name to go there. With a name focused, use **←** or **→** to browse visible
Stories and **Enter** to go. Activate the selected Slice's name to read it.
If the name you want is offscreen, use search.

- On a touchscreen, drag with one finger to pan. Spread or pinch two fingers
  to zoom around the point between them. Move both fingers to move that point.
- **Space + drag** pans from the canvas, nodes, or edges. Releasing Space or
  leaving the window clears pan mode; typing fields retain normal behavior.
- The wheel pans vertically; **Shift + wheel** pans horizontally.
- **Cmd + wheel** on macOS and **Ctrl + wheel** on Windows zoom at the cursor.
- Two-finger trackpad scrolling pans on both axes; pinch zooms.
- Scrolling in the sidebar scrolls that panel without moving the canvas.

## Understand Anything Integration

`emviz` does not directly render `.understand-anything/knowledge-graph.json`. The integration path goes through `em-extract` and [Understand Anything](https://github.com/Egonex-AI/Understand-Anything):

1. **Analyze the codebase with Understand Anything**

   ```text
   .understand-anything/knowledge-graph.json
   ```

   Understand Anything produces a knowledge graph of implementation entities and relationships.

2. **Extract candidate Event Modeling artifacts with `em-extract`**

   When `.understand-anything/knowledge-graph.json` is present, `em-extract` prefers it over broad code search. It uses implementation evidence such as routes, use cases, jobs, database writes, queries, and integrations to propose stories, slices, commands, events, and queries.

3. **Confirm and write Event Modeling YAML**

   Treat extraction output as a proposal. After domain review, write canonical YAML under `event-model/` using the `em-model` format.

4. **Visualize the result**

   ```sh
   npx emviz sync .
   npx emviz .
   ```

5. **Iterate with LLM assistance**

   Select a node in `emviz`, open `Copy for LLM`, and copy the reference, context, or edit prompt. Stable references use the `em://<model-id>/<node-id>` format, which makes follow-up edits easier to target.

## Local Development

This repository is a pnpm workspace.

```sh
pnpm install
pnpm build
pnpm test
```

Run the app during development:

```sh
pnpm dev
```

Build the public sample page (`_site/index.html`) from this repository's model. It needs Playwright's Chromium (`pnpm exec playwright install chromium`):

```sh
pnpm build
pnpm sample:build
```

Run the local CLI build:

```sh
pnpm build
node packages/cli/dist/index.js .
```

The [verify-emviz guide](.agents/skills/verify-emviz/SKILL.md) records the executed local real-server feedback journey and the 17 fixture browser cases. The real-server actor journey, two-machine remote-access journey, and the full startup-baseline fallback browser journey remain unexecuted. Those local checks do not start a real LLM. The [feature timeline journey](.agents/skills/verify-emviz/features/feature-timelines.md) was executed with `pnpm --filter @emviz/app test:browser:timelines` and passed.

The [canvas navigation journey](.agents/skills/verify-emviz/features/canvas-navigation.md)
and `pnpm --filter @emviz/app test:browser:navigation` cover the new acceptance
requirements. At `af8f7c8`, all 19 Chromium navigation cases passed, including
edge modes, scoped accordion persistence, proxy connections, input boundaries,
and sidebar reachability. A separate built-CLI Chrome pass used a disposable
project. Physical trackpads, native Safari gestures, and real macOS/Windows
devices remain untested; the journey lists the exact coverage and evidence.

The [screen links journey](.agents/skills/verify-emviz/features/screen-links.md)
and `pnpm --filter @emviz/app test:browser:links` cover external design links.
The journey and the four browser cases passed on 2026-10-19. The skill eval
cases are authored only; no agent evaluation has run.

## Package Layout

```text
packages/
  app/        # Vite + React visualizer
  cli/        # npx emviz entrypoint
  parser/     # Event Modeling YAML -> normalized graph
  validator/  # schema / graph / modeling checks
  graph/      # .event-modeling/graph.json sidecar

skills/
  em-model/    # Creates Event Modeling YAML
  em-extract/  # Extracts candidates from code or an Understand Anything graph
  em-lint/     # Validates Event Modeling YAML
  emviz/       # Opens the viewer and runs the agent feedback loop
  em-feedback/ # Compatibility entry point for the emviz workflow
```

## License

[MIT](LICENSE)

## References

- [Architecture Spec](docs/emviz-architecture.md)
- [CLI README](packages/cli/README.md)
