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
- into a story and into a business and back, by the button and by **Back**;
- saved HTML reopened from disk with no HTTP request;
- `emviz diff` shows the notice and lists the changed condition;
- a circle is reported by name and the map is not offered.

Not covered: narrow windows, touch, **Draft diff** Apply of a map edit, imported
folders or files, and a map larger than the example.
