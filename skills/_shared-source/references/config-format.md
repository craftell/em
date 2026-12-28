# `.event-modeling/config.yaml`

Per-project configuration for the `em-*` skills. Lives at
`<project-root>/.event-modeling/config.yaml`. Created on first use; reused on
every subsequent session.

The skill reads this file at the start of every activation. Two purposes:

1. **Lock the facilitation language** so the skill keeps using the same language
   across sessions.
2. **Locate the project's event-modeling output directories** so skills write
   to the right place without re-asking.

## Schema

```yaml
# Required. Facilitation language.
language: ja                    # ISO 639-1 code or free-text name (e.g. "ja", "en", "Japanese")

# Optional. Output paths. All paths are relative to the project root.
paths:
  event_model_dir: event-model        # holds events.yaml and stories/
  features_dir: src/features          # holds slice files and **/*.feature.yaml
  slice_extension: .slice.yaml        # extension for slice files
  events_file: event-model/events.yaml
  actors_file: event-model/actors.yaml # optional actor registry
  stories_dir: event-model/stories

# Optional. Slice statuses. See "Slice statuses" below.
slice_statuses:
  external: { counts_as: excluded }
  todo: { counts_as: not_started }
  doing: { counts_as: in_progress }
  review: { name: In review, color: "#7c3aed", counts_as: in_progress }
  done: { counts_as: done }

# Optional. Free-form notes the user can add. The skill does not interpret these.
notes: |
  Multi-line scratchpad for project-specific conventions.
```

## Defaults

When a key is absent, the skill applies these defaults:

| Key | Default |
|---|---|
| `paths.event_model_dir` | `event-model` |
| `paths.features_dir` | `src/features` |
| `paths.slice_extension` | `.slice.yaml` |
| `paths.events_file` | `<event_model_dir>/events.yaml` |
| `paths.actors_file` | `<event_model_dir>/actors.yaml` |
| `paths.stories_dir` | `<event_model_dir>/stories` |

`events_file`, `actors_file`, and `stories_dir` derive from `event_model_dir` unless the user
overrides them. So in most projects, customising `event_model_dir` is enough.

`language` has no default — the skill must ask on first run.

## Slice statuses

A Slice file may write `status: <key>` (see `yaml-format.md`). Without
`slice_statuses` these four exist:

| Key | `counts_as` | Color |
|---|---|---|
| `external` | `excluded` | `#9ca3af` |
| `todo` | `not_started` | `#2563eb` |
| `doing` | `in_progress` | `#facc15` |
| `done` | `done` | `#15752f` |

A written `slice_statuses` **replaces** that set, so list every status the
project uses. Each entry is a mapping:

- `counts_as` (required): `excluded`, `not_started`, `in_progress`, or `done`.
  It decides the mark and the completion count, whatever the key is called.
- `name` (optional): the label shown. Default: the key.
- `color` (optional): quoted `#RRGGBB`. Default: the `counts_as` color above.

The listed order is the order the viewer shows. An empty or non-mapping value,
or a wrong entry, is an ST2 error. Do not add this key unless the user asks to
change names, colors, or statuses. emviz 0.26.7 and earlier ignore both keys,
and importing chosen files there rejects a config that holds
`slice_statuses`.

## First-run behavior

If the file is missing:

1. Ask the user for the facilitation language. Phrase the question in English
   the very first time, since you don't know the user's preference yet.
2. Ask whether the default paths are fine, or whether to customise them. Offer
   the defaults as the first option.
3. Write `.event-modeling/config.yaml` populated with the answers. Omit any
   keys the user accepted as default — the skill applies defaults at read time.
4. Confirm in the chosen language that future sessions will reuse this config,
   and where the file lives so the user can edit it later.

## Migration / changing the language later

If the user asks to switch languages mid-session, update `language:` in the
config file and confirm. New YAML output uses the new language; existing free
text stays as-is unless the user explicitly asks to retranslate.

## Path resolution

When generating files, always compose paths through this config:

- Slice file:
  `<features_dir>/<story-slug>/<slice-slug>/<slice-slug><slice_extension>`
- Events registry: `<events_file>`
- Optional actor registry: `<actors_file>`
- Legacy story file: `<stories_dir>/<story-slug>.yaml`
- Feature file: `<features_dir>/<feature-slug>/<feature-slug>.feature.yaml`

A feature file contains local story definitions and timelines. Slice references
inside it stay project-root-relative. There is no separate timelines directory.
Changing `features_dir` changes feature-file discovery as well as slice discovery.

`features_dir` and `stories_dir` are folder names, not patterns: `app/(shop)` is
read as written. Hidden folders under `features_dir` are skipped. When
`features_dir` is the project folder, its `node_modules`, `dist`, and `build`
folders are skipped too; a configured folder inside `build` or `dist` is read.

`<story-slug>` and `<slice-slug>` are kebab-case ASCII derived from the human
slice/story names. Use English ASCII slugs even when the configured language is
non-Latin — directory names show up in tooling that may not handle Unicode
well.

## Example

```yaml
language: en
paths:
  event_model_dir: docs/event-model
  features_dir: apps/web/features
  slice_extension: .slice.yaml
notes: |
  events_file and stories_dir use defaults under event_model_dir.
```

In this example, slices land in `apps/web/features/<story>/<slice>/<slice>.slice.yaml`,
events.yaml lives at `docs/event-model/events.yaml`, and stories at
`docs/event-model/stories/`.
