---
bump: minor
---
An optional `business-map.yaml` orders features in time, with named branches.
Choose **Business map** in the **Timeline** selector to see them on one map and
open a business or a story from it. See `docs/business-map.md`.

## Compatibility

A project without the file opens as before and gets no new finding. Earlier
versions ignore the file. A diff does not draw the map and lists its changes.

## Verification

Unit tests for the parser, the layout and the diff, and a real-server browser
journey on the public example split into four features
(`pnpm --filter @emviz/app test:browser:business-map`). Agent evaluations of the
added skill cases were not run.
