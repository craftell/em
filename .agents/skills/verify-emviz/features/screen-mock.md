# Screen Mock display and offline export

Use this journey after changing Current mock rendering, repeated Screen bindings, standalone export, or the simulated CLI HTTPS acquisition contract. It exercises the built Viewer first with a fixed SVG table, then with fixed PNGs verified by the isolated browser and prepared through the CLI contract. The transport is in memory. No live reader, external service, or feedback session is involved.

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:screen-mock
```

The journey opens the two occurrences of the Cart Screen in **Current**, selects a Screen, and downloads through **Open menu → Export**. It checks the fixed frame dimensions and space above the Command, keeps the existing external reference and model graph, and finds a single copy of the image in the download. It then opens that HTML without a network connection and decodes the two Canvas images and the Details image.

For **Diff**, the journey selects a changed Screen, inspects the old version, exports, and opens the saved result offline. It checks that the image frame and image bytes are absent. The evidence directory receives the Current and Diff captures, their offline counterparts, and `viewer-after.json`.

For **simulated CLI HTTPS**, check `mock-cli-https.json` for two reserved hosts, a selected endpoint per host, a GET bound to the original TLS name without credentials or redirects, and `verified` before Viewer import. Each Current shows the PNG twice on Canvas and once in Details, embeds one copy, and decodes all three images offline. Diff and export start no mock acquisition.

A pass does not cover real DNS or HTTPS policy, production validation, the native folder picker, or transitions and late responses in a live session. See [Screen Mock retrieval boundary](../../../../docs/screen-mock-retrieval.md) before connecting an adapter.
