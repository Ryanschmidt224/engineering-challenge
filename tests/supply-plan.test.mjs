import { test } from "node:test";
import assert from "node:assert/strict";
import { supplyPlan } from "../functions/api/supply-plan.js";
import { inventoryPosition } from "../assets/work-order-stock.js";
import { stockForDisplay } from "../assets/inventory-client.js";

const source = {
  projectId: "a",
  itemId: "part",
  unit: "pcs",
  sku: "NR121",
  name: "Holder",
  made: true,
};
const item = { ...source, id: "stock", onHand: 10 };
const pin = { ...source, projectId: "b", itemId: "pin" };
const aliases = { "a/part": "common", "b/pin": "common" };

test("two projects needing ten each cannot both count the same ten pieces, even without a stock record", () => {
  const demand = [
    { ...source, quantity: 10 },
    { ...pin, quantity: 10 },
  ];
  const state = { items: [item], partAliases: aliases };
  const before = structuredClone(state);
  const plan = supplyPlan(state, demand);
  assert.equal(plan.length, 1);
  const [row] = plan;
  assert.equal(row.projectDemand, 20);
  assert.equal(row.available, 10);
  assert.equal(row.shortage, 10);
  assert.deepEqual(state, before);
  const [empty] = supplyPlan({ ...state, items: [] }, demand);
  assert.equal(empty.stockId, "");
  assert.equal(empty.shortage, 20);
});

test("purchase receipts, reservations, consumption and completed runs count once across the plan", () => {
  const raw = { ...item, committed: 2 };
  const line = { stockId: "stock", required: 7, consumed: 1, reserved: 4 };
  const job = { id: "job", number: "WO-1001", materials: [line] };
  const po = { stockId: "stock", quantity: 6, received: 3 };
  const state = {
    items: [raw],
    partAliases: aliases,
    workOrders: [
      job,
      { stockId: "stock", quantity: 2 },
      {
        stockId: "stock",
        quantity: 500,
        cancelledAt: "yesterday",
        materials: [line],
      },
      {
        stockId: "stock",
        quantity: 500,
        completedAt: "yesterday",
        materials: [line],
      },
    ],
    orders: [
      {
        status: "partial",
        lines: [po, { ...po, service: true }, { ...po, workOrderId: "job" }],
      },
      { status: "cancelled", lines: [po] },
      { status: "draft", lines: [{ ...po, received: 0 }] },
    ],
  };
  const read = () => supplyPlan(state, [{ ...pin, quantity: 12 }])[0];
  const row = read();
  assert.deepEqual(
    [
      row.required,
      row.reserved,
      row.available,
      row.onOrder,
      row.inProduction,
      row.draftQty,
      row.shortage,
      row.shortageNoPurchasing,
    ],
    [6, 4, 6, 3, 2, 6, 5, 8],
  );
  assert.equal(row.jobs.length, 1);
  assert.equal(inventoryPosition(state, raw).projected, 7);
  po.received += 2;
  raw.onHand += 2;
  assert.equal(read().shortage, 5);
  raw.onHand -= 4;
  line.reserved = 0;
  line.consumed += 4;
  assert.equal(read().shortage, 5);
  assert.equal(read().available, 8);
  job.completedAt = "now";
  assert.equal(read().shortage, 3);
});

test("units, Workshop selection changes and manual stock stay separate, legacy balances combine for display only", () => {
  const state = {
    items: [
      { ...item, onHand: 2 },
      { ...pin, id: "old", onHand: 3 },
      { id: "manual", unit: "pcs", sku: "NR121", onHand: 500 },
      { ...item, id: "retired", archived: true },
    ],
    stockAliases: { "a/part": "w", "b/pin": "w" },
    partAliases: aliases,
  };
  const plan = supplyPlan(state, [
    { ...source, quantity: 7 },
    { ...pin, unit: "PCS", quantity: 3 },
    { ...pin, productId: "other", quantity: 4 },
    { ...pin, unit: "m", quantity: 0.1 },
    { ...source, unit: "m", quantity: 0.2 },
    { ...source, unit: "kg", quantity: 0.00001 },
  ]);
  assert.equal(plan.length, 4);
  assert.equal(plan[0].multiple, true);
  assert.deepEqual(
    plan.map((r) => r.shortage),
    [5, 4, 0.3, 0.0001],
  );
  const display = stockForDisplay(
    {
      ...state,
      items: state.items.map((x, i) => ({
        ...x,
        reserved: 1,
        inProduction: i + 1,
      })),
    },
    pin,
  );
  assert.equal(display.available, 3);
  assert.equal(display.inProduction, 3);
});
