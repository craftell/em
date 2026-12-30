# Import a project folder or individual files

## Sub-features

- Open the repository's sample model without a feedback session.
- Read a configured Event Registry and Story directory outside the default model directory.
- Show the same Slices as the CLI when the configuration has no `paths.features_dir`.
- Draw every Slice apart from the others, also Slices that no Story lists.
- Draw every Event that no command produces apart from the other cards.
- Show 0 events when the Event Registry has nothing under `events:`.
- Preserve nested Slice paths even when the project root is also named `event-model`.
- Open a model from individually chosen files, and explain a choice without an Event Registry.
- Offer and open individually chosen Slice files with a custom `slice_extension`.
- Open a model in the oldest Chrome and Edge that the README names.

## How to get to it (user POV)

Start `emviz` without a project argument. In Chromium, choose **Import folder** and select the project root. In the canvas, use **Search event model** to open an Event, a Story, and a Slice. **Source** in **Details** shows each file's path relative to the selected root.

For **Import files**, put the model's YAML files in one folder and choose them all. **Source** shows a Slice's path as its Story declares it, and only the file name for the other files.

## Driving it with Playwright

From the repository root, build the viewer and run its folder-import check:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:import
```

The check serves the built viewer on loopback and clicks **Import folder** before selecting a disposable copy of the repository model. It runs each layout with two project names and checks the three source paths in **Details**. A second test clicks **Import files**, chooses the model without `events.yaml`, reads the error, chooses every file, and checks the counts, a Slice's declared path, and the Screen Mock reason, and requires that HTML saved from this model does not hold a signed Mock URL that Details shows. A third test chooses the model with `.slice` files and a README, and checks that the control accepts them and the counts match. It closes Chromium and the server and removes the model copies. Set `EMVIZ_EVIDENCE_DIR` to save a screenshot per case and Chromium's file paths on an import error.

Chromium 149 on Linux reproduced `Missing events file: event-model/events.yaml` in all four cases before the fix and read the expected sources in all four after the fix.

On 2026-12-27 the **Import files** test failed on emviz 0.22.0 and passed on 0.22.1 in Chromium 149 on Linux. In a separate manual run, the native Linux file dialog selected all 11 model files in one flat folder, and the viewer opened 3 stories, 7 slices, and 11 events. Mac, Windows, and other browsers were not run.

To check a custom Slice extension with a person's file dialog, put `events.yaml`, a Story, two `.slice` files, a `config.yaml` with `slice_extension: .slice`, a README, and a picture in one folder. Run a headed Chromium, on a virtual display if needed, without a Playwright `filechooser` listener, because that listener replaces the dialog. Click **Import files**, select everything in the list, and choose **Open**. On 2026-12-28, with Chromium 149 and its GTK dialog on Linux, emviz 0.27.9 listed only the three `.yaml` files and then reported no Slice, and 0.27.11 listed all seven files and opened both Slices. Repeat without `config.yaml` by choosing the files directly: 0.27.11 opened both Slices too.

To compare **Import folder** with the CLI, keep Slices and a Feature file in `src/features`, write only `language: en` in the configuration, import the folder, and open the same project with `node packages/cli/dist/index.js serve <project>`. The Story and Slice counts in the toolbar must match. On 2026-12-27, in Chromium 149 on Linux, emviz 0.22.1 showed 0 stories and 0 slices with **Import folder** and 2 stories and 3 slices with `serve`. emviz 0.24.1 showed 2 stories and 3 slices with both.

To check Slices that no Story lists, make a disposable project with three Slices and one Story that lists only the first. Give one of the other two a title of 30 characters or more. Import the folder and choose **Fit View**. The two Slices must stand in one row below the Story, with no title or card covering another. Repeat with no Story file, and in a saved HTML from **Export**. For a diff, run `emviz diff <before> <after>` where the Story lists all three before; afterwards delete one Slice file and take another out of `slices`. The deleted Slice must stay in the Story next to the listed one. Compare the positions of the `.react-flow__node` elements rather than only the picture. On 2026-12-27, in Chromium 149 on Linux, emviz 0.25.0 drew the three Slices on one spot in all of these views, and 0.25.1 drew them apart at 1440 and 680 pixels.

To check Events that no command produces, add three Events to the Event Registry of that project and to no `produces`. Give one a name of 70 characters or more, so that its card grows. Import the folder and choose **Fit View**. The three Events must stand in one column left of the Stories, each fully visible. Repeat with the Story collapsed, in a saved HTML from **Export**, and in `emviz diff <before> <after>` with one of the Events only in the first registry and one only in the second. On 2026-12-27, in Chromium 149 on Linux, emviz 0.25.1 drew the three Events on the **PlaceOrder** card in all of these views, and 0.25.2 drew them apart at 1440 and 680 pixels.

To check a model without Events, make a disposable project with one Slice and an `events.yaml` that holds only the line `events:`. Open it with **Import folder**, with **Import files**, and with `node packages/cli/dist/index.js serve <project>`. Each must show **0 events**, no Event card, and the same validation findings as the project with `events: {}`. On 2026-12-27, in Chromium 149 on Linux, emviz 0.26.0 showed a card named `events` with **Import folder** and `serve`, and **Import files** did not recognize the file. emviz 0.26.1 showed 0 events with all three.

To check the oldest supported browsers, use real old builds. A current Chromium with a changed user agent still has every new browser function. Unpack Chromium 108 (`https://cdn.playwright.dev/builds/chromium/1033/chromium-linux.zip`) and Chrome 115 (`https://storage.googleapis.com/chrome-for-testing-public/115.0.5790.170/linux64/chrome-linux64.zip`) in a disposable directory, with the operator's permission to download them. Launch each with Playwright's `executablePath`, `headless: false`, and `--headless=chrome` for 108 or `--headless=new` for 115. Playwright's default headless mode cannot list a chosen folder in these builds. Import a project with PNG, JPEG, and SVG Mocks and one without Mocks, then use **Import files**. The model must open each time, and the first project must show its three images on the Canvas, in **Details**, and in a saved HTML reopened offline. On 2026-12-27, on Linux, emviz 0.26.2 stopped each import with `AbortSignal.any is not a function` in Chromium 108, Chrome 115, and Edge 115, and 0.26.3 passed in all three.

## Gotchas

The configured fixture moves the registry and stories rather than duplicating them. A run cannot pass by ignoring the config and opening the default files. This journey does not cover other browser engines. Playwright can choose files from several folders at once, which a person's file dialog normally cannot, so its pass does not show that a nested project can be chosen with **Import files**. `packages/parser/src/chosenFiles.test.ts` compares chosen files with the same files in a folder, `packages/app/src/importFiles.test.ts` checks which chosen files are read, and `packages/parser/src/sameSlices.test.ts` compares a folder with the CLI. Screen Mocks in an imported folder have their own [journey](screen-mock.md).

To check that the three ways agree, make disposable projects and compare `node packages/cli/dist/index.js serve <project>`, `diff <project> <project>`, and **Import folder**: two Feature Stories after `sync` (no V1), `features_dir: app/(shop)`, `slice_extension: .slice`, `features_dir: .` with copies under `node_modules`, `dist`, and `build`, a Story that lists a folder (one S2, no `EISDIR`), and `events_file: ./event-model/events.yaml` with a wrong `kind`. The Slice counts and the findings must match. On 2026-12-28, in Chromium on Linux, emviz 0.27.4 differed in all six and 0.27.6 matched in all six. `packages/app/src/sameProject.test.ts` makes the same comparison without a browser.
