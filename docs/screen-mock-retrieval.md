# Screen Mock retrieval boundary

## What is connected

The Viewer accepts a prepared image table in a fresh Current session, a Current folder import, or a Current standalone payload. The table maps canonical Screen IDs to image entries, so repeated appearances use one stored copy. Canvas and Details share the lookup. Current export embeds the table; Diff neither renders nor saves it. The Viewer does not resolve `screen.mock` to a disk path or URL. The packaged CLI and browser app ship without image sources, so a declaration alone does not load an image.

## CLI and folder connection

The CLI asks its source for a table only on fresh loopback Current requests that already carry the matching Session Token. For the private candidate with a source, the CLI's usual Viewer URL carries the Token in its fragment. The loopback URL is unchanged in the packaged CLI. The Token is not local user authentication. The table and its image revision are separate from the model, the YAML revision, and the Agent context.

The existing folder input passes only exact names found in the selected project. The individual file input never attaches a Mock table. Both inputs resolve relative references through `paths.event_model_dir/mocks/`. Equivalent directory spellings such as `./event-model` and `event-model/` use the same key; absolute and parent directory paths do not produce a key. Both inputs deduplicate by reference and cap prepared bytes at 2 MiB per image and 8 MiB per table.

A Current response sends the model without a table if the source does not finish within three seconds. Folder import opens the model without waiting for images, and attaches a table only if it finishes before that deadline for the current selection. Late results do not update the Viewer or enter an export.

A source must establish that each file is authorized and safe before supplying bytes. The CLI does not treat a model root as read permission. The browser's `FileList` does not establish physical directory membership or rule out symlinks. Neither default adapter falls back to reading a file or fetching a URL. The memory-source journey injects JPEG bytes into non-distributed builds without creating image files or calling a native picker. It does not change the YAML declaration contract or enable a runtime switch.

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

The Linux reader under `packages/cli/native/` is used by the isolated checks and the private Linux build, not by the distributed CLI. In the isolated check, the caller creates the approved fixture directory and passes its open directory descriptor. A reference does not supply or change that descriptor.

The reader asks `openat2` to resolve the reference beneath the descriptor, without symlinks or mount crossings. It checks that the pinned inode is a regular file before reopening that descriptor through procfs, and caps its output at 2 MiB. It does not retry without the kernel restrictions. If the required kernel operation or procfs is unavailable, it emits no image bytes. There is no adapter for other operating systems.

The check uses only ordinary fixed SVG files in a private fixture directory with no other writers. It observes the constrained lookup and exact bytes. It also intercepts the same in-folder lookups to return kernel errors, then checks that the reader emits no bytes and opens no fallback path. The check does not exercise untrusted directory selection, hard-link provenance, concurrent directory changes, invalid image content, or escape attempts. It does not implement absolute-path mapping or establish image safety. The distributed CLI, folder import, and saved HTML do not use this reader.

## Isolated CLI-to-Viewer fixture

The browser journey builds the regular CLI and Viewer entry points in a disposable directory on Linux. The build pins one project, its approved image directory, the non-packaged reader, and the digest of one ordinary SVG. The adapter passes the directory descriptor to the reader and checks the returned bytes against the fixture digest. This is an identity check for a fixed test input, not a general SVG validator.

Only the loopback fixture server for the pinned project can add the table to a fresh Current response with the matching Session Token header. The loopback Session API also returns that Token without the header, so the header does not authenticate a local user. The boundary is the non-distributed build pinned to the disposable project, directory, and exact image bytes. The table is separate from the model, agent context, and `/api/model`. The regular build does not activate the adapter. The Viewer drops the table for a stale Current while retaining the last valid model, and excludes it from Session, Turn, and Git-ref Diff. Current export saves prepared bytes and does not invoke the adapter when reopened.

See the [Screen Mock verification journey](../.agents/skills/verify-emviz/features/screen-mock.md) for the executable check. This fixture adds no browser permissions, HTTPS transport, production reader, or public runtime setting.

## Private Linux Reader candidate

