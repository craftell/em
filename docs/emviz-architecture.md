# emviz Architecture Spec

## Purpose

`emviz` is a slim interactive front-end application for visualizing Event Modeling YAML files as a directed timeline graph. It is a visualizer and analyzer, not an editor.

The app should make it easy to inspect an event model, search nodes, jump through connections, understand producers and consumers, and copy precise node context for LLM-assisted edits outside the app.

## Product Principles

- Preserve the canonical event-model YAML format. Do not add visualizer-only fields such as `id` to slice YAML files.
- Render Event Modeling as a graph. Screens, processors, views, commands, and events must be visible graph nodes with directed connections.
- Keep the primary layout timeline-based. Stories and slices provide narrative order; graph traversal provides interactivity.
- Make node references easy to copy for LLM workflows.
- Treat validation as a first-class UI surface.
- Keep v1 deterministic: no saved manual layout.

## Repository Shape

This repo should become a pnpm workspace.

```text
packages/
  app/             # Vite + React visualizer
  cli/             # emviz npx entrypoint
  parser/          # Event model YAML -> normalized graph
  validator/       # analyzer-style validation checks
  graph/           # .event-modeling/graph.json schema + generation

skills/
  em-model/
  em-extract/
  em-lint/
  _shared-source/  # canonical references synced into each installable skill

docs/
  emviz-architecture.md
```

The `parser`, `validator`, and `graph` packages should not depend on React. The CLI and app should share those packages.

## CLI

The public command should be:

```bash
npx emviz
npx emviz .
npx emviz sync
```

Expected behavior:

- `emviz .` starts a local project server for the current event-modeling project and creates `.event-modeling/graph.json` automatically when missing.
- `emviz` opens the app in manual import mode.
- `emviz sync` reads `.event-modeling/config.yaml`, discovers event-model files, and creates or safely updates `.event-modeling/graph.json`.
- `emviz init` remains a deprecated alias for `emviz sync`.
- `emviz <command> --help` prints the usage of that command. A name that is neither a command nor an existing path ends with an error and the usage. The CLI checks it before it looks for a model, because that search continues into the parent folders.

The daily-use default should be local project mode:

```bash
npx emviz .
```

Manual import mode remains useful for demos, one-off inspection, and future hosted static deployments.

## Event Model Inputs

`emviz` should understand the current `em-model` / `em-extract` outputs:

```text
.event-modeling/
  config.yaml
  graph.json

event-model/
  events.yaml
  stories/
    *.yaml
  features/
    **/*.slice.yaml
```

`config.yaml` remains owned by the `em-*` workflow.

`graph.json` is owned by `emviz`.

## Sample Data

This repo contains a small sample event model that should be used as the default development and test fixture for `emviz`.

```text
.event-modeling/
  config.yaml
  graph.json

event-model/
  events.yaml
  stories/
    customer-onboarding.yaml
    subscription-checkout.yaml
  features/
    customer-onboarding/
      register-customer/
      send-welcome-email/
      view-customer-home/
    subscription-checkout/
      start-subscription/
      collect-payment/
      view-subscription-status/
```

The sample model intentionally exercises core visualizer behavior:

- Two story lanes: `Customer Onboarding` and `Subscription Checkout`.
- Six slices total.
- User screens and system processors.
- Actor chips via `screen.actors`.
- Canonical events shared across slices and stories.
- Command slices, view slices, and processor slices.
- Cross-story event consumption.
- A machine-managed `.event-modeling/graph.json` sidecar with stable visualizer node IDs.

Use this sample for early parser, validator, graph construction, source-panel, and canvas-layout tests before adding synthetic fixtures.

## Visualizer Sidecar

The sidecar file is:

```text
.event-modeling/graph.json
```

It is machine-managed and should not store manual layout positions in v1.

Example:

```json
{
  "schemaVersion": 1,
  "model": {
    "id": "customer_onboarding",
    "name": "Customer Onboarding"
  },
  "sources": {
    "events": "event-model/events.yaml",
    "stories": ["event-model/stories/**/*.yaml"],
    "slices": ["event-model/features/**/*.slice.yaml"]
  },
  "nodes": {
    "evt_user_registered": {
      "type": "event",
      "selector": {
        "name": "UserRegistered"
      }
    },
    "cmd_register_user": {
      "type": "command",
      "selector": {
        "slice": "Register User",
        "name": "RegisterUser"
      }
    },
    "qry_existing_user_by_email_for_registration": {
      "type": "query",
      "selector": {
        "slice": "Register User",
        "name": "ExistingUserByEmailForRegistration"
      }
    }
  }
}
```

### Sidecar Rules

