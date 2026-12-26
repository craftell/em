# Screen Mock retrieval boundary

## What is connected

The Viewer accepts an already prepared image table in a Current standalone payload. The table maps canonical Screen IDs to image entries, so repeated appearances of a Screen use one stored copy. Canvas and Details use the same lookup. Current export embeds the table; Diff neither renders it nor includes it in the download. The Viewer does not resolve `screen.mock` to a disk path or URL. No packaged CLI response, browser folder import, or external fetch supplies the table. An isolated fixture build can exercise the real CLI and Viewer without enabling retrieval in the packaged build. The CLI's internal `prepareCliViewerMocks` contract can prepare that table for a managed Current view using an injected public-endpoint selector, HTTPS transport, and image verifier. The browser journey injects only offline fixtures; it does not enable an emviz command or change which YAML declarations are accepted.

## Source scope for retrieval

| `screen.mock` source | CLI-backed Current | Browser folder import |
| --- | --- | --- |
| Relative path | Resolve from `paths.event_model_dir/mocks/` (`event-model/mocks/` by default). | Resolve against the same logical folder in the selected project. |
| Absolute path | Supported only in the CLI for a project the operator manages. | Unavailable; no extra file picker. |
| External HTTPS URL | Intended for a project the operator manages. | Intended for a project the operator manages, when the browser can obtain and validate the image bytes. |

`screen.url` remains an external reference link. These rows describe the intended acquisition behavior, not what the current parser accepts or what a production reader can retrieve today.

## Simulated CLI HTTPS contract

The caller supplies the canonical Screen IDs and HTTPS references separately from the Viewer model. The contract returns before calling the transport for Diff. For Current, it requests one selected public endpoint per distinct source URL, keeps TLS validation tied to the original host, and requests an anonymous GET without redirects. It caps streamed bytes and includes an image only after the verifier accepts the bytes. The table contains opaque image keys, not URL or connection data.

`pnpm --filter @emviz/app test:browser:screen-mock` runs two reserved fixture hosts through the CLI contract. The test transport returns fixed PNG bytes in memory and an isolated Chromium decoder verifies them before Viewer import. The journey opens Current, exports and reopens HTML offline, then checks the Diff output. It observes the requested connection settings; it does not prove public address classification, peer pinning, TLS, or production image verification. No CLI route or real transport is connected.

## Isolated CLI local-reader check

The Linux reader under `packages/cli/native/` is not built, packaged, or called by the distributed CLI. Only the isolated checks build and call it. The caller creates the approved fixture directory and passes its open directory descriptor. A reference does not supply or change that descriptor.

The reader asks `openat2` to resolve the reference beneath the descriptor, without symlinks or mount crossings. It checks that the pinned inode is a regular file before reopening that descriptor through procfs, and caps its output at 2 MiB. It does not retry without the kernel restrictions. If the required kernel operation or procfs is unavailable, it emits no image bytes. There is no adapter for other operating systems.

The check uses only ordinary fixed SVG files in a private fixture directory with no other writers. It observes the constrained lookup and exact bytes. It also intercepts the same in-folder lookups to return kernel errors, then checks that the reader emits no bytes and opens no fallback path. The check does not exercise untrusted directory selection, hard-link provenance, concurrent directory changes, invalid image content, or escape attempts. It does not implement absolute-path mapping or establish image safety. The distributed CLI, folder import, and saved HTML do not use this reader.

## Isolated CLI-to-Viewer fixture

The browser journey builds the regular CLI and Viewer entry points in a disposable directory on Linux. The build pins one project, its approved image directory, the non-packaged reader, and the digest of one ordinary SVG. The adapter passes the directory descriptor to the reader and checks the returned bytes against the fixture digest. This is an identity check for a fixed test input, not a general SVG validator.

Only the loopback fixture server for the pinned project can add the table to a fresh Current response with the matching Session Token header. The loopback Session API also returns that Token without the header, so the header does not authenticate a local user. The boundary is the non-distributed build pinned to the disposable project, directory, and exact image bytes. The table is separate from the model, agent context, and `/api/model`. The regular build does not activate the adapter. The Viewer drops the table for a stale Current while retaining the last valid model, and excludes it from Session, Turn, and Git-ref Diff. Current export saves prepared bytes and does not invoke the adapter when reopened.

See the [Screen Mock verification journey](../.agents/skills/verify-emviz/features/screen-mock.md) for the executable check. This fixture adds no browser permissions, HTTPS transport, production reader, or public runtime setting.

## Requirements before connecting any reader

- **Authority:** Define how the operator identifies a managed project independently of the YAML. A YAML reference is not itself permission to read a file or make a request. Define and verify the relative-path boundary on each supported platform. CLI-only absolute-path support does not grant browser filesystem access.
- **Preparation:** Specify who fetches HTTPS bytes, which destinations and redirects can be accepted, and how unavailable, private, or browser-inaccessible resources are reported. Do not use an unchecked image URL as a fallback. Validate file type, SVG image safety, and the approved byte limits before passing image data to the Viewer.
- **Offline:** Save prepared bytes, not retrieval instructions. Define how to separate safe labels and image keys from source references so the image table does not disclose host paths or authorization data. A standalone export must not need the project, credentials, or an image server to display its saved mocks.
- **Diff:** Decide Current versus Diff before asking any acquisition code to run. Session, Turn, and Git-ref Diff must not fetch or read a Mock, including after a view switch or a late Current response. The existing Viewer and export guards do not replace the acquisition guard. Do not put image bytes into the model graph or agent state.

The fixed-image browser journeys cover rendering and offline export. A separate fixture supplies the same prepared image while the Viewer switches to Session diff and exports before and after the intercepted Diff response. The simulated CLI tests cover Current-only acquisition, one entry for duplicate references, and cancellation before reading a late response body. The Git-ref fixtures confirm that `mocks/` images are excluded in both the default and a custom model directory. A configured Slice or a Slice named in a Story remains a model document even if its filename has an image suffix. The isolated local-reader check covers neither production filesystem provenance nor the browser picker. Remote fetching and cancellation in a live session also remain untested.
