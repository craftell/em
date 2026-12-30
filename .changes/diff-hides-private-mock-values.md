---
bump: patch
---
`emviz diff` no longer sends private Mock values to the viewer. A `screen.mock` URL, which can carry a signed query, was part of the model behind the page and of HTML saved from it. Now the URL is left out, and another text that repeats it, or that repeats an absolute Mock path, shows `<hidden>`. This covers the values of both versions, as in **Session diff** and **Turn diff**.

## Compatibility

Diffs list the same changes as before. HTML saved from `emviz diff` with an earlier version still holds the URL: save it again before you share it. Only exact repeats are replaced, so a node ID built from a name that holds the value keeps its letters and digits.

## Verification

Run on Linux x64 (WSL2): `pnpm check`, `pnpm test` and `pnpm skills:validate`. A new test starts the built `emviz diff` on two models that repeat the value in every free text, with the Mock in the old version, the new version or both, and reads every response. In Chromium, a diff against a Git commit and its saved HTML were compared before and after the change. The browser journeys for diffs, feedback, validation, panels, Timelines and Screen Mocks passed, two of them on the packed CLI.

Not run: macOS and Windows. The new skill case was written but not evaluated with an agent.
