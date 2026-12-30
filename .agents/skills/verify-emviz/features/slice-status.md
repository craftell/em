# Verify Slice status

`packages/app/tests/slice-status.browser.mjs` drives the built CLI and Chromium
against a disposable copy of the repository model, with a Feature timeline that
shows the registration Slice twice.

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  pnpm --filter @emviz/app test:browser:slice-status
```

It checks:

- **Current**: header colors and text color for the four default statuses, the
  unset Slice, the overall and Story completion, and a collapsed Story.
- **Timeline**: completion in each option, and the repeated Slice counted once.
- The status filter: unmatched Slices dim, nothing moves, and it combines with
  the Actor filter. Under an Actor filter, completion stays overall and the
  status buttons count the Slices on screen.
- **Details** shows the status.
- A saved HTML keeps colors, counts, and the filter with the network off.
- `emviz diff` shows `before → after` and the change count, with no status color.
- With every Story collapsed, `emviz diff` shows on each Story how many of its Slices
  changed status, in **Expanded** and **Compact**.
- A session diff does not announce a status change for a deleted Slice, and
  **Details** keeps its old status.
- At 390 pixels wide, a long status name and a long unknown value wrap inside the
  filter and the Slice header.
- The name, completion and description of a Story stay clear of every Slice, card
  and lane in **Expanded**, **Compact** and a saved HTML, with Stories open and collapsed,
  when the completion, the name or the description wraps. They stay inside their own
  Story, also when the name has no spaces.
- A model without statuses shows none. An unknown status shows `?` and an ST1
  finding, and a configured status set replaces the default one.

Look at the screenshots as well: the test cannot judge whether the marks stay
apart under color vision deficiency or in grayscale. For that, emulate
`achromatopsia` and `deuteranopia` through the DevTools protocol
`Emulation.setEmulatedVisionDeficiency`.

## Run record

The journey passed ten runs in a row on Linux x64 during the emviz 0.27.0
change. Emulated achromatopsia and deuteranopia screenshots were inspected once
by hand. Other browsers, operating systems, touch screens, and a printed
grayscale page were not checked, and no agent ran the skill eval cases.

The Story header step passed ten runs in a row on Linux x64 during the emviz 0.27.8
change. It failed on the build without the change. A Timeline, `emviz diff`, a window
390 pixels wide, and an offline saved HTML were checked once with a separate script.
In the emviz 0.27.10 change the step also reads a Story name without spaces. It failed
without that change and passed ten runs in a row with it.
