# Feature timelines

A feature file keeps story definitions and their timeline presentations together.
Slice files keep commands, events, queries, and screens separate.

## File structure

emviz discovers `**/*.feature.yaml` under `paths.features_dir`. The default is
`src/features`. The examples on this page use a project that sets
`paths.features_dir: event-model/features`. In such a project, place this file at
`event-model/features/customer-onboarding/customer-onboarding.feature.yaml`:

```yaml
kind: feature
schema_version: 1
id: customer-onboarding
name: Customer onboarding
stories:
  - id: registration
    name: Register customer
    slices:
      - event-model/features/customer-onboarding/register-customer/register-customer.slice.yaml
  - id: welcome
    name: Send welcome email
    slices:
      - event-model/features/customer-onboarding/send-welcome-email/send-welcome-email.slice.yaml
  - id: home
    name: View customer home
    slices:
      - event-model/features/customer-onboarding/view-customer-home/view-customer-home.slice.yaml
timelines:
  - id: overview
    name: Onboarding overview
    steps:
      - id: register
        story: registration
      - id: email
        story: welcome
        after: [register]
      - id: dashboard
        story: home
        after: [register]
  - id: customer-view
    name: Customer view
    steps:
      - id: register
        story: registration
      - id: dashboard
        story: home
        after: [register]
```

The [sample file](examples/customer-onboarding.feature.yaml)
references existing repository slices. It stays outside the discovered model directories.
To try it in a disposable copy, put it at the path above and remove the equivalent
`event-model/stories/customer-onboarding.yaml` from that copy. Keep the slice files.

## Why stories and timelines share a file

A feature file keeps short story definitions beside the presentations that use
them. A separate file for every timeline and story would add references and
navigation without moving much content out of the feature file.

The viewer selects a timeline over the canonical model instead of rewriting its
source files. Events and feedback targets retain their canonical identities.
A step without `slice` keeps the original story-level presentation. A step with
`slice` presents that slice as one occurrence, so the same slice can appear
several times in one timeline. Another timeline can reuse the same stories.

## Schema version 1

A feature document requires `kind: feature`, numeric `schema_version: 1`, a
project-unique `id`, a display `name`, a `stories` array, and a `timelines` array.
The schema version describes the YAML format, not the emviz package version.

Each story has a feature-local `id`, a `name`, and a `slices` array.
An optional `description` explains the journey.
Slice references are project-root-relative paths, even when the feature file is nested.
Absolute paths and parent traversal are invalid.

Each timeline has a feature-local `id`, a `name`, and a nonempty `steps` array.
Each step has a timeline-local `id` and a `story` reference to a story in the same feature.
Its optional `after` array refers to step IDs in that timeline.

Optional `step.slice` selects one project-root-relative slice path owned by that
story. It makes the step an occurrence of the slice rather than a whole story.
Optional `step.screen_state` records the screen state at that occurrence and
requires `step.slice`. It has a nonempty `id`, a display `name`, and optional
`values`, a JSON-compatible mapping. State belongs to the occurrence; editing
the slice does not overwrite it. Use a state ID that distinguishes this moment
from other states of the same slice.

```yaml
timelines:
  - id: cart-lifecycle
    name: Cart lifecycle
    steps:
      - id: add
        story: cart
        slice: event-model/features/cart/cart.slice.yaml
        screen_state:
          id: empty
          name: 追加前
          values:
            items: []
      - id: remove
        story: cart
        slice: event-model/features/cart/cart.slice.yaml
        screen_state:
          id: filled
          name: 削除後
          values:
            items: [商品A]
        after: [add]
      - id: add-again
        story: cart
        slice: event-model/features/cart/cart.slice.yaml
        screen_state:
          id: refilled
          name: 再追加後
          values:
            items: [商品A, 商品B]
        after: [remove]
```

An occurrence ID is the JSON array `[feature ID, timeline ID, step ID]`.
The definition remains the slice source path. Renaming a state or reordering
steps does not change these IDs; changing a step ID does.

