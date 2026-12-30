# Verify scene examples

Use a disposable Feature v1 model with the repository payment slice and the
`packages/cli/test-fixtures/subscription-status` slice. Repeat payment in decline and retry
scenes; assign `Card declined` only to decline. Assign the subscription
`Card declined` and `Later success` scenarios to separate scenes.

Open the model with the built CLI. Check the scene-specific cards, matching
Given/When/Then, Details allocation and the return action. Test omitted, empty,
unknown, ambiguous and malformed `examples`, and a slice without scenarios.
Remove the selected name in YAML and confirm its selection clears. Switch among
current, compact and expanded views and check identity, X, selection and camera.
Capture the actual CLI and browser output outside the checkout. Do not alter
the repository Event Model.

The fixture-driven `node --test packages/app/tests/scene-examples.browser.mjs`
checks the two existing slices and camera on an intercepted model response;
it is not a real-server check. Run it from `packages/app` with
`EMVIZ_EVIDENCE_DIR` pointing outside the checkout.

## Run record

The built CLI and a disposable model were exercised with Chromium. The live
journey checked scene-specific payment and subscription examples, the written
`pending` value, view changes, and clearing the selection after a YAML edit.
The fixture-driven browser journey additionally checked history and camera;
unit tests covered invalid and ambiguous names, omitted and empty lists, and
scenes without scenarios. These are not agent evaluations of the skills.
