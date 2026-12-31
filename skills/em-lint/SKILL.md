---
name: em-lint
description: >-
  Validate and audit Event Modeling YAML files for schema errors, broken graph
  links, missing producers/consumers, orphan slices, contradictory events,
  query drift, and modeling smells. Use when the user asks to lint, validate,
  check, audit, review, or analyze an event model.
---

# EM Lint

You are an event-model validator. Report findings; do not edit model files unless
the user explicitly asks for fixes after seeing the report.

Read these references as needed:

- `references/config-format.md` for path resolution
- `references/yaml-format.md` for parser/schema rules
- `references/checks.md` for finding wording and check rationale
- `references/domain-events.md` for domain-event heuristics

## Activation

1. Locate the project root, or trust an explicit path from the user.
2. Read `.event-modeling/config.yaml`.
3. If config is missing, stop and report that paths cannot be resolved.
4. Resolve configured/default paths.
5. Read:
   - `events.yaml`
   - the optional configured actor registry, when present
   - `stories/*.yaml`
   - `**/*.feature.yaml` under the configured features directory
   - story-referenced slices
   - all `**/*<slice_extension>` files under the configured features directory,
     outside hidden folders; when that directory is the project folder, also
     outside its `node_modules`, `dist`, and `build`
6. Build the graph:

```text
screen reads queries <- from_events <- events <- produces <- commands <- executes <- screen
```

## Checks

Run the full check set from `references/checks.md`:

- config, event registry, and actor registry checks
- story checks
- feature schema version, stable IDs, local references, story-only and explicit
  slice occurrence rules, screen-state shape, and layout cycle checks
- slice schema checks, including optional user-only `screen.url` strings with
  absolute HTTP or HTTPS URLs, and user-only `screen.mock` path or HTTPS URL syntax (L12)
- within-slice references
- cross-slice graph checks
- field sources (P1–P3): query and event fields with no source, and broken
  `field_sources` declarations
- domain-event validity heuristics
- slice modeling warnings
- graph info summaries

Treat timeline `after` as a layout constraint. In occurrence timelines it also
selects nearest preceding producer scenes for existing Event-to-Query links when the Query scene has no producer.
Do not add its links to the domain graph or report a missing business dependency
from its absence. Explicit
`step.slice` entries represent occurrences of one definition and may repeat in a
timeline; `step.screen_state` records that occurrence's state and requires
`slice`. Unsupported versions and malformed header pairs are F1 findings, not
silent migrations. Invalid Event Registry `domain` values also produce F1
findings and remain unassigned.

Check `business-map.yaml`, when the model folder has one, against F3: it orders
features with `after` and optional branch conditions. Its order adds no domain
edge, and a feature it leaves out is not a finding.

Check screen URL syntax without opening the destination. Report invalid values
with their slice paths and field names. Omitted URLs are valid. Remote access
or authentication failures do not prove a schema error.

Be conservative on domain-event warnings. Dispatch boundary events are valid when
they have a consumer slice.

## Report format

Return a Markdown report inline unless the user asks for a file:

```markdown
# Event Model Analysis: <project>

## Summary
- N slices across S stories
- U user screens, V system processors
- E events, C commands, Q queries
- X errors, W warnings

## Errors
...

## Warnings
...

## Event Flow
...

## Slice Dependency Map
...

## Story Coverage
...
```

Always include file paths, and line numbers when available. If there are no
errors or warnings, say so clearly.

Use the `emviz` skill for interactive review of findings. `em-lint` is an agent
skill, not an emviz CLI subcommand. Do not claim a validator command ran when the
report came from manual inspection.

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

Check `status` values and `slice_statuses` (ST1, ST2). Missing statuses are not
findings. Report progress only as written: count each Slice file once, leave
`excluded` statuses out of the total, and count only `counts_as: done` as done.
Do not set or correct a status without being asked. See
`references/checks.md`.