The canvas header counts distinct slice definitions and shows occurrences
separately. A selected occurrence shows its screen state, occurrence and
definition IDs, and a list of other occurrences of the same definition.
Selecting an occurrence or moving through that list preserves the camera.

The state name and ID stand under the slice title. A long name wraps, and the
cards of the slice start below it. Slices in the same row start
their first lane at one height, below the tallest title and state among them.

Story and timeline identity combines the feature ID with the local ID.
Renaming a display name does not change that identity.
Moving the feature file preserves those IDs if the feature ID and local IDs stay unchanged.
Moving a story to a different feature ID changes its identity.
Slice identity still follows its source path. Occurrence identity adds the
feature-local timeline and step IDs to that stable definition.

## Layout order and domain connections

`after: [register]` places a story after the registration step.
Both `email` and `dashboard` follow `register`; neither follows the other.
Their sibling placement means no relative order was specified. It does not assert
simultaneous execution.

A step with `after: [email, dashboard]` follows both steps in the layout.
This is a visual join, not a runtime wait condition or an AND business rule.
Omitting `after` adds no predecessor constraint.
The renderer calculates positions without a project-wide sequence number.

The domain graph still comes from screen reads and executes, command produces,
and query from_events. Timeline order creates no domain edge. In occurrence
timelines, `after` selects the nearest preceding producer scene for an existing
Event-to-Query connection when the Query scene has no producer. At a join, all
nearest producer scenes are connected.
Two stories can appear next to each other without a causal relationship.
Do not add a fictitious event or query just to change their positions.

A story can appear in several timelines. Within one timeline, use a separate
`step.slice` for every repeated occurrence. Story-only steps still appear once,
and their slice paths cannot also appear in another step. A repeated step ID or
a `screen_state` without `step.slice` is invalid.

## Viewer selection

Use the toolbar's **Timeline** selector to choose a timeline.
The default **All stories** view keeps the existing overview.
Actor filters apply within the selected timeline. If an in-scope collapsed story remains visible because it owns a connected Event, its header keeps a place at its timeline rank. Events from outside the timeline do not bring their stories into it.
In diff views, timeline selection is disabled and the canvas shows all stories so
removed model elements remain available for review. Returning to Current restores
the selected timeline preference. A layout-change notice flags changed timeline
metadata; it does not draw old and new timeline layouts side by side.
The **Diff** panel names what changed in each Timeline as text: its name, added and removed
steps, and each changed step field with its values before and after. A value source reads as
the receiving step and Command or Query field, and the source step and Event field. A broken
reference shows the reference and its reason. The order of candidate sources is not a change.

## Story summaries and connection visibility

Each story header shows its slice count and can expand or collapse the story.
The toolbar's **Expand all stories** and **Collapse all stories** controls apply
to the current view. Collapse preferences are stored locally in the browser,
separately for each project and timeline, using stable IDs. Renaming a display
name does not change that identity. Unavailable or malformed storage must not
prevent the viewer from working.

The global **Edge visibility** selector defaults to **Auto**: intra-slice edges
are visible; selecting a slice reveals all its incident cross-slice edges, and
selecting an ordinary node reveals that node's incident cross-slice edges.
**Intra-slice only** hides cross-slice edges regardless of selection. **All**
shows all domain edges permitted by the current timeline and filters. Details
still lists canonical incoming/outgoing connections in every mode.

With **Expanded** lanes, a collapsed story keeps its actors and its Events in their
domain rows, and lines join an Event to the Events recorded after a Query reads
it. **Intra-slice only** hides those lines too.

Collapsed-story connections summarize real domain edges and respect the edge
mode. An `after` relation never creates a connection between story summaries.
Use All and expanded stories when comparing the complete rendered domain graph.

In CLI Current, **Stories** opens an overview or a Story without closing other
open stories. All stories has no specified order. **Open producer** on an Event
moves to All stories and selects that Event. Back and Forward restore the earlier
Timeline, collapsed stories, selection, and viewport after an explicit move.
A filter that hides the destination must be cleared explicitly.

Selection, search, ordinary selection history, connection hover/clicks, and
story expand/collapse preserve the viewport. Use **Focus selected node** or the
canvas fit control for deliberate movement; focusing a node inside a collapsed
story centers its summary.

