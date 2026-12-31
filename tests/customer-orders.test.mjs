import { test } from "node:test";
import assert from "node:assert/strict";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { changeMaterials } from "../functions/api/work-materials.js";
import { reconcileLocations } from "../functions/api/stock-locations.js";
import { supplyPlan } from "../functions/api/supply-plan.js";
import {
  inventoryPosition,
  buildStockTotals,
  replenishmentQuantity,
} from "../assets/work-order-stock.js";
import { stockLocations } from "../assets/stock-locations.js";

const team = { actorName: "Owner" };
const now = "2026-12-20T10:00:00.000Z";
const conflict = { status: 409 };
const invalid = { status: 400 };
function fixture(overrides = {}) {
  const item = {
    id: "stock",
    sku: "BR-100",
    name: "Bearing holder",
    itemId: "part",
    projectId: "assembly",
    onHand: 10,
    location: "Bin A",
    minStock: 6,
    reorderQty: 4,
    made: true,
    unit: "pcs",
    ...overrides,
  };
  const state = {
    items: [item],
    workOrders: [],
    customerOrders: [],
    movements: [],
    orders: [],
  };
  const call = (command) => {
    const snapshot = new Map([
      ["items" + item.id, JSON.stringify(item)],
      ...state.movements.map((m) => ["movements" + m.id, JSON.stringify(m)]),
    ]);
    const receipt = changeCustomerOrder(state, command, team, now);
    reconcileLocations(state, command, team, now, snapshot);
    return receipt;
  };
  const record = (quantity, reference = "PO-1", extra = {}) =>
    call({
      action: "recordCustomerOrder",
      source: "customer",
      stockId: item.id,
      name: "Widget Co",
      reference,
      quantity,
      ...extra,
    }).customerOrderId;
  const fulfill = (customerOrderId, quantity, location) =>
    call({
      action: "fulfillCustomerOrder",
      customerOrderId,
      quantity,
      location,
    });
  const cancel = (customerOrderId) =>
    call({ action: "cancelCustomerOrder", customerOrderId });
  const position = () => inventoryPosition(state, item);
  const allocations = () => buildStockTotals(state).allocations;
  return { item, state, record, fulfill, cancel, position, allocations };
}

test("replenishment counts whole batches at the threshold and across backorders", () => {
  const part = { minStock: 6, reorderQty: 4 };
  assert.equal(replenishmentQuantity(part, 7), 0);
  assert.equal(replenishmentQuantity(part, 6), 4);
  assert.equal(replenishmentQuantity(part, 2), 8);
  assert.equal(replenishmentQuantity(part, -3), 12);
  assert.equal(replenishmentQuantity({ minStock: 6 }, 1), 0);
  assert.equal(
    replenishmentQuantity({ minStock: 0.3, reorderQty: 0.1 }, 0.1),
    0.3,
  );
});

test("an order reduces available and projected stock once, with on-hand changing only on shipment", () => {
  const { item, state, record, fulfill, cancel, position } = fixture();
  state.workOrders.push({ stockId: item.id, quantity: 2 });
  const id = record(6);
  assert.equal(item.onHand, 10);
  assert.deepEqual(
    [
      position().reserved,
      position().available,
      position().customerDemand,
      position().projected,
      position().needsReorder,
    ],
    [6, 4, 6, 6, true],
  );
  assert.equal(state.movements.length, 0);
  fulfill(id, 4);
  assert.equal(item.onHand, 6);
  assert.deepEqual(
    [position().customerReserved, position().available, position().projected],
    [2, 4, 6],
  );
  assert.equal(state.movements[0].customerOrderId, id);
  assert.equal(state.movements[0].delta, -4);
  assert.equal(state.movements[0].locationBalance, 6);
  assert.equal(
    state.customerOrders[0].history[0].movementId,
    state.movements[0].id,
  );
  cancel(id);
  assert.deepEqual(
    [
      position().customerDemand,
      position().available,
      position().projected,
      position().needsReorder,
    ],
    [0, 6, 8, false],
  );
  assert.equal(state.customerOrders[0].cancelled, 2);
  assert.equal(state.customerOrders[0].cancelledAt, now);
  assert.equal(state.movements.length, 1);
  assert.throws(() => cancel(id), conflict);
  assert.throws(() => fulfill(id, 1), conflict);
});

test("older commitments take new stock first even when records are restored in a different order", () => {
  const { item, state, record, fulfill, position, allocations } = fixture();
  const first = record(8),
    second = record(6, "REQ-1", { source: "internal" });
  state.customerOrders.reverse();
  assert.equal(allocations().get(first), 8);
  assert.equal(allocations().get(second), 2);
  assert.throws(() => fulfill(second, 3), conflict);
  assert.equal(position().shortage, 4);
  fulfill(second, 2);
  assert.equal(item.onHand, 8);
  assert.equal(state.customerOrders[0].history[0].kind, "issue");
  assert.equal(allocations().get(second), 0);
  applyInventory(
    state,
    { action: "adjust", itemId: item.id, delta: 4, reason: "Receipt" },
    team,
    now,
  );
  assert.equal(allocations().get(second), 4);
  assert.equal(position().available, 0);
  fulfill(first, 8);
  fulfill(second, 4);
  assert.equal(position().projected, 0);
  assert.equal(item.onHand, 0);
  assert.throws(() => fulfill(first, 1), conflict);
});

