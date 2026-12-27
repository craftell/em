# Screen Mock retrieval

`emviz serve . --screen-mock-dir event-model/mocks` opens a regular emviz
viewer. In this mode, the command prints a local viewer URL with a session token.
Use the complete URL and keep it private. The command accepts a project root
and one operator-selected folder. A declaration alone gives no file permission.

A user screen can declare one `mock` path. Relative names resolve from
`paths.event_model_dir/mocks/`; absolute Linux paths are supported only in this
explicit CLI mode. Both must resolve inside the approved folder. Use a grant folder without `..`
components; the CLI refuses those before selecting a directory. The CLI reads
PNG, JPEG and static SVG from regular files, up to 2 MiB per image and 8 MiB of
unique encoded bytes. Duplicate references to one approved name share a copy.
An omitted declaration needs no frame. An invalid declaration reports L12.
A valid declaration that cannot supply a safe image shows a reason in Details.

## Runtime and packages

The npm package keeps one `emviz` entry point on all platforms and Node 20.19.0
or later. The Linux x64 package build compiles two static helpers, for directory
selection and file reads. The helpers and SVG policy ship outside `dist/app`.
Nothing compiles or downloads on npm install. The publisher should assemble the
package with `npm pack` on Linux x64; builds on other platforms omit these files.
The [release workflow](releasing.md) checks both helper file modes.

Local retrieval requires Linux `openat2`, procfs, and the appropriate image
validator. PNG and JPEG use `/usr/bin/ffmpeg`; SVG uses `/usr/bin/python3` and the
packaged policy. Both need `/usr/bin/prlimit`. The flag leaves the model usable
when a reader or validator is missing and does not fall back to opening a file.
The regular viewer and unflagged CLI do not require these components.

## Authorization and visibility

The launcher opens the chosen folder independently of YAML and passes its open
descriptor. The reader resolves names beneath it without symlinks or mount
crossings. It checks the inode is a regular file before reading through procfs.
The model root does not prove that a file is in an approved folder. Keep the
approved directory under an operator's control. This policy
checks lookup and file type, not where a hard link's inode originated.

The CLI validates image contents through bounded pipes. The SVG policy allows a
static self-contained subset and rejects external loads, embedded content, XML
document types, and processing instructions. The viewer only renders validated
bytes in an image element; it does not navigate to a source file or inject SVG
markup. It keeps opaque image keys and an image revision separate from the
model, YAML revision, and Agent context. Current exports embed the image bytes
once without host absolute mock paths, Mock URLs, credentials, or retrieval
instructions.

Only a fresh, token-authorized Current response can prepare a table. A late or
cancelled result does not update the viewer or an export. Session, Turn, and
Git-ref Diff neither acquire nor display images, and they do not embed them.
Source and model responses omit protected Mock locators even when `serve` runs
without the flag. For a YAML mistake in a model file, the error gives the file,
the position, and the cause, but never quotes the file.
In image mode, comparison responses do not return the launch
token; the Viewer still sends it from the startup URL. Consultations,
remote startup and detached `open` are not part of this read mode. Existing
unflagged startup keeps its behavior.

## Public HTTPS images

`emviz serve . --screen-mock-https` lets the CLI download the `https://` URLs
that user screens declare. A declaration alone gives no permission: a model can
come from someone else, and a request tells the host that you opened it. The
flag works on every platform, alone or with `--screen-mock-dir`, and keeps the
same loopback address and token as folder reading.

A URL must use `https`, have no user name, password, port or fragment, and hold
no spaces or backslashes. Every address the host name resolves to must be public
unicast, and the connection is made to the checked answers, so a second DNS
answer cannot replace them. The CLI refuses the addresses in the IANA
special-purpose registries (loopback, private, link-local and the like) and, for
IPv6, everything outside global unicast. It does not use a proxy from the
environment, send cookies or credentials, or follow redirects. The certificate
must verify.

Only status 200 without content encoding is accepted, up to 2 MiB per image,
within 10 seconds, with four downloads at a time. URL images count toward the
8 MiB total. A downloaded image is kept in memory until the server stops or the
model no longer names it; a failed download is tried again after 30 seconds.
Restart the server to fetch a changed image.

The viewer checks the downloaded bytes with the rules for imported folders
before showing or saving them, naming the format from the content rather than
from the URL or the response headers. PNG and JPEG are decoded by the browser,
so no extra tool is needed. The URL itself, which may carry a signed query, is
left out of the served model, the Agent's view, comparisons and saved HTML.
Session, Turn and Git-ref Diff download nothing.

These checks limit where the CLI connects from this computer. A public host can
still learn your address and when you opened the model, and a network that
gives an internal service a public address is not protected.

## Folders imported in the browser

**Import folder** shows Screen Mocks without the CLI flag. The person's folder
selection is the permission, and the viewer reads only the listed files at
`paths.event_model_dir/mocks/<declared path>` inside the chosen folder.

A file list does not prove where a file is stored. The viewer accepts it only
from Chromium 108 and later, such as Chrome and Edge, which
[leave symbolic links out of a folder selection](https://chromium.googlesource.com/chromium/src/+/refs/tags/149.0.7827.55/content/browser/web_contents/file_chooser_impl.cc).
This is browser behavior, not a web standard. Other browsers read no image and
show the reason. The check uses the user agent string.

This guarantee is weaker than the CLI's. On Linux, Chromium 149's native folder
dialog passed a hard link to a file outside the folder. A file replaced by a
link after the selection was refused when its modification time differed, and
read from outside when it matched. The viewer reads images as soon as the folder
is chosen. Git cannot store hard links. Mac, Windows and Android dialogs have
not been measured.

Types, the static SVG subset and the size limits match the CLI's. PNG and JPEG
are decoded by the browser, which accepts some damaged files that ffmpeg
refuses. Absolute mock paths are never read, and URLs are never downloaded;
Details names the CLI flag instead.

**Import files** reads no image, because chosen files carry no folder path.
Details shows the reason.

See the [Screen Mock verification journey](../.agents/skills/verify-emviz/features/screen-mock.md)
for the checks and their limits.
