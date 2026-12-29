# Print usage and reject wrong names

`--help` prints usage. A name that is neither a command nor an existing path ends with an error. Neither starts a server or writes a file.

## Sub-features

- `arguments-help` prints the usage of one command.
- `arguments-unknown` rejects a mistyped command or option.
- `arguments-missing` rejects a folder that does not exist or has no model.

## How to get to it (user POV)

- Run `emviz <command> --help`, `emviz sreve`, or `emviz serve missing` in a project folder.

## Driving it with a terminal

Preconditions: a built CLI, and a disposable project that has `.event-modeling/config.yaml` and no `.event-modeling/graph.json`. Set `CLI` to the absolute path of `packages/cli/dist/index.js` and use the project as the current folder.

- **Help.** Run `node "$CLI" <command> --help` for `open`, `serve`, `sync`, `init`, `diff`, `consult-agent`, `poll`, `reply`, `stop`, and `close`. Each prints only its own usage and exits with 0.
- **Wrong names.** Run `node "$CLI" sreve`, `node "$CLI" serve missing`, `node "$CLI" open missing`, and `node "$CLI" sync missing`. Each names the wrong word on stderr, adds the usage, and exits with 1.
- **No model.** Run `node "$CLI" serve` in an empty folder outside any repository. The error names the missing `.event-modeling/config.yaml`.
- **No side effects.** After each command, `.event-modeling/graph.json` does not exist and no process of this run remains.
- **Valid names.** Run `node "$CLI" open event-model`. It opens the model of the parent folder. Close that server with its own `url` and token.

`packages/cli/src/lifecycle.test.ts` runs the first four checks on the built CLI.

## Gotchas

- Before 0.29.8, the wrong commands start a server. `open` leaves it running after the command ends. Use `timeout`, and stop only the PID that this run started.
- A path to an existing file is accepted. The CLI looks for the model from there.

On 2026-12-29, on Linux x64 with Node 24, every check passed on the emviz 0.29.8 build.
