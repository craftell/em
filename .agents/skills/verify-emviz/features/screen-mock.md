# Screen Mock display and offline export

Use this journey after changing Current mock rendering, repeated Screen bindings, standalone export, or the simulated CLI HTTPS acquisition contract. It exercises the built Viewer first with a fixed SVG table, then with fixed PNGs verified by the isolated browser and prepared through the CLI contract. The transport and session responses are fixtures. The journey uses no live reader, external service, or running feedback agent.

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:screen-mock
```

The journey opens the two occurrences of the Cart Screen in **Current**, selects a Screen, and downloads through **Open menu → Export**. It checks the fixed frame dimensions and space above the Command, keeps the existing external reference and model graph, and finds a single copy of the image in the download. It then opens that HTML without a network connection and decodes the two Canvas images and the Details image.

For **Diff**, the journey opens a fixture with the same prepared SVG table as Current, selects the changed Screen, inspects the old version, exports, and opens the saved result offline. Even with the table present at load, the image frame and bytes are absent. Check the Current and Diff captures, their offline counterparts, and `viewer-after.json`.

For the **Session diff** switch, an intercepted Current session response supplies a prepared table to an isolated Viewer build. Select the Cart Screen, choose **Agent → Session diff**, and use **Open menu → Export** both while the response is pending and after the Diff list appears. Check `mock-view-switch.json` for zero frames, bundled mocks, and outbound attempts. This does not exercise a production acquisition lifecycle.

For **simulated CLI HTTPS**, check `mock-cli-https.json` for two reserved hosts, a selected endpoint per host, a GET bound to the original TLS name without credentials or redirects, and `verified` before Viewer import. Each Current shows the PNG twice on Canvas and once in Details, embeds one copy, and decodes all three images offline. Diff and export start no mock acquisition.

For Git-ref Diff compatibility, run `pnpm --filter emviz exec vitest run src/git-mock-exclusion.test.ts src/git-native-path.test.ts`. Both model directories must retain the three Screen slices, including the two explicitly referenced by Stories, without materializing either fixture SVG. The path test exercises Windows absolute-path semantics in the native predicate without a Windows device.

### Isolated CLI local reader

On Linux with `openat2`, a C compiler (`cc`) with static libc, and `strace`, run:

```sh
node scripts/verify-screen-mock-local.mjs
```

The command statically links the non-packaged reader in a disposable folder so the trace contains no loader opens. It passes an open descriptor for the fixture's private `mocks/` directory and checks two normal SVG references, one below a subdirectory. Each success reports exact bytes and the complete open trace: constrained `openat2`, the procfs descriptor directory, and a reopen of the descriptor returned by `openat2`. Each `ENOSYS`, `EINVAL`, or `EPERM` injected for the same references must leave only the failed lookup in the trace, with exit status 2 and no bytes. The command removes the binary, fixed SVGs, and trace on exit. Save stdout outside the checkout if you need evidence.

No boundary escape test is part of this journey. It does not exercise the packaged CLI, production image validation, the native folder picker, real DNS or HTTPS, or acquisition and cancellation in a live session. See [Screen Mock retrieval boundary](../../../../docs/screen-mock-retrieval.md) before connecting an adapter.

### Isolated regular CLI Current, Diff, and offline export

On the same Linux setup, run the regular build, then the isolated browser journey:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout node --test packages/app/tests/screen-mock-cli.browser.mjs
```

The journey starts the built CLI against a disposable Checkout project and traces image-file opens while checking that its Current view and session response contain no mock. It then builds another copy of the same entry points with a fixture bound to the disposable project. No runtime flag enables the reader in the distributed build. The isolated Session Token header selects the fixture request path; it does not authenticate a local user. Keep the project and image pinned to the disposable fixture.

Select **Cart** and check that the exact fixed SVG decodes in Canvas and Details. Export from the regular controls and check the entire download for exactly one copy of the fixed image. Make the fixture YAML invalid and check that the same model stays visible but its mock disappears from the view and from a new export. Restore the same YAML and check that the image returns. Apply an edit with the direct, local Agent protocol, then open and export **Session diff**, **Turn diff**, and **Git-ref Diff**. Check the responses, frames, and HTML for zero images. Read the actual `openat2` trace and Git command trace for no image acquisition on the comparison paths. Finally stop both CLI servers, move the fixture image directory, and reopen the Current download in an offline Chromium context. Both images must decode without a new image read or HTTP request.

With `EMVIZ_EVIDENCE_DIR`, the run keeps `observation.json`, screenshots, and matching ARIA snapshots outside the checkout. It removes the disposable model, Git repository, privately compiled builds, traces, and download files. This does not cover production file authority, arbitrary SVG validation, the browser folder picker, HTTPS, other operating systems, or every acquisition timing.

