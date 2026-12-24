// Two order branches that depend on two stock counts, shared by the scene links test and the lane names journey.
const stock = "event-model/features/stock/count.slice.yaml";
const order = "event-model/features/order/order.slice.yaml";

export const orderingFiles = [
  { path: ".event-modeling/config.yaml", content: "paths:\n  features_dir: event-model/features\n" },
  { path: "event-model/events.yaml", content: "events:\n  StockCounted:\n    fields: 'available: number'\n" },
  { path: stock, content: "slice: Count stock\nscreen:\n  name: Stock\n  executes: [CountStock]\ncommands:\n  - name: CountStock\n    produces: [StockCounted]\n" },
  { path: order, content: "slice: Place order\nscreen:\n  name: Order\n  executes: [PlaceOrder]\ncommands:\n  - name: PlaceOrder\n    produces: []\n" },
  { path: "event-model/features/stock/stock.feature.yaml", content: `kind: feature
schema_version: 1
id: stock
name: Stock
stories:
  - id: count
    name: Count
    slices: [${stock}]
timelines:
  - id: counting
    name: Counting
    steps:
      - id: count-two
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 2 } }
      - id: count-zero
        story: count
        slice: ${stock}
        event_values: { StockCounted: { available: 0 } }
` },
  { path: "event-model/features/order/order.feature.yaml", content: `kind: feature
schema_version: 1
id: order
name: Order
stories:
  - id: order
    name: Order
    slices: [${order}]
timelines:
  - id: ordering
    name: Ordering
    steps:
      - id: check
        story: order
        slice: ${order}
        branches:
          - condition: Inspect counted stock
            to: { feature: stock, timeline: counting, step: count-two }
          - condition: Available stock is at least one
            to: { step: place }
            basis: [{ feature: stock, timeline: counting, step: count-two, event: StockCounted, field: available }]
          - condition: Available stock is zero
            to: { step: reject }
            basis: [{ feature: stock, timeline: counting, step: count-zero, event: StockCounted, field: available }]
      - id: place
        story: order
        slice: ${order}
      - id: reject
        story: order
        slice: ${order}
` }
];
