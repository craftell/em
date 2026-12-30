---
bump: minor
---
**Fit View** now shows both ends of a wide diagram, including branch labels.
Below 50%, lines mark the Stories and a blue outline marks the selection.
Point to a line or tap it to see the name. Activate the name to go there, or
focus a name and use the arrow keys and Enter. The selected Slice has its own
shortcut, even if it belongs to no Story.

## Compatibility

Fit can zoom out below 1%. It keeps the selection and the open Stories. Use
**Back** once to return to the previous view. Other zoom controls do not add
history entries. The initial 20% minimum and the first change in a diff stay
the same. **Story overview** still folds Stories into summaries in expanded
lanes. Export again for the new controls in saved HTML.

## Verification

In Chromium on Linux, all seven Slice headings in the repository example fit
at 1440, 390 and 320 pixels with both light and dark OS preferences. At 320
pixels the example filled 288 pixels of the canvas instead of 120. Browser
checks covered touch, hover, arrow keys, Escape, Back, Forward, and the two
branches of the Ordering example. These were not physical device tests.
