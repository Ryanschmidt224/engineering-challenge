import { adjust } from "../functions/api/inventory-model.js";
import { recordAssemblyEvent } from "../functions/api/assembly-trace.js";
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

const operator = { actorName: "Jordan" };
function configured(f) {
  f.order.configuration = {
    kind: "Assembly",
    parts: [{ stockId, quantity: 1, unit: "pcs" }],
  };
  f.order.stockId = "";
  f.order.integration = { number: "INT-1", accepted: 0 };
  return (result, serial) =>
    changeCustomerOrder(
      f.state,
      {
        action: "recordIntegration",
        customerOrderId: f.order.id,
        quantity: 1,
        result,
        ...(serial && { tracePicks: [pick([serial])] }),
      },
      operator,
      now,
    );
}

test("a configured pass follows the exact serial and can only be spent once", () => {
  const f = fixture(),
    check = configured(f);
  assert.throws(() => check("pass"), conflict);
  check("fail", "F2");
  assert.throws(() => f.ship(1, [pick(["F2"])]), conflict);
  check("pass", "F1");
  assert.throws(() => check("pass", "F1"), conflict);
  assert.throws(() => f.issue("F1"), conflict);
  assert.throws(() => f.ship(1, [pick(["F2"])]), conflict);
  assert.equal(f.state.movements.length, 0);
  f.ship(1, [pick(["F1"])]);
  assert.deepEqual(f.order.history.at(-1).integrationIds, [
    f.order.history[1].testId,
  ]);
  assert.throws(() => f.ship(1, [pick(["F2"])]), conflict);
  check("pass", "F2");
  f.ship(1, [pick(["F2"])]);
  assert.equal(f.item.onHand, 0);
});

test("a traceable system requires a fresh test when the old record stored only a passed quantity", () => {
  const f = fixture(),
    check = configured(f);
  f.order.integration.accepted = 2;
  assert.throws(() => f.ship(2), conflict);
  check("pass", "F2");
  check("pass", "F1");
  const ids = f.order.history.map((e) => e.testId);
  const send = (integrationIds) =>
    changeCustomerOrder(
      f.state,
      {
        action: "fulfillCustomerOrder",
        customerOrderId: f.order.id,
        quantity: 2,
        integrationIds,
      },
      operator,
      now,
    );
  assert.throws(() => send([ids[0], ids[0]]), conflict);
  send(ids);
  assert.equal(f.order.fulfilled, 2);
  assert.deepEqual(f.order.history.at(-1).tracePicks[0].serials, ["F1", "F2"]);
});

test("shipping cannot swap serialized components between two individually tested sets", () => {
  const f = fixture();
  configured(f);
  const second = "control";
  f.state.items.push({ ...f.item, id: second, sku: "CTRL-2" });
  f.state.workOrders.push({
    ...f.job,
    stockId: second,
    id: "second",
    trace: { lot: "L2", serials: ["C1", "C2"] },
  });
  f.order.configuration.parts.push({
    stockId: second,
    quantity: 1,
    unit: "pcs",
  });
  const labels = (drive, control) => [
    pick([drive]),
    { ...pick([control], "second"), stockId: second },
  ];
  for (const i of [1, 2])
    changeCustomerOrder(
      f.state,
      {
        action: "recordIntegration",
        customerOrderId: f.order.id,
        quantity: 1,
        result: "pass",
        tracePicks: labels("F" + i, "C" + i),
      },
      operator,
      now,
    );
  assert.throws(() => f.ship(1, labels("F1", "C2")), conflict);
  assert.equal(f.state.movements.length, 0);
  f.ship(1, labels("F2", "C2"));
  f.ship(1, labels("F1", "C1"));
  assert.equal(f.state.movements.length, 4);
});

test("a post-acceptance failure blocks both component issue and shipment until a matching retest", () => {
  const f = fixture();
  f.job.assembly = { components: [] };
  const event = (kind, result, serial = "F2") =>
    recordAssemblyEvent(
      f.state,
      { kind, result, serial, note: "Pack-out", workOrderId: f.job.id },
      operator,
      now,
    );
  event("test", "Fail");
  event("repair", "Pass");
  event("inspection", "Pass");
  assert.equal(f.allocations().get("sale"), 1);
  assert.throws(() => f.issue("f２"), conflict);
  assert.throws(() => f.ship(1, [pick(["F2"])]), conflict);
  f.ship(1, [pick(["F1"])]);
  assert.throws(() => f.ship(1), conflict);
  event("test", "Pass");
  f.ship(1);
  assert.equal(f.order.history.at(-1).tracePicks[0].serials[0], "F2");
});

test("a whole-lot quality hold cannot be selected as outside stock", () => {
  const f = fixture();
  f.job.assembly = { components: [] };
  f.job.trace.serials = [];
  const check = (result) =>
    recordAssemblyEvent(
      f.state,
      { workOrderId: f.job.id, kind: "inspection", result, note: "Spot check" },
      operator,
      now,
    );
  check("fail");
  assert.equal(f.allocations().get("sale"), 0);
  assert.equal(shipmentChoices(f.state, f.order, 1)[0].sources.length, 0);
  assert.throws(() => f.issue(""), conflict);
  check("pass");
  f.ship(2);
});

test("stock write-offs retire exact labels without reusing them on later receipts", () => {
  const f = fixture();
  f.state.customerOrders = [];
  const update = (delta, tracePicks) =>
    adjust(
      f.state,
      { itemId: stockId, delta, reason: "Count", tracePicks },
      operator,
      now,
    );
  assert.throws(() => update(-1), conflict);
  assert.equal(f.state.movements.length, 0);
  update(-1, [pick(["F2"])]);
  assert.throws(() => f.issue("F2"), conflict);
  assert.throws(() => update(-1, [pick(["F2"])]), conflict);
  update(-1);
  update(1);
  f.state.customerOrders.push(f.order);
  assert.throws(() => f.ship(1), conflict);
  assert.throws(() => f.ship(1, [pick(["F2"])]), conflict);
  assert.deepEqual(
    f.item.traceWithdrawals.map((w) => w.serials),
    [["F2"], ["F1"]],
  );
  f.ship(1, [pick([], "", 1)]);
  assert.deepEqual(f.order.history[0].tracePicks[0].serials, []);
});

test("failed integration keeps serials out of another order and cancellation requires a component check", () => {
  const f = fixture(),
    check = configured(f);
  f.order.quantity = 1;
  f.job.assembly = { components: [] };
  f.state.customerOrders.push({
    ...f.order,
    id: "other",
    stockId,
    configuration: undefined,
    integration: undefined,
    history: [],
    sequence: 3,
  });
  check("fail", "F2");
  check("fail", "F2");
  assert.throws(() => f.ship(1, [pick(["F2"])], "other"), conflict);
  assert.throws(() => f.issue("F2"), conflict);
  changeCustomerOrder(
    f.state,
    { action: "cancelCustomerOrder", customerOrderId: f.order.id },
    operator,
    now,
  );
  assert.equal(f.job.assemblyHistory.length, 1);
  assert.equal(f.job.assemblyHistory[0].disposition, "hold");
  assert.throws(() => f.ship(1, [pick(["F2"])], "other"), conflict);
  recordAssemblyEvent(
    f.state,
    {
      workOrderId: f.job.id,
      kind: "test",
      serial: "F2",
      result: "Pass",
      note: "Verified on the bench",
    },
    operator,
    now,
  );
  f.ship(1, [pick(["F2"])], "other");
  assert.equal(f.item.onHand, 1);
});
