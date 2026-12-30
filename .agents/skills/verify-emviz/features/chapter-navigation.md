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
   are readable without the Details panel covering the Canvas. In Expanded lanes the
   overview shows chips; see [actor and domain lanes](actor-domain-lanes.md).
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
6. At 390, 768, and 1024px open **Stories** and check that every edge of the list
   is inside the window. Click the middle of each row with `page.mouse.click`. The
   toolbar wraps the button to another place at each width, and a **Timeline**
   control moves it again, so repeat the step at 680 and 1440px in the branch
   fixture.

The fixture-driven regression is:

```sh
cd packages/app
node --test tests/chapter-navigation.browser.mjs
```

## Long names in the Stories menu

Open **Stories** in a model with a long Story name without spaces. Read the
full name and slice count without scrolling sideways, then click the row to
open its slice. The same fixture exercises long names in **Validation**.

```sh
pnpm build
node --test packages/app/tests/long-panel-names.browser.mjs
```

Set `EMVIZ_EVIDENCE_DIR` to an empty directory outside the checkout to save
both open panels at every tested width. In Chromium on Linux, the check
failed for both panels on emviz 0.27.0 and passed on 0.27.1 at 320, 390, 1280,
and 1440 pixels. The check uses the built CLI in **Current**.

## Gotchas

The fixture-driven suite supplies real repository data through an intercepted API;
it does not replace the real CLI journey. Browser screenshots and results must
be recorded outside the checkout. Agent eval cases describe expected behavior;
they are not evaluation runs. The real CLI pass for this change used the two
repository stories and existing branch fixture at 1440px and 390px. It did not
exercise multiple or absent producers, removed targets, real devices, Safari,
or every lane and filter combination.

On 2026-12-25 step 6 passed for emviz 0.20.5 with the built CLI and Chromium on
Linux, on disposable copies of the repository model and the branch fixture. The
whole list was inside the window at 115 widths from 320 to 1440px in both, and a
mouse click opened every row at 320, 390, 680, 768, 1024, and 1440px. The other
steps were not rerun with the CLI.
