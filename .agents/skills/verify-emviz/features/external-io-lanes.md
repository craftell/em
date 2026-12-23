# Processor external input and output lanes

This journey covers CLI Current with explicit `screen.external_io` declarations.
The real-CLI journey has not yet been executed for this feature.

## Setup

Use an isolated copy of the repository model with the welcome email and payment
Processors. Add explicit mail and payment outputs and a separate translator
with an explicit external input. Keep one copy without declarations. Do not
infer external identifiers from the existing model or contact providers.

## Drive

1. Open the copied model through the built CLI. In Current, switch between
   compact and expanded lanes and inspect each Processor, external marker,
   boundary line, and the corresponding signals in Details.
2. Select a Processor, pan and zoom, then switch between compact and expanded.
   Check selection and camera remain unchanged. Compare existing node IDs, X
   coordinates, graph connections, search results and counts.
3. Collapse the owning Story and apply Actor filters. Confirm markers disappear
   with a hidden Processor and reappear when it is visible. Exercise a narrow
   viewport and inspect long labels and nearby cards.
4. Open the copy without declarations. Confirm no external marker is inferred
   from Processor names, GWT, missing Events or Timeline boundaries. Check that
   diff, manual import, and offline export retain their existing presentation.

`pnpm --filter @emviz/app test:browser:external-lanes` runs a fixture-driven
browser check. It does not replace the real-CLI journey or validate real
external services.
