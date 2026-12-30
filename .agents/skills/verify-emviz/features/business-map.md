# Read the business map

Status: the real-server journey passed on 2026-12-31.

## Run it

```sh
pnpm build
EMVIZ_EVIDENCE_DIR=/path/outside/the/checkout \
  pnpm --filter @emviz/app test:browser:business-map
```

It splits the public example into four features in a disposable folder
(`packages/app/tests/fixtures/businessExample.mjs`), then checks in Chromium:

- without the file: no selector, no button, and the baseline findings;
- with it: the same findings, the order and the two branches on the map, and the
  note about the story outside feature files;
- **Fit View** keeps every card in a 360 by 720 window;
- into a story and into a business (all its stories on screen), into a Slice, and
  back by the button and by **Back**;
- saved HTML reopened from disk with no HTTP request, down to a Slice and back to
  the map;
- `emviz diff` shows the notice and lists the changed condition;
- two conditions that join, one too long for its line, read in full from **Full
  names** by keyboard;
- a circle and unreadable YAML are reported and the map is not offered.

Not covered: touch, **Draft diff** Apply of a map edit, imported folders or files,
and a map larger than the example.
