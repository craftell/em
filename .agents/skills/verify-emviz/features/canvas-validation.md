# Open Canvas validation

## Sub-features

- Read the lower-left navigation guide while the validation button shows a count.
- From 320 to 1280 pixels wide, see no part of the Viewer over another, except an opened Validation.
- Open the warning and close the drawer with normal clicks, without closing **Details**.
- In a diff, open and close the drawer in reach at every width.
- Close the drawer while a reload notice shows, and read both.
- On a window up to 850 pixels wide, open Validation from the button in the toolbar.

## How to get to it (user POV)

Open the repository model in emviz. Click **Open validation**: above the
lower-left navigation guide, or in the toolbar on a window up to 850 pixels wide. Read the warning about events per command slice, then click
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

## Long names in findings

Open **Validation** on a model that has long Event, Command, and Query names
without spaces. Read each name to the end by scrolling down only. Scroll back
to **Close** and click it. The built CLI check shares a fixture with the
[Stories menu check](chapter-navigation.md#long-names-in-the-stories-menu).

## In a diff

Choose **Session diff**, click **Open validation**, and click **Close** at the
position where it shows. Up to 991 pixels wide the drawer covers the **Diff**
panel, and up to 661 pixels it ends above **Details**. From 992 pixels it opens
between the two panels.

```sh
pnpm --filter @emviz/app exec node --test tests/diff-review.browser.mjs
```

On 2026-12-25, for emviz 0.20.3 with the built CLI and Chromium on Linux, the
drawer was fully visible and closed with a mouse click in **Session diff** at 18
widths from 320 to 1440 pixels. It also closed at 390, 680, 1024, and 1440 pixels
in **Turn diff**, `emviz diff`, and a saved HTML of each session view. While an
update notice or a reload failure was showing in **Session diff**, **Close**
stayed on top at seven widths from 390 to 1440 pixels.

## While a reload notice shows

In a disposable model, add a field to a command and wait for **Updated from
disk**. Then break the YAML and wait for **Model reload failed**. While each
notice shows, in **Current** and in **Session diff**, click **Open validation**,
read the notice and the findings, and click **Close** at the position where it
shows. The notice has its own row, the drawer starts below it, and the diagram
stays where it was. On a window shorter than about 600 pixels the failure notice
scrolls, and the drawer keeps its first lines and **Close**. The round
**!** button must not cover a finding.

`test:browser:validation` breaks the YAML in **Current** at 1440 by 844, 390 by
844, and 844 by 390 pixels, and in **Session diff** at 768 and 390 pixels. It
checks that the button does not cover a finding at 390 by 844 pixels.

On 2026-12-25, for emviz 0.20.6 with the built CLI and Chromium 149 on Linux,
both notices passed at 14 widths from 320 to 1440 pixels in both views, at 844
pixels high. Windows 390 and 600 pixels high passed the **Close** click at two
widths each.

## No part over another

```sh
pnpm build
pnpm --filter @emviz/app test:browser:panels
```

The check compares the boxes of the parts at 18 widths from 320 to 1280 pixels,
600 and 844 pixels high, in **Current**, **Session diff**, saved HTML of both,
with Validation open, and after a failed reload. Validation may cover the button
and guide, the **Diff** list up to 991 pixels, and **Details** in **Current** up
to 650 pixels.

On 2026-12-28, for emviz 0.27.7 with the built CLI and Chromium on Linux, the
check passed. **Turn diff**, `emviz diff`, manual import, a model with a
Timeline, other browser engines, and physical devices are not in it.

## The end of Details on a short window

In **Current** at 320 by 600 pixels, search for **StartSubscription** and choose
the command. Scroll **Details** to the end, then the **Source** block. Read
`type: error`. The **Details** and **Agent** tabs scroll away with the content
there, because the panel is less than 120 pixels high. Scroll back up and use the
button next to the tabs to fold and open **Details**. On a taller window, such as
390 by 844 pixels, the tabs stay in place.

`test:browser:panels` checks the last line at 320 and 360 pixels wide, 600 pixels
high.

On 2026-12-28, for emviz 0.27.9 with the built CLI and Chromium 149 on Linux, the
last line of a command and of an event was readable at eight widths from 320 to
700 pixels in **Current** and at five widths from 320 to 661 pixels in **Session
diff**, at heights from 568 to 844 pixels. At 480 pixels high it was readable too,
except that the top edge of the panel cut 1 pixel off the line's box at 320 and
360 pixels wide in **Current**. Touch input was not checked.

## Gotchas

At 850 pixels and below, the visual guide is hidden by design and the button is
in the toolbar. The width is written in `packages/app/src/panels.css`. In a diff it is
hidden up to 991 pixels. On the narrowest current Canvas, Validation covers
Details until you close Validation. Other browser engines and physical devices
were not verified for these layout changes.

Playwright's `locator.click()` first scrolls clipped containers, which can move a
control that is off screen for a reader into reach. In a diff, check the
control's position with `document.elementFromPoint` and use `page.mouse.click`.
