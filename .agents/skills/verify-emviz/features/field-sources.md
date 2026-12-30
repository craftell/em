# Trace where each field comes from

Name each Query and Event field that has no source, and show the source of the
others. The rules are in the shared
[YAML format](../../../../skills/_shared-source/references/yaml-format.md#field-sources).

## Sharp edges

- Work on disposable copies of `.event-modeling` and `event-model`.
- `emviz diff` serves in the foreground and prints its address; `emviz open`
  returns JSON. Start a diff from the folder that holds both copies, so the
  picture shows their short names.

## Drive

1. Open the copy of the repository model. **Validation** has no P1, P2 or P3.
2. Add `currentPlanName: string` to `CustomerAccountForSubscriptionCheckout` and
   reload. **Validation** has one P1 that names the Query and the field. In
   **Details**, **Fields** marks it **No source** and the other fields show
   their Events.
3. Point one Event declaration at a field its Command lacks. The Event shows
   **Broken** with the reason, a P2 and a P3. **Fields** of a Command stays a row
   of names.
4. Change `activePlanId: [SubscriptionStarted]` to `.planId` between two copies
   and run `emviz diff --from before --to after`. **Changes** lists the old and
   new line under **Field sources**.
5. **Export** from the diff and open the file. Check the same Query. **Import
   folder** shows the same sources and finding.

## Run record

On 2026-12-30 steps 1 to 5 passed on Linux in Chromium with the built CLI at
1440 by 900 pixels. A copy of the model without `field_sources` had the same
nodes and edges in emviz 0.31.0 from npm and in this change. Narrow windows were
checked only by the existing browser suites, which do not read the source text.
