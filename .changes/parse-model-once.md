---
bump: patch
---
emviz refreshes a model faster. It used to parse the whole model twice on each read. Now it parses the model a second time only when a Story names a Slice file that is not found in the features folder.

## Compatibility

Nothing else changes. The model, the findings and the diffs are the same.

## Verification

The previous and the new reader returned the same result for 1,500 generated projects and for the Git baselines of 100 more. For the public example model, the median response of the local server went from about 17 ms to 12 ms with the same content. The final `pnpm check` and `pnpm test` runs are recorded in the pull request.
