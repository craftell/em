# Scenario consultation

## Sub-features

- Pin a named scenario to its source and, when selected, its scene.
- Show a clarification or field-level before/after proposal without editing YAML.
- Save, restore and discard a draft separately from subscription consultation.
- Distinguish changes elsewhere from changes to, or loss of, the target.

## How to get to it (user POV)

In CLI Current, select a named GWT scenario and open **Agent**. Choose **Start
scenario consultation**. Choose another scenario and use **Return to scenario**
to recover the original selection. Ask a question and save a proposed draft.
The panel says which information goes to the isolated Agent. Scenario drafts
have no Apply to YAML action.

## Driving it with Chromium

From the repository root, with Node, pnpm and Playwright Chromium available:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR="$EVIDENCE_DIR" node --test packages/app/tests/example-consultation.browser.mjs
```

The test starts the built CLI with a disposable cart model and uses Chromium to
select the second scenario in the second of two scenes. A deterministic client
answers through the consultation Agent protocol; it is not the isolated Agent
runner or a real model service. The test changes the selection, returns to the
original scene and scenario, asks for a change, answers the clarification with
`L2`, and checks that the next Agent request includes the preceding user message
and question. A message sent before a newly arrived clarification is displayed is
rejected, then succeeds after the user reviews the refreshed result. It also checks
return from a Timeline to an All stories consultation, and reports when an Actor
filter hides the pinned slice. It returns after the filter is cleared and checks
that the warning disappears. It displays the proposal,
saves a draft, and checks that the saved comparison remains visible during a later
question and its non-proposal answer. It verifies that a newer unsaved proposal
is not labeled saved. It holds one poll response from before the clarification,
delivers it after the page displays the clarification, and checks for one second
that the old waiting message does not return. The page clock is stopped during
that check so that a later poll cannot hide the old message. It
restarts the CLI, restores the saved proposal, edits another scenario and then
the selected scenario, checks both warnings, discards, and checks YAML bytes.
It repeats the journey at 1440px and 390px, checking that the narrow panel has
room for its contents and that the comparison and warning can be scrolled into
view. The same journey uses a disposable stand-in Codex with the isolated Agent
to check that an oversized re-encoded invalid reply is rejected and a following
consultation succeeds. The narrow consultation panel uses more height, leaving less Canvas space.
Screenshots and accessibility snapshots are retained in `EMVIZ_EVIDENCE_DIR`;
the test stops its CLI and removes its disposable project.

On 2026-12-28 the late-response check passed with the current build and failed
with a copy whose guards against old responses were removed, on Linux with
Chromium at both widths.

A pre-review run passed with Linux and Chromium. It does not establish an
independent review, a real model-service response, another browser or OS,
physical-device behavior, concurrent saves, or power-loss recovery. The Skill
eval cases are authored examples, not agent evaluations that ran.

## Gotchas

Use a new project and state directory for each run. Do not attach to an existing
user session or send a real model request without its required permission. An
older Agent does not receive scenario jobs; start the current CLI's Agent. The
scenario's source path is not sent in the Agent request. If the selected example
changed, was removed, or cannot be read, do not treat its saved comparison as
current or silently replace the target.