## Validation and compatibility

Feature document structure errors appear as F1 findings. Scene-link declaration
errors and broken scene references instead produce F2 and do not remove the
Timeline. F1 errors include an unsupported schema
version, duplicate IDs, unknown story or predecessor references, repeated
story-only steps, the same slice used by story-only steps and explicit
occurrences, `screen_state` without `slice`, invalid state IDs or names,
non-JSON-compatible state values, and cycles in `after`.
An invalid timeline is excluded from selectable timelines.
Structural feature or story errors prevent that feature's timelines from loading.
Read the findings instead of relying on a partial canvas.

Existing standalone story, slice, event-registry, and actor-registry files remain valid
without headers. To add headers, supply both `kind` and `schema_version: 1`.
Their kinds are `story`, `slice`, `events`, and `actors`, respectively.
A mismatched kind, unsupported version, or incomplete header pair produces an F1 finding.
A new feature document always requires its headers.

Keep existing files during an incremental migration. Move a story definition into a
feature file when you want to maintain it there, and remove the old duplicate definition
as a deliberate model change. emviz does not migrate or rewrite your YAML automatically.

## Companion references

The canonical skill references live in `skills/_shared-source/references/`.
After editing them, run `pnpm skills:sync` to refresh the copies for
`em-model`, `em-lint`, and `em-extract`.

## Scene value sources and branches

Occurrence steps may declare explicit value sources and business branches. These
annotations do not create domain graph edges or change `after`, which remains a
layout constraint. Never infer a source from the nearest Event. This excerpt
requires the referenced `place` step and stock Timeline to be defined separately.

```yaml
- id: add-first
  story: cart
  slice: event-model/features/cart/add.slice.yaml
  event_values: { ItemAdded: { lineId: L1 } }
- id: remove
  story: cart
  slice: event-model/features/cart/remove.slice.yaml
  after: [add-first]
  value_sources:
    - to: { command: RemoveItem, field: lineId }
      from: [{ step: add-first, event: ItemAdded, field: lineId }]
  branches:
    - condition: Inventory is available
      to: { step: place }
      basis: [{ feature: stock, timeline: counting, step: count-two, event: StockCounted, field: available }]
```

A reference in the same timeline uses `step`; another timeline requires all of
`feature`, `timeline`, and `step`. Both the declaring and referenced steps need
`slice`. The referenced Event must be in that slice's Command `produces`, and
field names must match the Event Registry exactly. A receiver names exactly one
Command or Query in the declaring slice and one of its fields. `from` has at
least one possible source; multiple entries express alternatives, not priority.
Duplicate receiver fields are invalid.

A branch condition is nonempty text, not an executable expression. Its `to`
selects a destination occurrence; `basis` may be omitted or empty. Optional
`event_values` gives JSON-compatible example values for fields of Events that
this occurrence produces. These examples are not records of actual events.

F2 reports malformed declarations and broken references without removing the
Timeline. An unspecified source is not an error and is not guessed. In Current,
Details distinguishes missing sources, broken references, and invalid syntax.
It links resolved references to their exact occurrences. Same-Timeline branches
are solid and labeled; source links are dashed. Cross-Timeline references use
Details rather than canvas lines. Diff, HTML export, and manual import retain
their existing presentation. Version 0.15.0 silently ignores the new keys.

## Scene examples

A slice step may list existing scenario names with `examples: [Card declined]`.
Names resolve only within that step's slice; unnamed scenarios cannot be referenced.
Omitting `examples` shows every scenario in the slice. An empty list shows none.
Unknown or duplicated names produce F2 and are not displayed. A malformed list
produces F2 and no scenario cards. The Timeline remains available. Details show
the allocation, omitted count, and broken or malformed references. Given, When,
and Then remain unchanged and are not executed.

Compact and expanded lane views use the same first three scenario cards and
`+N more`. Switching views preserves selection and camera.
Older CLI versions do not interpret `examples`; keep this in mind when sharing
a feature file with someone using an earlier release.
