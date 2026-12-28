# Processor external input and output lanes

This journey covers CLI Current with explicit `screen.external_io` declarations.
The journey has been run with the real CLI and Chromium against an isolated model.
The editing check covered one YAML document edit, not every editing Tool.

## Setup

Use an isolated copy of the repository model with the welcome email and payment
Processors. Add explicit mail and payment outputs, including two outputs from
one Processor to different systems, and a separate translator with an explicit
external input. Keep one copy without declarations. Do not infer external
identifiers from the existing model or contact providers.

## Drive

1. Open the copied model through the built CLI. In Current, switch between
   compact and expanded lanes and inspect each Processor, external marker,
   boundary line, and the corresponding signals in Details.
2. Select a Processor, pan and zoom, then switch between compact and expanded.
   Check selection and camera remain unchanged. Compare existing node IDs, X
   coordinates, graph connections, search results and counts.
3. Collapse the owning Story and apply Actor filters. Confirm markers disappear
   with a hidden Processor and reappear when it is visible. Pan and zoom a narrow
   viewport with multiple markers. Check that labels avoid markers, each arrow
   ends visibly at its target boundary, and every path stays visible when one
   Processor has multiple external systems in the same direction. Check that
   external markers do not cover the Processor's existing connections, and
   their detours do not share a line with external connections.
4. Open the copy without declarations. Confirm no external marker is inferred
   from Processor names, GWT, missing Events or Timeline boundaries. With the
   declared copy, check that a diff, a manual import, and an offline export draw
   the same external markers. The [diff journey](review-diffs.md) covers a changed
   declaration.
5. Use a supported existing YAML editing operation on a declared Processor slice,
   then reload it and compare every external declaration before and after. This
   does not establish preservation by every agent or third-party editing Tool.

`pnpm --filter @emviz/app test:browser:external-lanes` runs a fixture-driven
browser check. It does not replace the real-CLI journey or validate real
external services.