The private modules in `packages/cli/private/` form a separate acquisition path. The Linux launcher takes an operator-selected project and image directory, independently of YAML. It uses a symlink-free `openat2` lookup to open that directory and passes its descriptor to the private CLI. Before reading the model, the CLI checks the directory name and inode, takes a close-on-exec descriptor, and closes the inherited one. Neither program falls back to opening a YAML path. Relative declarations use `mocks/` under the configured model directory, including when that directory is the project root. Absolute and relative declarations both require the approved folder and can resolve to one image entry. Closing the session cancels acquisition and validation and waits for pending preparations to finish. The Reader releases the handle after its own work ends.

A separate YAML projection leaves the original source available for revision and editing. It returns an absolute declaration only to the private caller, not in the projected model text. Invalid declarations that can be safely removed produce `L12` without blocking the model or triggering an image read. The projection still refuses to return model text if it cannot remove a protected locator. The packaged parser still accepts relative references only.

The private verifier uses bounded pipe input with explicit PNG or JPEG decoding and an XML policy for static, self-contained SVG. The SVG subset accepts common geometry, text, and internal paint references; it rejects DTDs, processing instructions, external resources, embedded content, and unrecognized elements or attributes. Unsupported formats and unavailable decoders do not produce an image. An accepted image retains its original bytes. The private Current preparer shares verified entries under opaque keys and does not include the grant or source names in the table.

The private build reuses the existing `serve` server and Feedback handler on `127.0.0.1`. Use the complete startup Viewer URL: its Token is required for private API requests, including Session and model requests. A request without the Token gets no model, images, or Token. This does not change normal loopback access or add a Token requirement to standalone HTML. The private build keeps original YAML for revision matching and uses projected model text for the Viewer, Session and Turn comparisons, and captured Feedback Agent context. The private CLI opens only the selected project. If a different directory is now at the same path when the CLI refreshes, it keeps the last model as stale and does not start a Mock read. Its model uses an opaque project identifier in place of the host root so Canvas settings persist across restarts without being shared with another project. The private build does not auto-sync or enable detached `open`, CLI Git-ref Diff, or Consultation, which needs its own projected model input. The normal CLI does not install the Reader or change those commands.

The startup test passes a simulated grant, model, and requests through the bundled CLI. It does not execute the native programs, listen on a socket, or verify physical containment, the browser, or saved HTML. Stdin input alone does not guarantee network isolation; the separate trace records whether the exercised processes attempted socket connections.

## Requirements before connecting any reader

- **Authority:** Use the operator's selected image directory independently of the YAML. A YAML reference is not permission to read a file or make a request. Verify each supported platform's physical path boundary before installing its source. CLI-only absolute-path support does not grant browser filesystem access.
- **Preparation:** Specify who fetches HTTPS bytes, which destinations and redirects can be accepted, and how unavailable, private, or browser-inaccessible resources are reported. Do not use an unchecked image URL as a fallback. Validate file type, SVG image safety, and the approved byte limits before passing image data to the Viewer.
- **Offline:** Save prepared bytes, not retrieval instructions. Define how to separate safe labels and image keys from source references so the image table does not disclose host paths or authorization data. A standalone export must not need the project, credentials, or an image server to display its saved mocks.
- **Diff:** Decide Current versus Diff before asking any acquisition code to run. Session, Turn, and Git-ref Diff must not fetch or read a Mock, including after a view switch or a late Current response. The existing Viewer and export guards do not replace the acquisition guard. Do not put image bytes into the model graph or agent state.

The fixed-image browser journeys cover rendering and offline export. A separate fixture supplies the same prepared image while the Viewer switches to Session diff and exports before and after the intercepted Diff response. The simulated CLI tests cover Current-only acquisition, one entry for duplicate references, and cancellation before reading a late response body. The Git-ref fixtures confirm that `mocks/` images are excluded in both the default and a custom model directory. A configured Slice or a Slice named in a Story remains a model document even if its filename has an image suffix. The isolated local-reader check covers neither production filesystem provenance nor the browser picker. Remote fetching and cancellation in a live session also remain untested.
