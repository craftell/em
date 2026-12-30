# Screen Mock display, read boundary, and export

Use a new disposable project and a separate network namespace with only
loopback. Do not run the local file journey against an operator's project.

## Package journey

Build the workspace from the commit under review. Use the release packer to assemble the archive in a disposable directory:

```sh
npm pack --offline --pack-destination "$SCRATCH" ./packages/cli
```

Check the manifest's `bin.emviz`, the Viewer, and the SVG policy. Check both
native helpers are executable in the archive and in an offline npm install.
`pnpm pack` is not equivalent: it loses executable bits on the native helpers.
The package requires Node 20.19.0 or later; do not report testing the oldest
version unless it ran on that version.

Run the extracted CLI and the local Chromium journey in the existing isolated
runner. Set `EMVIZ_HOST_NET_NS` to the outer network namespace, bring up loopback
inside the new namespace, and pass three absolute paths to the journey:

```sh
node packages/app/tests/screen-mock-package.browser.mjs "$EXTRACTED_BIN" "$SCRATCH" "$EVIDENCE"
```

The script creates images and a baseline commit only inside the temporary
Checkout. It also adds `192.0.2.1` to the isolated loopback link, serves with
`--host` on that address, and checks the images and the refusal without the
Token there. It opens the Viewer, checks the Current table and Viewer using three
formats, selects an occurrence Timeline, checks unreadable references and an
HTTPS URL declared without `--screen-mock-https`, exports Current and both
Session/Turn comparisons, and opens the existing Git-ref
comparison. It holds a Current image download while switching to Session, checks
Export before and after attempting late delivery, and releases the same Session
request to check the settled Viewer and Export. For a separate cancellation,
attach the tracer to the server after the launcher has granted the folder and
reported its URL. Stop only the native reader at its granted-descriptor lookup.
The completed trace checks all three resolution flags and confirms the reader
did not reopen or read the file. Check one content open per readable name, including aliases, and
no reads through alternate paths or Diff. The journey disables the launcher
and then the SVG policy in separate runs of the disposable package. It saves
both Viewer reasons and confirms no image file operations for the affected
format. After shutting down the CLI and removing the source images, it checks
the saved HTML in an offline Chromium context.
Keep the screenshots and redacted observation JSON. Remove the entire scratch
directory and all processes when done. A successful test of missing helpers on
Linux is not a test on Mac, Windows, or ARM64.

## Remote address journey

Linux only. Run it on the built CLI against a disposable copy of a project that
declares Screen Mocks, on the address the change is meant for, such as this
computer's Tailscale IP:

```sh
pnpm build
PUBLIC_IMAGE_URL=<public https image> node .agents/skills/verify-emviz/scripts/screen-mock-remote-journey.mjs \
  packages/cli/dist/index.js "$PROJECT" event-model/mocks "$HOST_IP" "$EVIDENCE"
```

It reads the declared Screen Mocks from the Slice files itself and requires one
bound node with a ready image for each, shown on the Canvas and in Details, both
with and without `--host`. It also checks the listening address, a 403 with no
image and no Token on the listed API routes without the exact Token, outside
files that are neither served nor read, and both HTTPS flag forms.

For slow images it holds the image download back in the browser, requires the
model to show with **Loading images** and no image, edits a Slice and waits for
the new name, then releases the download and requires the images.

`PUBLIC_IMAGE_URL` downloads that image; without it the HTTPS part is skipped.
The script copies the project, edits only a regular file inside the copy, and
leaves the original unchanged. It does not show access from another device.

It passed on Linux x64 with a second loopback address standing in for the
remote one.

## Browser folder journey

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:folder-mocks
```

The check imports a disposable folder with PNG, JPEG, SVG, refused, damaged and
missing Mocks, a signed URL and an absolute path. It saves Current, removes the
SVG and reopens the saved HTML offline. The saved HTML must hold neither the URL
nor the path, and its Source must show `mock: <hidden>` with the comment kept,
while the importing page still shows both values. A second run with a Firefox
user agent shows the reason and saves no image. A third run holds the image check
back for a minute of page time and requires the model with **Loading images**
first and every image afterwards. It also gives 6,005 generated SVG files to the
CLI policy and the browser check and requires the same answers; it needs
`python3`. It then gives 24 PNG files of 4096 by 4096 pixels to the browser
check, one after another, and requires it to accept all of them. Only Chromium 149 and earlier can fail that part, so it
stops protecting the check when Playwright moves to a later one.

Playwright fills the folder input itself, so it does not show which entries a
browser's folder dialog leaves out. To check that, choose a folder in the real
dialog that holds a symbolic link to an image outside it, and confirm the Screen
shows `File not found`. This was measured by hand on Linux Chromium 149 only.

## Public HTTPS journey

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout pnpm --filter @emviz/app test:browser:screen-mock-https
```

Linux only. The test re-runs itself in new user, network and mount namespaces,
gives loopback a public and a private address, and maps test host names to them.
Nothing leaves the computer; it is skipped where the namespaces cannot be made.
The built CLI serves a project with PNG, JPEG, SVG, internal, redirecting,
missing and script-bearing URLs. It checks each Details reason, that the model
responses and saved HTML omit the URLs, offline reopening, that Session diff
downloads nothing, that nothing is downloaded without the flag, and that the
private server receives no connection.

It does not show that a real public host, its certificate chain or a real DNS
resolver works. Check one real image by hand, with the user's permission for the
request.

## macOS and Windows journey

```sh
pnpm release:pack
mkdir "$SCRATCH/runner"
cp packages/app/tests/screen-mock-portable.browser.mjs "$SCRATCH/runner/"
npm install --prefix "$SCRATCH/runner" playwright@1.61.0 ./artifacts/emviz-*.tgz
node "$SCRATCH/runner/screen-mock-portable.browser.mjs" "$SCRATCH/runner/node_modules/emviz/dist/index.js" "$EVIDENCE"
```

The journey serves a disposable project and checks the token, the absence of
absolute paths, the images and reasons on Canvas and in Details, one copy of each
image in saved HTML, Session and Turn diff without images, and the saved HTML
offline. It adds 14 Screens with images of 4096 by 4096 pixels and requires all of
them to be shown. On macOS and Windows it also stalls the browser's image decode,
requires the model to open and save HTML without the unchecked images, and
requires those images once the decode answers. It runs
on Linux x64, macOS and Windows. On Linux it covers the native
reader, so it does not show how the macOS and Windows reader behaves. The
`screen-mock-platforms` workflow runs it, and
`packages/cli/screen-mock/screen-mock-portable.test.mjs`, on a Windows runner.
No CI job runs them on macOS.

For emviz 0.26.0 the journey passed on Linux x64 with Chromium.

## Focused checks

```sh
node --test packages/cli/screen-mock/*.test.mjs scripts/screen-mock-private-*.test.mjs
pnpm --filter @emviz/app test:browser:screen-mock
```

The bundle tests cover the token gate, descriptor lifetime, projection, Current
budget and cancellation, and no-read behavior on unsupported targets or without
a validator. They also check that a YAML mistake is reported with its file, line,
and cause, and without model text. They do not run a native launch.
The browser regressions check
rendering, one copy per image, and suppression before and after a Diff response.
This is distinct from inspecting the packaged CLI.

CI does not run the package journey. Run it after a change to the accepted Mock
declarations, the reasons in Details, or the packed files. It passed on Linux
x64 with the 0.24.0 package built from `2935c2e`.
