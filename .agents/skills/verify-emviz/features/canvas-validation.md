# Open Canvas validation

## Sub-features

- Read the lower-left navigation guide while the validation button shows a count.
- Open the warning and close the drawer with normal clicks.

## How to get to it (user POV)

Open the repository model in emviz. Above the lower-left navigation guide, click
**Open validation**. Read the warning about events per command slice, then click
**Close** to return to the Canvas.

## Driving it with Playwright

```sh
pnpm build
pnpm --filter @emviz/app test:browser:validation
```

The check starts the built CLI on loopback with a disposable copy of the
repository model. It measures the guide, the button, and the count in Chromium
at 1440 and 1024 pixels. It clicks through to the warning and closes the drawer.
The check stops its own process and removes the project copy.

Chromium 149 on Linux reproduced overlap at both widths on the unchanged
viewer. Both widths showed the complete guide and the warning after the fix.

## Gotchas

At 850 pixels and below, the visual guide is hidden by design. The test does
not cover the narrow drawer, other browser engines, or physical devices.
