---
bump: minor
---
emviz now names each Query and Event field that has no source. A Query field
takes its source from an Event it reads, and an Event field from a Command that
produces it; otherwise declare it in the new optional `field_sources`. Details
lists the source of each field (**+N** opens the rest of a long list), and a diff
lists changed declarations.

## Compatibility

Models without `field_sources` keep the same nodes and edges. Validation now adds
a warning per Query field and an info finding per Event field without a source,
so a model that had none can show warnings after upgrading. A broken
`field_sources` declaration is an error. emviz 0.31.0 and earlier ignore the key.

## Verification

Unit tests cover the parser, validator and diff. The public example reports no
field findings. Browser checks and the final runs are recorded in the pull
request.