test("material issues, manual adjustments and customer shipments cannot take each other's allocations", () => {
  const { item, state, record, fulfill, position } = fixture({ committed: 3 });
  const job = { id: "WO-A", stockId: "other", number: "WO-1" };
  state.workOrders.push(job);
  const change = (kind, quantity) =>
    changeMaterials(
      state,
      { workOrderId: job.id, stockId: item.id, kind, quantity },
      team,
      now,
    );
  change("require", 6);
  change("reserve", 3);
  const id = record(9);
  assert.equal(position().customerReserved, 7);
  assert.equal(position().reserved, 10);
  assert.equal(position().projected, -8);
  const [planned] = supplyPlan(state, []);
  assert.equal(planned.committed, 12);
  assert.equal(planned.reserved, 10);
  assert.equal(planned.shortage, 8);
  assert.equal(planned.available, 0);
  assert.throws(() => change("reserve", 1), conflict);
  assert.throws(() => fulfill(id, 8), conflict);
  assert.throws(
    () =>
      applyInventory(
        state,
        {
          action: "adjust",
          itemId: item.id,
          delta: -1,
          reason: "Manual",
          reservedIssue: true,
        },
        team,
        now,
      ),
    conflict,
  );
  change("consume", 2);
  assert.equal(position().customerReserved, 7);
  assert.equal(position().projected, -8);
  fulfill(id, 7);
  assert.equal(item.onHand, 1);
  assert.equal(position().reserved, 1);
  assert.equal(position().projected, -8);
  change("release", 1);
  assert.equal(position().customerReserved, 1);
});

test("reference normalization, stock identity, input and quantity checks prevent duplicate or malformed orders", () => {
  const { state, record, fulfill, item } = fixture();
  for (const n of [-1, 0, 1.25, "1", Infinity, NaN, 1e9 + 1])
    assert.throws(() => record(n), invalid);
  for (const options of [
    { name: " " },
    { reference: "\n" },
    { source: "buyer" },
    { reference: "a".repeat(81) },
  ])
    assert.throws(() => record(1, "A", options), invalid);
  assert.throws(() => record(1, "A", { stockId: "foreign" }), conflict);
  const id = record(2);
  assert.throws(() => record(2, " po-1 ", { name: "widget CO " }), conflict);
  assert.throws(() => fulfill(id, 0.5), invalid);
  assert.throws(() => fulfill(id, 2, "missing"), conflict);
  assert.throws(() => fulfill("foreign", 1), conflict);
  assert.equal(state.movements.length, 0);
  assert.equal(state.customerOrders.length, 1);
  item.onHand = 0;
  assert.throws(
    () =>
      applyInventory(
        state,
        { action: "archiveItem", itemId: item.id },
        team,
        now,
      ),
    conflict,
  );
});

test("fractional stock issues use the selected bin and four-place accounting", () => {
  const { item, state, record, fulfill, position } = fixture({
    unit: "m",
    onHand: 0.3,
    locations: [{ location: "Bin B", quantity: 0.1 }],
  });
  const id = record(0.3);
  assert.throws(() => fulfill(id, 0.10001), invalid);
  assert.throws(() => fulfill(id, 0.2, "Bin B"), conflict);
  fulfill(id, 0.1, "Bin B");
  assert.equal(item.onHand, 0.2);
  assert.equal(position().available, 0);
  assert.equal(state.movements[0].locationBalance, 0);
  assert.deepEqual(stockLocations(item), [
    { location: "Bin A", quantity: 0.2 },
  ]);
  fulfill(id, 0.2);
  assert.equal(item.onHand, 0);
  assert.equal(state.customerOrders[0].fulfilled, 0.3);
  assert.equal(state.customerOrders[0].completedAt, now);
});

test("manual lines share one reference, reserve each item and reject a repeated submission", () => {
  for (const source of ["customer", "internal"]) {
    const { state, item, record, position } = fixture();
    const second = { ...item, id: "second", name: "Pin", sku: "BR-101" };
    state.items.push(second);
    const extraLines = [{ stockId: second.id, quantity: 3 }];
    record(2, "ORDER-1", { source, extraLines });
    assert.equal(state.customerOrders.length, 2);
    assert.equal(
      state.customerOrders[0].salesNumber,
      state.customerOrders[1].salesNumber,
    );
    assert.equal(position().available, 8);
    assert.equal(inventoryPosition(state, second).available, 7);
    assert.throws(() => record(2, "ORDER-1", { source, extraLines }), conflict);
  }
});