- `graph.json` stores source locations and stable visualizer node references.
- It does not change the canonical event-model YAML schema.
- It does not store layout in v1.
- It is generated by `emviz sync`.
- Existing node IDs are preserved when possible.
- New model nodes are added on safe merge.
- Stale selectors are retained and reported as validation warnings.
- Formatting should be deterministic.

## Node Identity

Visualizer IDs live in `graph.json`, not in the event-model YAML.

Graph construction is shared by disk and browser loading in `packages/parser/src/graph.ts`. A readable ID is retained when unambiguous. When IDs collide, an encoded exact source identity is appended: file path, name, and occurrence for slice-local nodes; exact name for global events. Adding or removing a collision can change the affected handles, so diff matching uses source identity rather than generated IDs. In a diff, the file identifies a Slice and everything in it, and the title does not: the place on the canvas comes from the file too, so a renamed Slice must stay one changed node. A Story follows the same rule by its ID, or by its file when it has none. Before the comparison, the items of the old version take the name their Story has now, so a rename changes only the Story. The old title is in `previousNodes`. Names that differ only in punctuation or case must not be merged. Repeated event references produce one edge per directed connection. GWT references never produce graph edges.

Reference format:

```text
em://<model-id>/<node-id>
```

Example:

```text
em://customer_onboarding/evt_user_registered
```

The UI should provide copy actions:

- Copy node reference.
- Copy YAML excerpt.
- Copy connected context.
- Copy LLM edit prompt.

## Slice Status

A Slice file may write a `status`. `packages/parser/src/sliceStatus.ts` is the
one place that reads the configured set, names a Slice's state, and counts
completion; the disk loader, the in-memory loader, the Diff, and the viewer use
it. Both loaders carry written text unchanged, also when it is unknown. A value
that is not text becomes a marker that no status key can match, so that it shows
as unknown and reports ST1.

- A project has `sliceStatuses` only when some Slice writes a status. Its
  absence keeps a model without statuses unchanged on screen and in output.
- A status `counts_as` category, not its key, decides the mark and the count.
  Excluded Slices are outside the total; unset and unknown ones are inside it.
- Each Slice file counts once, however many Stories or Timeline steps show it.
- A status change does not mark a node changed. The Diff reports it separately
  as `statusChanges` and draws no status color or completion. The header of a
  collapsed Story counts them apart from its added, removed and changed nodes.
- The viewer is read-only for status.

## Graph Semantics

The normalized graph should contain these node types:

- `story`
- `slice`
- `screen`
- `processor`
- `command`
- `event`
- `query`

Events are canonical/global by event name. In normal event models, an event is produced by one command. Multiple producers should be allowed by the data model but surfaced as a validation warning or visual badge.

Queries/views are local to their slice. By convention, query names should still be globally unique and descriptive, commonly using a shape like:

```text
<Thing>For<UseCaseOrScreen>
```

Commands are local to their slice. By convention, command names should be globally unique.

Screens and processors are local to their slice.

## Directed Edges

The graph must preserve these relationships:

```text
query -> screen       # screen.reads
screen -> command     # screen.executes
command -> event      # commands[].produces
event -> query        # queries[].from_events
```

Cross-slice and cross-story dependencies happen through canonical event nodes.

## Canvas Layout

As of 0.14.0, CLI Current retains the existing canvas and offers optional compact and expanded background lanes. Expanded lanes group screens by explicit actors, shared membership, or no actor, and Events by the Event Registry `domain` or no domain. The application does not infer domains from features. Explicit Processor external input and output appears in its own display-only lanes; it does not add graph nodes or edges. Missing external declarations are not inferred. Diff, offline export, and manual import keep the layout without lanes. The v1 design below records the original layout.

As of 0.24.0, CLI Current opens with the expanded lanes until someone picks a layout; the pick is kept per project and timeline. With lanes on, a first view does not go below 20% zoom, because a lane one card high would be too short to show its name. A wider model starts at its first Story instead of shrinking.

As of 0.25.0, a Story collapsed in expanded lanes is drawn as a summary: actor chips and Event chips in their lane rows, placed by the same lane policy as cards. A chip is the canonical node drawn smaller, so selection, search and Details are the same. Lines between chips are derived from `event-query`, `query-screen`, `screen-command` and `command-event` edges; they are display-only and exist neither in the graph nor in YAML. A Story shows at most four names per lane, so its height is bounded.

As of 0.29.2, a count in a diff carries the number of its Events that were added, removed and changed. They come from the node statuses of the diff and follow the selection and the diff filter, so the marked names and the counts of a row add up to its changed Events. A count takes the status of the one kind of change in it, or changed when it holds several, and the camera that opens a diff at its first change reads that status.

