# Business map

A business map is one optional file that puts features in the order the business
runs them, with branches. A feature is one business: the map points at feature
ids, and each card on the map holds that feature's stories.

## The file

Put it at `business-map.yaml` in `paths.event_model_dir`, which is
`event-model/business-map.yaml` by default. There is no configuration key for it.

```yaml
kind: business-map
schema_version: 1
features:
  - feature: customer-onboarding
  - feature: subscription-checkout
    after: [customer-onboarding]
  - feature: payment-recovery
    after:
      - feature: subscription-checkout
        condition: Payment fails
  - feature: subscription-cancellation
    after:
      - feature: subscription-checkout
        condition: The customer cancels
```

- `kind: business-map` and numeric `schema_version: 1` are both required.
- `features` is a nonempty list. Each entry names one `feature` by the `id` of
  its feature file, once.
- `after` lists the features this one follows, each of which the map also lists.
  An item is a feature id, or a mapping with `feature` and an optional
  `condition`. The condition is prose naming the branch; it is not evaluated.
- Two features that follow the same one are branches. One feature that follows
  two is a join, and each arrow into it can name its own condition.
- Like a Timeline's `after`, the order is for display. It adds no Event, Query or
  other connection to the model, and does not say that anything waits at run time.

## Checks

An unknown feature, a feature that follows one the map does not list, a feature
or predecessor written twice, an empty condition, a wrong `kind` or version, and
a circle of `after` links are F3 errors. The message names the features. A file
that is not readable YAML is also an F3 error, reported with its line and column.
A map with any F3 error is not drawn; the rest of the model opens as usual. In
Screen Mock mode, a map that cannot be published safely is left out with an F3
error that quotes nothing from it.

The file is only ever read as the business map, even when `paths.stories_dir` or
`paths.slice_extension` would otherwise match it.

A project without the file behaves as before and gets no new finding. A feature
the file does not list is not an error: the map shows it under **Not on the map**.
Stories kept outside feature files have no feature, so the map only counts them.

## In the viewer

Choose **Business map** in the **Timeline** selector. Features are drawn left to
right in the written order, with each condition above the feature it leads to.
When a condition or a name is too long for its card, **Full names** in the upper
left lists it in full. It opens by keyboard or touch.

- Press a feature's card to open its stories in **All stories**. Press a story on
  a card to open that story. From there, open a Slice as usual.
- Press **Business map** beside the selector, or **Back**, to return.

Saved HTML and imported folders or files have the same map. A diff (`emviz diff`,
**Draft diff**, **Turn diff**) does not draw it: the Diff panel says so and lists
the map's changes under **Business map changes**. A side whose file has errors is
shown there with those errors, apart from a side that has no file. Features that
share a name are told apart by their id.
