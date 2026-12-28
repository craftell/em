# Open Canvas validation

## Sub-features

- Read the lower-left navigation guide while the validation button shows a count.
- Open the warning and close the drawer with normal clicks, without closing **Details**.
- In a diff, open and close the drawer in reach at every width.
- Close the drawer while a reload notice shows, and read both.
- In a diff on a narrow window, read the end of every panel clear of the button.
- In a narrow saved HTML of Current, read the last line in **Details** above the button.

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
**!** button stays behind the open drawer and must not cover a finding.

`test:browser:validation` breaks the YAML in **Current** at 1440 by 844, 390 by
844, and 844 by 390 pixels, and in **Session diff** at 768 and 390 pixels. It
checks that the button does not cover a finding at 390 by 844 pixels.

On 2026-12-25, for emviz 0.20.6 with the built CLI and Chromium 149 on Linux,
both notices passed at 14 widths from 320 to 1440 pixels in both views, at 844
pixels high. Windows 390 and 600 pixels high passed the **Close** click at two
widths each.

## The end of each diff panel

In **Session diff** on a narrow window, choose a **Diff** row. Scroll the **Diff**
list, **Details**, and **Agent** to the end, each with and without **Model reload
failed**. The round **!** button and its count must not cover a line there. Up to
661 pixels wide the button is to the right of the **Diff** list, and it is hidden
while the drawer is open. From 662 to 850 pixels it floats over the list, which ends
with empty space. Repeat in **Turn diff**, `emviz diff`, and a saved HTML.

`test:browser:validation` checks the three panels in **Session diff** at 844 by 390,
390 by 844, and 320 by 844 pixels, with and without a broken YAML file.

On 2026-12-25, for emviz 0.20.7 with the built CLI and Chromium 149 on Linux, this
passed in **Session diff** at 26 widths from 320 to 1440 pixels at 844 pixels high,
and at six widths at 390 and 600 pixels high. It passed in the other three views at
five window sizes, without a broken YAML file. The agent for **Turn diff** was a test
program.

## In a saved HTML of Current

In **Current**, open the **...** menu and choose **Export**. Open the saved
file without a network connection. At 320, 390, and 450 pixels wide, search
for **StartSubscription** and choose the command. Scroll **Details** and the
**Source** block to the end. Read `type: error` above the round **!** and its
count. Click the round button and then **Close**. **Details** stays selected.
At 320 × 390 pixels, the tabs scroll with **Details** so they do not cover the
last line. Scroll back up to reach them again.

`test:browser:validation` opens the downloaded file offline and drives this
journey. It checks 320 × 390, 320 × 844, 390 × 844, and 450 × 844 pixels.

With the emviz 0.20.8 build and Chromium 149 on Linux, the last line was
readable at 11 widths from 320 to 768 pixels and at heights of 390, 600, and
844 pixels. The same line was under the button in 9 of the 33 cases on 0.20.7.
The button and **Close** accepted ordinary clicks in all cases without changing
the selection or scroll position.

## Gotchas

At 850 pixels and below, the visual guide is hidden by design. In a diff it is
hidden up to 991 pixels. On the narrowest current Canvas, Validation covers
Details until you close Validation. Other browser engines and physical devices
were not verified for these layout changes.

Playwright's `locator.click()` first scrolls clipped containers, which can move a
control that is off screen for a reader into reach. In a diff, check the
control's position with `document.elementFromPoint` and use `page.mouse.click`.