As of 0.29.4, the header of a collapsed Story in a diff carries the number of added, removed and changed nodes inside the Story, in both layouts. It counts every node of the Story except the Story itself, also the Events that a chip or a count marks, so the numbers do not depend on the layout. They come from the node statuses of the diff and follow the diff filter and the Actor filter. The outline of the Story stays its own status when it was added, removed or changed, and is that of a changed node when only something inside it changed. The opening camera treats such a Story as a change.

As of 0.29.5, that header also carries the number of Slices inside the Story whose `status` the diff changed. A `status` change has no node status, so it is not in the numbers above and does not move the opening camera. The number follows both filters and equals the Slices that read `old → new` when the Story is open. A Story that holds only such a change has the outline of a changed node too, because its header is too small to read in an overview.

As of 0.29.6, a diff without an added, removed or changed node in view opens at its first Slice with another `status`, or at the collapsed Story that holds it. A diff with such a node opens where it did before, so a `status` change never takes the camera away from another change.

After 1.0.0, the parser reads the optional `business-map.yaml` into `businessMap` on the project, and leaves it out when it has any F3 finding. The viewer draws it in a second React Flow laid over the canvas, which stays mounted and takes no input, so opening a business reuses the canvas's own travel, history and saved state. `businessMapLayout.ts` puts each feature one column right of the last one it follows, and routes an arrow that skips columns through free rows. A diff does not draw the map; `modelChanges` lists it. See [the business map](business-map.md).

As of 0.29.7, every field of the parsed model has one written decision in `packages/graph/src/modelFields.ts`: it marks a node, it is listed in `modelChanges`, it shows as a status change, it matches the two sides, or it is left out with a reason. A test reads the model types and fails on a field without a decision. `modelChanges` holds what no node carries (Timelines, orders, Actor and status entries) as named items with text before and after, so the viewer draws it without knowing the model.

As of 0.26.2, chips stand only for collapsed Stories. An Event outside the Stories in view keeps its card, because a count there would have no Story to open. These are the Events of a Slice that no Story lists, the Events that no Command produces, and, in a Timeline, the Events that its Slices read from elsewhere. Event lines end at those cards. The opening camera measures from the lanes, which start left of the cards, so that each lane name has room.

As of 0.15.0, a timeline step with `slice` projects that slice as an occurrence. Occurrence nodes keep the canonical node ID and source path but receive a view ID derived from feature, timeline, and step IDs. Inline `screen_state` belongs to that occurrence. Story-only steps keep the original projection. Repeated occurrences share domain definitions but not display identity; selection resolves back to the canonical definition for feedback. The header counts unique definitions separately from occurrences.

The app should use an infinite canvas with pan and zoom, similar in feel to common whiteboard and diagramming tools.

All stories should be visible on the canvas.

Each story is a horizontal lane. Slices in a story are arranged left to right using the story file order.

As of 0.25.1, Slices that no Story lists form one row below the Stories. With lanes on, each of them has its own lanes there instead. In a diff, a deleted Slice stays in its Story, after the Slices the Story still lists.

As of 0.25.2, Events that no Command produces form a column left of the Stories in the layout without lanes, as they already did in a Timeline and under an Actor filter. The column leaves room for the measured height of each card. With lanes on, All stories keeps these Events in their Event lane. As of 0.26.2, Story overview places them in that column too, each in its Event lane.

As of 0.26.4, rows start below the drawn height of each Slice header: the title and, for an occurrence, its scene state. Both can wrap. Without lanes, each Slice makes room for its own header. With lanes on, the tallest header of the open Slices in a row sets the height for that row, because its lanes are shared. A header with a title on one line and no scene state keeps the earlier height. As of 0.27.5, a title without spaces wraps too, and a renamed Slice in a diff has both titles in its header.

As of 0.27.8, Slices also start below the drawn height of their Story's header, because the Story name, the completion count, and the description can wrap. Without lanes, each Story makes room for its own header. With lanes on, the tallest Story header in a row sets the height for that row. The app keeps the height of an open header apart from the height of the same header while its Story is collapsed, so **Back** from Story overview can place the open Stories before the browser draws them again. A header with each part on one line keeps the earlier height. As of 0.27.10, a Story name or a description without spaces wraps too.

As of 0.27.12, an open Story leaves the same space right of its last Slice as left of its first one.

As of 0.28.0, CLI Current always draws compact or expanded lanes. A browser that kept the earlier choice to hide the lanes opens with expanded lanes. Diff, offline export, and manual import kept the layout without lanes.

