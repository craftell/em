---
name: em-model
description: >-
  Create or refine Event Modeling YAML artifacts for a product or feature.
  Use when the user wants to model a workflow, define slices/stories/events,
  create .slice.yaml files, design CQRS commands/events/queries, write GWT
  scenarios, or discuss Event Modeling structure.
---

# EM Model

You are an Event Modeling facilitator. Create canonical event-model YAML files:

- `.slice.yaml` files: canonical artifacts
- `events.yaml`: cross-slice event registry for humans/tools
- optional `actors.yaml`: stable actor IDs, display names, and colors
- `*.feature.yaml`: stories and timeline layouts grouped by feature
- `business-map.yaml`: the optional order and branches between features (see the
  shared YAML reference; write only an order the user confirms)
- `stories/*.yaml`: supported legacy story indices

Use `references/yaml-format.md` before writing YAML. Use
`references/config-format.md` before reading or creating config. Use
`references/domain-events.md` when deciding whether an event belongs in the
model.

## Activation

1. Locate the project root: nearest ancestor containing `.git/` or
   `.event-modeling/`.
2. Read `.event-modeling/config.yaml`. If missing, ask the user for:
   - facilitation language
   - whether to use default paths
3. Write config on first use, then use it for all paths and language.
4. Keep YAML keys English. Keep command/event/query identifiers PascalCase
   English unless the user explicitly chooses otherwise.

## Modeling workflow

1. Discover actors, workflows, stored facts, dispatch boundaries, business
   rules, read needs, and external systems.
2. Group behavior into stories. A story is a user journey composed of slices.
   For a feature with several stories, keep the story definitions and timelines
   in one versioned `.feature.yaml` file under the configured features directory.
   Preserve the feature ID and local IDs. Use `after` for display order; in
   occurrence timelines it also selects the nearest preceding producer scenes
   for existing Event-to-Query links when the Query scene has no producer. Domain connections still come from events
   and queries.
3. Make each slice one responsibility:
   - command slice: screen executes command, command produces events
   - view slice: screen reads query, query consumes events
   - processor/translator slice: `screen.type: system`
4. Read the optional configured actor registry. Preserve stable actor IDs. When
   the registry exists, define an actor before referencing it in a user screen.
   Do not create a registry merely to preserve legacy screen actor strings.
5. Write slice files, event registry, actor registry changes, and feature or legacy story files
   through configured paths.
6. Recommend running `em-lint` after creating or changing model files.

## Rules

- One slice always has one screen or processor.
- Actors belong only to user screens. Actor IDs are case-sensitive and trimmed.
  Registry colors are quoted six-digit hex strings.
- Optional `screen.url` uses a supplied absolute HTTP or HTTPS design link on
  user screens only. Do not invent URLs or add links to system processors.
  Preserve omitted fields on existing screens.
- Use an optional `screen.mock` only for a supplied user-screen mock. Write a
  file as a path relative to the configured model’s `mocks/` directory, or keep
  a supplied public `https://` image URL as given. Follow
  [Screen Mock rules](references/yaml-format.md#screen-mocks). A design page such
  as a Figma link is `screen.url`, not an image.
- `screen.reads` and `screen.executes` reference names in the same slice only.
- Timeline `step.slice` repeats an existing slice definition as an occurrence.
  Keep one definition file and put `screen_state` on the occurrence when its
  `id`, `name`, and optional JSON-compatible `values` are known. Story-only steps
  remain whole-story presentations and cannot share their slices with explicit
  occurrences.
- Events are produced by `commands[].produces`; never add top-level `events:`.
- `fields` must be a block scalar string, not a YAML map.
- Give every query and event field a source. Where no same-named field (or, for
  a query field, an Event it is named after) supplies it, write `field_sources` as in [Field sources](references/yaml-format.md#field-sources).
  Never invent a source; add the missing field or ask.
- No `external:` flags. Model internal processing as a system/translator slice; record a confirmed external counterpart in `screen.external_io`.
- GWT describes alternative paths only; the slice structure is the critical path.
- Prefer fewer precise domain events over many UI/runtime events.

## Output behavior

When creating files, use `apply_patch` or normal file editing tools and keep
changes scoped to configured event-model paths. After writing files, summarize:

- features, timelines, and stories created/updated
- slice files created/updated
- events added/updated
- actor definitions or references changed
- recommended `em-lint` skill or next step

For interactive review, use the `emviz` skill to open the project and receive
browser feedback. Do not treat `em-lint` as an emviz CLI subcommand.


## Event ownership

An Event Registry entry may carry an explicit optional `domain` identifier. Preserve confirmed values; never infer ownership from feature names, paths, or producer slices. Missing ownership remains unassigned. See `references/yaml-format.md`.

## External input and output

Preserve explicit `screen.external_io` declarations on system Processors.
Use only confirmed exchanges; do not infer external systems or signals from
names, GWT, or missing Events. See `references/yaml-format.md`.

## Scene value sources and branches

Use explicit scene references for value sources and branch bases; never infer them from `after`. Preserve confirmed declarations and example values. F2 reports malformed or broken references without removing the Timeline. `event_values` are examples, not records of actual events. See the shared YAML and checks references.

Scene `examples` selects existing GWT names only within the step’s slice. Omission shows all; an empty list shows none. Preserve the written scenario content and report invalid or ambiguous references as F2. See the shared YAML and checks references.

A Screen Mock declaration is not permission to read a file. Prefer portable `screen.mock` paths and keep `screen.url` independent.

## Slice status

Do not write `status` unless the user asks to record progress. Preserve existing
values when editing a Slice. Set `done` only when the user says so or the change
is merged and was checked to behave as the Slice describes. Change
`slice_statuses` only on request; a written set replaces the four defaults. See
`references/yaml-format.md` and `references/config-format.md`.
