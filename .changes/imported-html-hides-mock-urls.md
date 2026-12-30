---
bump: patch
---
HTML saved from a model opened with **Import folder** or **Import files** no longer holds the URL or the absolute path of a `screen.mock`. A Mock URL can carry a signed query that works for everyone who gets the file. HTML saved from `emviz serve` already left these values out. The Source in the saved file now shows `mock: <hidden>`.

## Compatibility

- People who open the saved HTML can no longer copy the URL of an image from it. No image disappears, because an import never downloads URL images. To include the picture, save from `emviz serve --screen-mock-https`.
- The person who imports the model still sees the authored YAML. Images from the folder stay in the saved HTML.
- In a Slice file with such a Mock, a comment that holds a URL or an absolute path also shows `<hidden>`. Other comments stay.
- A value that another field repeats stays in that field.
- HTML saved with an earlier version still holds the value. Save it again before you share it.

## Verification

Run on Linux x64 (WSL2): `pnpm check`, `pnpm test`, `pnpm skills:validate`, every Chromium journey in `packages/app/tests`, and the packaged and portable Screen Mock journeys on the packed CLI. The browser checks for **Import folder** and **Import files** failed before the change and pass after it. HTML saved in five ways from one model with a made-up signed URL (`serve`, `serve --screen-mock-https`, `diff` and both imports) was searched for the URL before and after the change.

Not run: macOS and Windows. The new skill case was written but not evaluated with an agent.