### Regular CLI and folder input with memory sources

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout node --test packages/app/tests/screen-mock-candidate.browser.mjs
```

The normal CLI must return no mock table for the disposable Checkout model. A private build substitutes a memory source. Open the URL printed by `serve` and the positional command, or returned by `open`, without adding a Token by hand. Select **Cart** in Current and check that the JPEG decodes in Canvas and Details. **Open menu → Export** saves one copy. Replacing the memory image updates the display without changing the model revision. A held image response is cancelled at the deadline and Current still returns the model, without the table. The model API, Agent context, stale Current, and Session and Turn comparisons must not get image bytes. Open CLI **Git-ref Diff** and check that its view and download contain no mock and that the memory source was not called.

The folder check sends virtual files to **Import folder**. Both inputs exercise the `./event-model` spelling with explicit event and Story paths. The private Viewer supplies only the referenced JPEG. Check Canvas and Details independently for a visible image that decodes, then check the saved HTML. With a held source, the model opens before the deadline. Release the result after cancellation and check that it is absent from the view and export. **Import files** does not invoke the image source, and the regular Viewer has no source even on **Import folder**. The journey records `cli-observation.json`, `folder-observation.json`, and screenshots of Current, folder import with and without the mock, and Git-ref Diff. For `open`, let the CLI finish its own startup deadline and verify that the recorded server PID exits before removing the fixture. The journey creates no image file, drives no native image picker, and contacts no external service. It does not verify file access, physical membership, SVG validation, or public HTTPS.

### Private Linux Reader without image-file reads

On Linux with Node, FFmpeg, Python with Expat, and `prlimit`, run the private candidate against memory inputs. Build the workspace first so the Current test can use the real parser.

```sh
node --test scripts/screen-mock-private-{scope,projection,reader}.test.mjs
node --test packages/cli/private/screen-mock-{image,current,handler,startup}.test.mjs
```

The first command checks folder-relative names, YAML projection, and operator-handle identity and lifetime with a memory transport. In the projection check, raising the number of protected locators from 1 to 256 must not increase visible model traversals. A locator that remains within a visible value or key must still block projection. The second command checks decoding PNG and JPEG, static SVG validation, exact prepared bytes, opaque image keys, duplicate references, the table budget, and cancellation. The handler test supplies model YAML from memory and sends simulated HTTP messages. Only a fresh Current request with the matching Token calls the provider. Check that Current, stale Current, Session Diff, Turn Diff, and captured Agent context omit the private locator. An invalid declaration returns `L12` on startup and after an edit without blocking the model or reading an image. For a model at the project root, relative and absolute references use the same approved folder. Session close cancels a held verifier, waits for it to finish, and returns no image table. The tests pass images through pipes or buffers; they do not run the native Reader, an HTTP listener, or the Viewer. To observe whether the exercised processes attempted connections, optionally trace the second command with `strace -f -qq -e trace=%network` and keep the trace outside the checkout. Distinguish local socket pairs used for child-process pipes from network connections. Neither command checks the physical Reader boundary, the Viewer or saved HTML, or a live transport.

The startup test drives the bundled CLI with a memory filesystem, simulated descriptor, and simulated HTTP server. Check that `serve` selects `127.0.0.1`, requires the matching grant before model reads, and gives the image table only to fresh Current with the Token. Requests without the startup Token or with a wrong Token must receive 403 before reading model or image data, and the response must not contain the Token. Use the Token from the printed Viewer URL to check that Current still opens. Normal loopback Session requests still work without one. Check that a missing private model never falls back to a parent, including when the configuration disappears after startup. With the CLI still open, compare a normal YAML edit with a replacement directory at the same path. Only the normal edit loads; a replacement keeps the last model as stale without reading the new YAML or starting a Mock read. Reopen the same simulated project and check that it retains collapsed stories and lane settings. A different project with identical YAML must start with neither preference. The test also checks that close and startup failure release the descriptor, and that normal CLI help does not select the private mode. The guard against CLI Git-ref Diff and Consultation is not evidence that those paths are wired.

To build the candidate without starting it, pass a new absolute directory outside the checkout to `node packages/cli/private/build.mjs`. This compiles the launcher and Reader and copies the existing Viewer build. Do not execute those binaries as part of the memory checks. In an authorized live run, the launcher takes four arguments: the absolute Node executable, the private `index.mjs`, the project directory, and the separately approved image directory. A YAML path is never the fourth argument by default.

### One disposable JPEG through isolated CLI Current

Use this separate journey to observe a disk image through Linux's constrained Reader and the CLI's shared Current image table. It needs the compiler, `strace`, and `openat2` from the isolated Reader journey. After `pnpm build`, run `node --test packages/app/tests/screen-mock-disposable-jpeg.browser.mjs` to prepare without a disk image or a running CLI. Only use the following mode for an authorized live read:

```sh
EMVIZ_DISPOSABLE_JPEG_LIVE=1 EMVIZ_TEMP_DIR=/path/to/scratch \
  EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  node --test packages/app/tests/screen-mock-disposable-jpeg.browser.mjs
```

The private build admits only the generated `Checkout/event-model/mocks/cart.jpg`. Read `reader-observation.json` even if the Viewer fails: it records exit status and redacted opens, distinguishes an unavailable OS lookup from an unconfirmed Reader launch, and survives scratch cleanup. A successful run shows a constrained lookup and matching descriptor reopen for each attempt, two visible frames and one whole-HTML copy in `observation.json`. Check Cart in `current.png` and `offline.png`. The offline screenshot is taken after the owned CLI exits and the JPEG is deleted; no outbound HTTP request should be attempted. If the CLI ignores SIGTERM, the journey forces that owned process to exit before cleanup; that run is not a pass. The journey does not enable package retrieval or check general image validation, other files or operating systems, Diff, or the native picker.
