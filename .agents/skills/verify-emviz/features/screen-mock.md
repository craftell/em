# Screen Mock display and offline export

Use this journey after changing Current mock rendering, repeated Screen bindings, standalone export, or the simulated CLI HTTPS acquisition contract. It exercises the built Viewer first with a fixed SVG table, then with fixed PNGs verified by the isolated browser and prepared through the CLI contract. The transport and session responses are fixtures. The journey uses no live reader, external service, or running feedback agent.

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:screen-mock
```

The journey opens the two occurrences of the Cart Screen in **Current**, selects a Screen, and downloads through **Open menu → Export**. It checks the fixed frame dimensions and space above the Command, keeps the existing external reference and model graph, and finds a single copy of the image in the download. It then opens that HTML without a network connection and decodes the two Canvas images and the Details image.

For **Diff**, the journey opens a fixture with the same prepared SVG table as Current, selects the changed Screen, inspects the old version, exports, and opens the saved result offline. Even with the table present at load, the image frame and bytes are absent. Check the Current and Diff captures, their offline counterparts, and `viewer-after.json`.

For the **Session diff** switch, a test-only build supplies a prepared Current image table while the unmodified Viewer controls use intercepted session responses. Select the Cart Screen, choose **Agent → Session diff**, and use **Open menu → Export** both while the response is pending and after the Diff list appears. Check `mock-view-switch.json` for zero frames, bundled mocks, and outbound attempts. This does not exercise a production acquisition lifecycle.

For **simulated CLI HTTPS**, check `mock-cli-https.json` for two reserved hosts, a selected endpoint per host, a GET bound to the original TLS name without credentials or redirects, and `verified` before Viewer import. Each Current shows the PNG twice on Canvas and once in Details, embeds one copy, and decodes all three images offline. Diff and export start no mock acquisition.

For Git-ref Diff compatibility, run `pnpm --filter emviz exec vitest run src/git-mock-exclusion.test.ts src/git-native-path.test.ts`. Both model directories must retain the three Screen slices, including the two explicitly referenced by Stories, without materializing either fixture SVG. The path test exercises Windows absolute-path semantics in the native predicate without a Windows device.

### Isolated CLI local reader

On Linux with `openat2`, a C compiler (`cc`) with static libc, and `strace`, run:

```sh
node scripts/verify-screen-mock-local.mjs
```

The command statically links the non-packaged reader in a disposable folder so the trace contains no loader opens. It passes an open descriptor for the fixture's private `mocks/` directory and checks two normal SVG references, one below a subdirectory. Each success reports exact bytes and the complete open trace: constrained `openat2`, the procfs descriptor directory, and a reopen of the descriptor returned by `openat2`. Each `ENOSYS`, `EINVAL`, or `EPERM` injected for the same references must leave only the failed lookup in the trace, with exit status 2 and no bytes. The command removes the binary, fixed SVGs, and trace on exit. Save stdout outside the checkout if you need evidence.

No boundary escape test is part of this journey. It does not exercise the packaged CLI, production image validation, the native folder picker, real DNS or HTTPS, or acquisition and cancellation in a live session. See [Screen Mock retrieval boundary](../../../../docs/screen-mock-retrieval.md) before connecting an adapter.
