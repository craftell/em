---
bump: minor
---
You can try emviz in a browser without installing it, at https://craftell.github.io/em/. The page is the public example model saved as a standalone HTML file.

emviz now has a license: MIT.

Running `emviz` in a folder without an Event Model also prints the sample link and how to create a model.

The two lane buttons read **Compact** and **Expanded** instead of 集約 and 展開.

## Compatibility

Only the wording of the lane buttons and of the missing-model message changes. A saved lane choice is kept.

## Verification

The sample was built with `pnpm sample:build`, served over HTTP and opened in a new Chromium profile: search and Details worked, with no page errors and no requests besides the page itself. The publishing workflow has not deployed yet.