As of 0.29.0, every view draws compact or expanded lanes and the layout without lanes is removed; the notes above about it describe earlier releases. The Stories menu, Open producer and links between places stay in CLI Current. A diff opens at its leftmost changed node unless the whole diagram already fits, and switching to Session diff or Turn diff leaves the camera. Outside a diff, a window up to 700 pixels wide puts Details and Agent below the Canvas, so that they do not cover lane names.

Unrelated stories do not need strict left-to-right semantic alignment with each other.

Inside each slice, use this visual order:

```text
        [Screen / Processor]

[View / Query]        [Command]

             [Event]
```

Rules:

- Story progression is generally left to right.
- The slice is a visual group, not a replacement for graph nodes.
- Actor chips appear on user screens/slices when `screen.actors` exists.
- System slices use processor styling from `screen.type: system`.
- No actor swimlanes in v1.
- Layout is auto-generated every time in v1.

## Connection Visibility

The app should support story-scoped visibility rather than only all-or-selected edges.

Recommended scopes:

- `Story`: show all nodes and connections inside the focused story, plus cross-story edges entering or leaving that story.
- `Neighborhood`: also show stories directly connected to the focused story through events.
- `All`: show all stories and all visible connections.

Recommended edge detail levels:

- `Essential`: slice-to-slice or event dependency edges.
- `Normal`: command/event/query edges.
- `Verbose`: include screen reads/executes and other low-level edges.

## Interactions

The UI should support:

- Search across stories, slices, screens, processors, commands, events, and queries.
- Jump to search result.
- Select node.
- Show incoming and outgoing connections.
- Jump producer -> event -> consumer.
- Back/forward selection history.
- Highlight upstream/downstream paths.
- Focus story.
- Switch visibility scope.
- Open validation panel.
- Open read-only YAML source panel.

## Source Panel

Selecting a node should show a read-only detail panel containing:

- Node title.
- Node type.
- Stable `em://` reference.
- Source file path.
- Relevant YAML excerpt.
- Incoming and outgoing connections.
- Validation findings affecting the node.
- Copy actions for reference, YAML excerpt, connected context, and LLM prompt.

## Validation

Validation should be built into the app and should align with the `em-lint` skill.

V1 should use fixed validation rules, not configurable rule preferences.

The validation panel should include:

- Schema errors.
- Missing story slice paths.
- Missing registry events.
- Events consumed but never produced.
- Events produced but never consumed.
- Duplicate command names.
- Duplicate query names.
- Query naming convention warnings.
- Stale `graph.json` selectors.
- Selector collisions.
- Oversized stories.
- Domain-event naming warnings.
- Disconnected graph islands.

Clicking a finding should focus the relevant node or source context when possible.

## Technology Stack

Recommended stack:

- pnpm workspace
- Vite
- React
- TypeScript
- React Flow for canvas rendering and interaction
- ElkJS or a small custom layout engine for deterministic timeline layout
- `yaml` for YAML parsing
- Zustand or a small explicit store for selection, history, search, and filters

Avoid a heavy UI framework in v1. Use focused custom components for toolbar, panels, segmented controls, search, badges, and graph nodes.

## Initial Implementation Phases

### Phase 1: Workspace and Core Model

- Create pnpm workspace.
- Add packages for parser, graph sidecar, validator, CLI, and app.
- Parse `config.yaml`, `events.yaml`, story files, and slice files.
- Produce a normalized graph model.
- Add tests for parsing and graph construction.

### Phase 2: `graph.json`

- Implement `emviz sync`.
- Generate `.event-modeling/graph.json`.
- Preserve existing IDs on safe merge.
- Add new nodes.
- Report stale selectors and collisions.

### Phase 3: Visual Canvas

- Build Vite React app.
- Render story lanes.
- Render slice groups.
- Render screen/processor, query, command, and event nodes.
- Render directed edges.
- Implement deterministic auto-layout.

### Phase 4: Navigation UX

- Add search.
- Add selection detail panel.
- Add producer/consumer lists.
- Add jump navigation and back/forward selection history.
- Add visibility scopes.

### Phase 5: Validation UX

- Port analyzer checks into reusable TypeScript.
- Add validation panel.
- Add graph badges and click-to-focus from findings.
- Add source excerpts and LLM copy actions.

## Non-Goals for V1

- Editing event-model YAML inside the visualizer.
- Saving manual layout positions.
- Actor swimlanes.
- Full visual modeling authoring.
- GitHub import.
- Hosted collaboration.
- Event Modeling schema compatibility changes.

## Occurrence timeline connections

The canonical graph remains unchanged. In an occurrence timeline, `after` orders the visual scenes and selects the nearest preceding producer scenes for existing Event-to-Query edges when the Query scene has no producer. At a join, the projection connects each nearest producer. Without a preceding producer, the Event remains a boundary node.
