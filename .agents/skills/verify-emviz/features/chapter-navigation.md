# Navigate Stories and Event producers

## Sub-features

CLI Current shows a Stories menu. The overview collapses the current scope;
selecting a Story opens its slices without closing other open stories. All stories
has no declared order. Timeline `after` constraints describe layout, not domain
edges. Event Details offers each explicit producer. Opening one selects the Event
in All stories; Back and Forward restore the prior place. A destination hidden by
an Actor filter is not opened until the user clears that filter.

## How to get to it (user POV)

Build with `pnpm build`. Open a disposable copy of the repository Event Model
using the CLI and verify its identity with the parent skill's doctor. For the
branch journey use a separate disposable copy and follow the fixture setup in
[feature timelines](feature-timelines.md). Do not edit the source model.

## Driving it with Chromium

1. At 1440px and 390px open **Stories**, check **No order specified**, choose
   **Story overview**, then open **Subscription Checkout**. Confirm its slices
   are readable without the Details panel covering the Canvas.
2. Search for `CustomerAccountForSubscriptionCheckout`, open its
   `CustomerRegistered` connection, and choose **Open producer** for
   `RegisterCustomer`. Confirm the selected node is `CustomerRegistered`.
   Use **Back** and check the previous selection, collapsed stories, and viewport.
3. In the separate branch fixture, select **Onboarding overview**, search for
   `CustomerHomeForCustomer`, open `PaymentCollected`, and open its
   `CollectPayment` producer. Confirm All stories is selected. Use Back and
   Forward to check both Timeline scopes.
4. Filter to `Customer`. Open `CustomerRegistered` from the checkout Query and
   attempt to open its producer. Confirm the message explains the hidden
   destination and that the filter, selection, and camera remain unchanged.
5. Switch compact and expanded lanes. Confirm selection and camera stay fixed.
   Inspect no-producer, multiple-producer, missing-source, and restored-selection
   cases when model data for those paths is available.

The fixture-driven regression is:

```sh
cd packages/app
node --test tests/chapter-navigation.browser.mjs
```

## Gotchas

The fixture-driven suite supplies real repository data through an intercepted API;
it does not replace the real CLI journey. Browser screenshots and results must
be recorded outside the checkout. Agent eval cases describe expected behavior;
they are not evaluation runs. The real CLI pass for this change used the two
repository stories and existing branch fixture at 1440px and 390px. It did not
exercise multiple or absent producers, removed targets, real devices, Safari,
or every lane and filter combination.
