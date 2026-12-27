# Import a project folder

## Sub-features

- Open the repository's sample model without a feedback session.
- Read a configured Event Registry and Story directory outside the default model directory.
- Preserve nested Slice paths even when the project root is also named `event-model`.

## How to get to it (user POV)

Start `emviz` without a project argument. In Chromium, choose **Import folder** and select the project root. In the canvas, use **Search event model** to open an Event, a Story, and a Slice. **Source** in **Details** shows each file's path relative to the selected root.

## Driving it with Playwright

From the repository root, build the viewer and run its folder-import check:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:import
```

The check serves the built viewer on loopback and clicks **Import folder** before selecting a disposable copy of the repository model. It runs each layout with two project names and checks the three source paths in **Details**. It closes Chromium and the server and removes the model copies. Set `EMVIZ_EVIDENCE_DIR` to save a screenshot per case and Chromium's file paths on an import error.

Chromium 149 on Linux reproduced `Missing events file: event-model/events.yaml` in all four cases before the fix and read the expected sources in all four after the fix.

## Gotchas

The configured fixture moves the registry and stories rather than duplicating them. A run cannot pass by ignoring the config and opening the default files. This journey does not cover other browser engines or the **Import files** control. Screen Mocks in an imported folder have their own [journey](screen-mock.md).
