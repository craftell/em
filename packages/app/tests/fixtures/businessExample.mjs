// The public example split into four businesses, with a payment retry and a cancellation added.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const dir = "event-model/features";
const slice = (business, name) => `${dir}/${business}/${name}/${name}.slice.yaml`;

const businesses = [
  ["customer-onboarding", "Customer onboarding", [
    ["registration", "Register customer", slice("customer-onboarding", "register-customer")],
    ["welcome", "Send welcome email", slice("customer-onboarding", "send-welcome-email")],
    ["home", "View customer home", slice("customer-onboarding", "view-customer-home")]
  ]],
  ["subscription-checkout", "Subscription checkout", [
    ["start", "Start subscription", slice("subscription-checkout", "start-subscription")],
    ["collect", "Collect payment", slice("subscription-checkout", "collect-payment")],
    ["status", "View subscription status", slice("subscription-checkout", "view-subscription-status")]
  ]],
  ["payment-recovery", "Payment recovery", [["retry", "Retry failed payment", slice("payment-recovery", "retry-payment")]]],
  ["subscription-cancellation", "Subscription cancellation", [["cancel", "Cancel subscription", slice("subscription-cancellation", "cancel-subscription")]]]
];

export const BUSINESS_MAP = `kind: business-map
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
`;

const addedSlices = {
  [slice("payment-recovery", "retry-payment")]: `slice: Retry Payment
screen:
  type: user
  name: Payment Retry
  actors: [Customer]
  reads: [FailedPaymentForRetry]
  executes: [RetryPayment]
queries:
  - name: FailedPaymentForRetry
    fields: |
      subscriptionId: uuid
      amountCents: int
    from_events: [PaymentFailed]
commands:
  - name: RetryPayment
    fields: |
      subscriptionId: uuid
      paymentMethodId: string
    produces: [PaymentRetried]
`,
  [slice("subscription-cancellation", "cancel-subscription")]: `slice: Cancel Subscription
screen:
  type: user
  name: Cancel Plan
  actors: [Customer]
  reads: [ActiveSubscriptionForCancellation]
  executes: [CancelSubscription]
queries:
  - name: ActiveSubscriptionForCancellation
    fields: |
      subscriptionId: uuid
      planId: string
    from_events: [SubscriptionStarted]
commands:
  - name: CancelSubscription
    fields: |
      subscriptionId: uuid
    produces: [SubscriptionCanceled]
`
};

const addedEvents = `
  PaymentRetried:
    fields: |
      subscriptionId: uuid
      paymentMethodId: string

  SubscriptionCanceled:
    fields: |
      subscriptionId: uuid
`;

/** Writes the example into an empty folder. `map: null` writes a project without a business map file. */
export async function writeBusinessExample(root, { map = BUSINESS_MAP } = {}) {
  for (const folder of [".event-modeling", "event-model"]) await cp(join(repo, folder), join(root, folder), { recursive: true });
  await rm(join(root, ".event-modeling/graph.json"), { force: true });
  for (const name of ["customer-onboarding", "subscription-checkout"]) await rm(join(root, `event-model/stories/${name}.yaml`));
  for (const [path, content] of Object.entries(addedSlices)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  const events = join(root, "event-model/events.yaml");
  await writeFile(events, await readFile(events, "utf8") + addedEvents);
  for (const [id, name, stories] of businesses) {
    const listed = stories.map(([storyId, storyName, path]) => `  - id: ${storyId}\n    name: ${storyName}\n    slices:\n      - ${path}\n`).join("");
    await writeFile(join(root, dir, id, `${id}.feature.yaml`), `kind: feature\nschema_version: 1\nid: ${id}\nname: ${name}\nstories:\n${listed}timelines: []\n`);
  }
  if (map !== null) await writeFile(join(root, "event-model/business-map.yaml"), map);
}
