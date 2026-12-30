# Screen Mock retrieval

`emviz serve . --screen-mock-dir event-model/mocks` opens a regular emviz
viewer. In this mode, the command prints a local viewer URL with a session token.
Use the complete URL and keep it private. The command accepts a project root
and one operator-selected folder. A declaration alone gives no file permission.

The server listens on `127.0.0.1` unless `--host <IP>` names another address of
this computer. See [Remote access](#remote-access).

A user screen can declare one `mock` path. Relative names resolve from
`paths.event_model_dir/mocks/`; absolute Linux and macOS paths are supported only
in this explicit CLI mode, and a Windows drive path is not a declaration. Both must resolve inside the approved folder. Use a grant folder without `..`
components; the CLI refuses those before selecting a directory. The CLI reads
PNG, JPEG and static SVG from regular files, up to 2 MiB per image and 8 MiB of
unique encoded bytes. Duplicate references to one approved name share a copy.
An omitted declaration needs no frame. An invalid declaration reports L12.
A valid declaration that cannot supply a safe image shows a reason in Details.

## Runtime and packages

The npm package keeps one `emviz` entry point on all platforms and Node 20.19.0
or later. Images are read on Linux x64, macOS and Windows. Other platforms,
including Linux on ARM64, open the model and give the reason.

| Platform | Reader | Image check | Extra tools |
| --- | --- | --- | --- |
| Linux x64 | Two packaged static helpers using `openat2` | In the CLI | `/usr/bin/prlimit`, `/usr/bin/ffmpeg` (PNG, JPEG), `/usr/bin/python3` (SVG) |
| macOS, Windows | Node file functions | In the browser that shows the image | None |

The Linux x64 package build compiles the helpers, one for directory selection
and one for file reads. The helpers and SVG policy ship outside `dist/app`.
Nothing compiles or downloads on npm install. The publisher should assemble the
package with `npm pack` on Linux x64; builds on other platforms omit these files.
The [release workflow](releasing.md) checks both helper file modes.

On Linux x64 the flag leaves the model usable when a reader or validator is
missing and does not fall back to another reader. The regular viewer and
unflagged CLI do not require these components.

Many images, or a slow computer, make the check take longer. The model does not
wait for it, and no limit applies to the whole set: the images appear once all of
them are checked. On Linux x64 the CLI remembers the images it accepted until the
server stops, and checks one again only when its bytes change. There, the check of
one image stops after two seconds. That image shows `File could not be read`, and
the next request checks it again. In emviz 0.30.0 and earlier, a set that took
more than three seconds showed no image at all.

## macOS and Windows

The CLI reads only a regular file of at most 2 MiB inside the chosen folder,
reached by its exact name through real folders. It refuses a symbolic link or
Windows junction at any step, a name that differs from the file on disk only in
letter case, and a file on another device. A file or folder name in another
Unicode normalization form is accepted where the file system finds the same entry
by it, as most macOS volumes do. The chosen folder's own path must hold no link
either; on macOS, `/tmp` and `/var` are links, so give the `/private/...` path.
Network share (UNC) folders are not supported.

After it opens a file, the CLI compares the device and inode numbers with the
ones it checked, then checks the path again. This is **weaker than the Linux
x64 reader**. `openat2` resolves a name and refuses links in one kernel step.
These checks are separate steps, so a program that replaces files or folders
while they run can get a file outside the folder read. Hard links are not
detected, as on Linux. Keep the approved folder under your control.

The CLI checks only the type signature of a PNG or JPEG and sends SVG bytes as
read. The viewer then applies the check it uses for imported folders: it decodes
PNG and JPEG, and applies the static SVG rules of the Linux policy. It shows and
exports only accepted images. The token-authorized local response can therefore
hold bytes that the viewer refuses, and they count toward the 8 MiB limit. The
browser accepts some damaged JPEG files that ffmpeg refuses.

The viewer decodes one image at a time and releases its pixels before the next
one, because a set within the size limits can decode to gigabytes. In emviz
0.30.1 and earlier it decoded all of them at once. Chrome and Edge 149 and
earlier then refused valid images after about 256 MB of pixels, which is 65
images of 1280 by 800 pixels or 12 of 2880 by 1800. Those Screens said
`Invalid image`, and the viewer did not check them again.

An image the browser has not checked within two seconds is neither shown nor
saved until its check ends. Details says the check did not finish in time, the
model stays usable, and the viewer goes on to the next image. The check
continues, and the image appears once it ends.

## Authorization and visibility

On Linux x64 the launcher opens the chosen folder independently of YAML and
passes its open descriptor. The reader resolves names beneath it without symlinks or mount
crossings. It checks the inode is a regular file before reading through procfs.
The model root does not prove that a file is in an approved folder. Keep the
approved directory under an operator's control. This policy
checks lookup and file type, not where a hard link's inode originated.

On Linux x64 the CLI validates image contents through bounded pipes. The SVG policy allows a
static self-contained subset and rejects external loads, embedded content, XML
document types, and processing instructions. The viewer only renders accepted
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
token; the Viewer still sends it from the startup URL. Detached `open`
is not part of this read mode. Existing unflagged startup
keeps its behavior.

## Remote access

With emviz 0.30.0 or later, `--host <IP>` works with `--screen-mock-dir` and
`--screen-mock-https`:

```sh
emviz serve . --host "$TAILSCALE_IP" --screen-mock-dir event-model/mocks
```

Earlier versions refuse this combination. Images then leave this computer, so
the session token is required for every API request on every listening address,
including `127.0.0.1`. The server accepts only the configured address and port
in the `Host` header. Which files and URLs it reads does not change with the
address. Anyone with the complete viewer URL can see the images and use the
feedback session. The server uses plain HTTP, so use an encrypted private
network such as Tailscale, and keep the URL private. The
[host rules](../packages/cli/README.md#host-and-security) apply.

On macOS and Windows, local files are read by the weaker reader described above, and with `--host`
what it reads reaches remote viewers. Use `--host` there only with a folder that nobody else can
change while the server runs.

The viewer polls the model without the images and downloads them apart, only when they change. On a
slow link, or while the server is still preparing images, the diagram and its reloads still arrive. When the viewer opens or
the model changes, Screens show no images until those of that model have arrived, the toolbar says
**Loading images**, and an HTML export made then has no images. When only an image file changes,
the previous image stays, and is exported, until its replacement has arrived.

## Public HTTPS images

`emviz serve . --screen-mock-https` lets the CLI download the `https://` URLs
that user screens declare. A declaration alone gives no permission: a model can
come from someone else, and a request tells the host that you opened it. The
flag works on every platform, alone or with `--screen-mock-dir`, and uses the
same listening address and token rules as folder reading.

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

In a comparison, another text can repeat the URL or a protected locator, such as
an Event description or the name in `graph.json`. After emviz 0.31.0, every
comparison shows `<hidden>` there, for the values of all versions it compares.
Only an exact repeat is replaced: a node ID built from a name that holds the
value still has its letters and digits.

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
are decoded by the browser, one at a time. It accepts some damaged JPEG files
that ffmpeg refuses. In emviz 0.30.1 and earlier, Chrome and Edge 149 and earlier
could refuse some valid images of about 4096 by 4096 pixels, here and from URLs.
Absolute mock paths are never read, and URLs are never downloaded; Details names
the CLI flag instead.

The model opens before its images are checked. Until they are, the toolbar says
**Loading images** and an HTML export has none. In emviz 0.30.0 and earlier the
model waited up to three seconds, and a folder whose images took longer showed
none.

**Import files** reads no image, because chosen files carry no folder path.
Details shows the reason.

HTML saved from a model opened with **Import folder** or **Import files** leaves
out a URL or an absolute path in `screen.mock`, as HTML saved from `serve` does.
Its Source shows `mock: <hidden>`. A comment in the same Slice file that holds a
URL or an absolute path also becomes `<hidden>`. The person who imported the
model still sees the authored YAML. If another field repeats the value, the
saved HTML keeps it in that field. Source then shows the file without its
comments for a URL, and only `<hidden>` for an absolute path. HTML saved with
emviz 0.31.0 or earlier holds the value until you save it again. To share the
image of a URL, save from `serve --screen-mock-https`, which embeds the image and
leaves out the URL.

See the [Screen Mock verification journey](../.agents/skills/verify-emviz/features/screen-mock.md)
for the checks and their limits.
