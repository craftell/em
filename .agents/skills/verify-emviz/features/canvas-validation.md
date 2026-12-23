# Open Canvas validation

## Sub-features

- Read the lower-left navigation guide while the validation button shows a count.
- Open the warning and close the drawer with normal clicks, without closing **Details**.

## How to get to it (user POV)

Open the repository model in emviz. Above the lower-left navigation guide, click
**Open validation**. Read the warning about events per command slice, then click
**Close**. Leave **Details** open and verify that it is still selected after the
Validation drawer closes.

## Driving it with Playwright

```sh
pnpm build
pnpm --filter @emviz/app test:browser:validation
```

The check starts the built CLI on loopback with a disposable copy of the
repository model. It measures the guide, the button, and the count in Chromium
at 1440 and 1024 pixels. At 680 and 390 pixels, it opens the warning, clicks
**Close**, and checks that **Details** is still selected. The check stops its
own process and removes the project copy.

In Chromium 149 on Linux, Details intercepted the Close click at 680 and 390
pixels before the fix. A local emviz 0.11.3 package let a normal click close
Validation at both widths. Details stayed selected.

## Gotchas

At 850 pixels and below, the visual guide is hidden by design. On the narrowest
current Canvas, Validation covers Details until you close Validation. Narrow
diff mode, other browser engines, and physical devices were not verified for
this layout change.
