import test from "node:test";
import assert from "node:assert/strict";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import { recordIssue } from "../functions/api/assembly-trace.js";
import { buildStockTotals } from "../assets/work-order-stock.js";
import { shipmentChoices } from "../assets/shipment-trace.js";

const conflict = { status: 409 };
const stockId = "fixture";
const now = "2026-12-05T12:00:00Z";
const pick = (
  serials,
  sourceWorkOrderId = "job",
  quantity = serials.length,
) => ({
  stockId,
  sourceWorkOrderId,
  serials,
  quantity,
});
function fixture(onHand = 2) {
  const item = {
    id: stockId,
    sku: "ZX001",
    unit: "pcs",
    onHand,
    location: "Bin",
  };
  const job = {
    id: "job",
    number: "WO-1",
    stockId,
    completedAt: "2026-12-04T12:00:00Z",
    draftLevel: 1,
    good: 2,
    trace: { lot: "L1", serials: ["F1", "F2"] },
  };
  const order = {
    id: "sale",
    sequence: 2,
    source: "customer",
    reference: "B",
    stockId,
    unit: "pcs",
    quantity: 2,
    fulfilled: 0,
    cancelled: 0,
    history: [],
  };
  const state = {
    items: [item],
    orders: [],
    customerOrders: [order],
    workOrders: [job],
    movements: [],
  };
  const ship = (quantity, tracePicks, customerOrderId = order.id) =>
    changeCustomerOrder(
      state,
      { action: "fulfillCustomerOrder", customerOrderId, quantity, tracePicks },
      { actorName: "Taylor" },
      now,
    );
  const issue = (serial, quantity = 1) =>
    recordIssue(
      state,
      { assembly: { components: [{ stockId, level: 1 }] } },
      { stockId },
      { quantity, lot: "L1", serial },
    );
  const allocations = () => buildStockTotals(state).allocations;
  return { state, item, job, order, ship, issue, allocations };
}

test("a partial shipment requires exact available labels and spends them once across sales and assembly issues", () => {
  const { state, item, order, ship, issue } = fixture();
  for (const picks of [
    undefined,
    [],
    [pick(["X"])],
    [pick(["F1"], "wrong")],
    [pick(["F1", "F1"])],
    [pick(["F1"]), pick(["F1"])],
    [pick([], "", 1)],
  ])
    assert.throws(() => ship(1, picks), conflict);
  assert.equal(state.movements.length, 0);
  ship(1, [pick(["F2"])]);
  assert.equal(item.onHand, 1);
  assert.deepEqual(order.history[0].tracePicks, [
    { ...pick(["F2"]), lot: "L1", number: "WO-1" },
  ]);
  assert.throws(() => issue(" f２ "), conflict);
  assert.throws(() => ship(1, [pick(["F2"])]), conflict);
  assert.equal(issue("F1").sourceWorkOrderId, "job");
  ship(1);
  assert.deepEqual(order.history[1].tracePicks[0].serials, ["F1"]);
  assert.equal(item.onHand, 0);
});

test("component issues and shipments share a finite lot, including internal outbound orders", () => {
  const { state, order, job, ship, issue } = fixture(1);
  order.source = "internal";
  job.trace.serials = [];
  state.workOrders.push({
    materialHistory: [{ kind: "consume", ...pick([], "job", 1) }],
  });
  ship(1);
  assert.equal(order.history[0].kind, "issue");
  assert.equal(order.history[0].tracePicks[0].lot, "L1");
  assert.throws(() => issue(""), conflict);
});

test("configured shipments trace the quantities of each component across bins and preserve external stock", () => {
  const { state, item, order, ship } = fixture(3);
  item.locations = [{ location: "Overflow", quantity: 2 }];
  order.configuration = {
    kind: "Collection",
    parts: [{ stockId, quantity: 2, unit: "pcs" }],
  };
  order.stockId = "";
  const choices = shipmentChoices(state, order, 1);
  assert.equal(choices[0].required, 2);
  assert.throws(() => ship(1, [pick([], "", 2)]), conflict);
  ship(1, [pick(["F1"]), pick([], "", 1)]);
  assert.equal(item.onHand, 1);
  assert.equal(state.movements.length, 2);
  assert.equal(order.history[0].tracePicks.length, 2);
});

test("dedicated good output precedes older general demand, then releases on shipment or cancellation", () => {
  const { state, job, order, ship, allocations } = fixture(3);
  const first = { ...order, id: "first", sequence: 1, history: [] };
  state.customerOrders.push(first);
  job.customerOrderId = order.id;
  assert.equal(allocations().get("first"), 1);
  assert.equal(allocations().get("sale"), 2);
  assert.throws(() => ship(1, [pick(["F1"])], "first"), conflict);
  ship(1, [pick(["F1"])]);
  assert.equal(allocations().get("first"), 1);
  assert.equal(allocations().get("sale"), 1);
  changeCustomerOrder(
    state,
    { action: "cancelCustomerOrder", customerOrderId: "sale" },
    { actorName: "Taylor" },
    now,
  );
  assert.equal(allocations().get("first"), 2);
  ship(2, undefined, "first");
  assert.equal(state.items[0].onHand, 0);
});

test("a prior stock shipment does not consume a later receipt for a configured order", () => {
  const { state, job, order, allocations } = fixture();
  state.customerOrders.push({
    ...order,
    id: "first",
    sequence: 1,
    history: [],
  });
  job.customerOrderId = order.id;
  order.configuration = {
    kind: "Collection",
    parts: [{ stockId, quantity: 2, unit: "pcs" }],
  };
  order.stockId = "";
  order.fulfilled = 1;
  order.history.push({ kind: "ship", quantity: 1, at: "2026-12-01T12:00:00Z" });
  assert.equal(allocations().get("sale"), 1);
  assert.equal(allocations().get("sale/fixture"), 2);
  assert.equal(allocations().get("first"), 0);
});
