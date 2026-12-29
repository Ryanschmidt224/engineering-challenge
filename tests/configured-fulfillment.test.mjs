import { configurationFixture } from "./helpers/configurations.mjs";
import { dueDate, today } from "./helpers/sales.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  progressDemand,
  progressSnapshot,
} from "../functions/api/order-progress.js";
import { scheduleWork } from "../functions/api/work-schedule.js";
import { customerCoverage } from "../assets/order-schedule.js";
import { progressSchedule } from "../assets/order-progress-model.js";
import {
  buildStockTotals,
  inventoryPosition,
} from "../assets/work-order-stock.js";

const team = { actorName: "Assembly lead" };
const now = "2026-12-01T08:00:00.000Z";
const due = "2026-12-28";
function sample() {
  const machine = {
    id: "m",
    name: "Machine",
    sku: "M100",
    unit: "pcs",
    onHand: 3,
  };
  const cables = {
    id: "c",
    name: "Cable",
    sku: "CB100",
    unit: "pcs",
    onHand: 5,
  };
  const state = {
    items: [machine, cables],
    workOrders: [],
    plannedOrders: [],
    orders: [],
    movements: [],
    quotes: [],
    customerOrders: [],
    invoices: [],
  };
  const configuration = {
    number: "S100",
    name: "Inspection package",
    kind: "Assembly",
    revision: 1,
    days: { standard: 3, p1: 1 },
    batch: 2,
    parts: state.items.map(({ id: stockId, name, sku, unit }, i) => ({
      stockId,
      name,
      sku,
      unit,
      quantity: i + 1,
    })),
  };
  const order = {
    action: "recordCustomerOrder",
    source: "customer",
    stockId: "",
    quantity: 3,
    name: "Fixture Co",
    reference: "PO-1",
    dueDate: due,
  };
  function record() {
    const line = {
      lineNo: 1,
      kind: "configured",
      stockId: "",
      quantity: 3,
      sku: configuration.number,
      description: configuration.name,
      unit: "pcs",
      configuration,
    };
    const receipt = changeCustomerOrder(state, order, team, now, {
      quoteId: "q",
      line,
    });
    const result = state.customerOrders.find(
      (o) => o.id === receipt.customerOrderId,
    );
    result.priority = "p1";
    return result;
  }
  return { state, machine, cables, configuration, record, order };
}

test("a configured order holds each component in FIFO order and releases incomplete sets on cancellation", () => {
  const { state, machine, cables, record, order } = sample();
  const bare = { ...order, stockId: cables.id, quantity: 2, reference: "PO-0" };
  changeCustomerOrder(state, bare, team, now);
  const sale = record();
  const next = changeCustomerOrder(
    state,
    { ...bare, reference: "PO-2" },
    team,
    now,
  );
  const { allocations } = buildStockTotals(state);
  assert.equal(allocations.get(sale.id), 1);
  assert.equal(allocations.get(next.customerOrderId), 0);
  assert.equal(inventoryPosition(state, cables).customerDemand, 10);
  assert.equal(inventoryPosition(state, machine).available, 0);
  assert.equal(machine.onHand, 3);
  assert.throws(
    () =>
      changeCustomerOrder(
        state,
        {
          action: "fulfillCustomerOrder",
          customerOrderId: sale.id,
          quantity: 2,
        },
        team,
        now,
      ),
    { status: 409 },
  );
  assert.equal(state.movements.length, 0);
  changeCustomerOrder(
    state,
    { action: "cancelCustomerOrder", customerOrderId: sale.id },
    team,
    now,
  );
  assert.equal(
    buildStockTotals(state).allocations.get(next.customerOrderId),
    2,
  );
  assert.equal(inventoryPosition(state, cables).available, 1);
  assert.equal(inventoryPosition(state, machine).available, 3);
});

test("component production carries the sale's promise and contributes to combined order progress once", async () => {
  const { state, record, cables } = sample();
  const sale = record();
  const job = {
    id: "work",
    stockId: cables.id,
    quantity: 2,
    unit: "pcs",
    number: "WO-1",
  };
  const schedule = {
    customerOrderId: sale.id,
    buildReason: "customer",
    priority: "p1",
  };
  assert.throws(() => scheduleWork(state, { stockId: "other" }, schedule), {
    status: 409,
  });
  scheduleWork(state, job, schedule);
  assert.equal(job.dueDate, due);
  state.workOrders.push(job);
  const totals = buildStockTotals(state);
  assert.deepEqual(customerCoverage(state, totals.allocations).get(job.id), [
    { customerOrderId: sale.id, dueDate: due, reference: "PO-1", quantity: 1 },
  ]);
  const demand = progressDemand(state, totals, sale.id);
  assert.equal(demand.work.get(job), 1);
  const { tree } = await progressSnapshot(
    demand,
    null,
    async (ref, stock) => {
      assert.equal(ref, job);
      assert.equal(stock, cables);
      return {
        job: job.id,
        sku: stock.sku,
        unit: job.unit,
        children: [],
        operations: [
          { title: "Crimp", timing: { standard: 6, p1: 4, p1Fee: 0 } },
        ],
      };
    },
    "ledger",
    (id) => state.items.find((item) => item.id === id),
  );
  assert.equal(tree.reserved, 2);
  assert.equal(tree.gap, 1);
  const forecast = progressSchedule(tree, "2026-12-01");
  assert.equal(forecast.days, 6);
  assert.equal(forecast.limit.step.title, "Crimp");
  assert.equal(forecast.top.steps[0].days, 2);
  assert.equal(forecast.top.inputs.filter((r) => r.row.item.jobId).length, 1);
  assert.equal(forecast.top.inputs.filter((r) => r.row.item.held).length, 2);
});

test("active setups, signed offers and open orders protect selected stock", () => {
  const { state, cables, record, configuration } = sample();
  const archive = () =>
    applyInventory(
      state,
      { action: "archiveItem", itemId: cables.id },
      team,
      now,
    );
  state.configurations = [
    {
      number: configuration.number,
      groups: [{ options: [{ stockId: cables.id }] }],
    },
  ];
  assert.throws(archive, /active configurations/);
  assert.throws(
    () =>
      applyInventory(
        state,
        {
          action: "saveItem",
          item: { sku: "s100", name: "Duplicate", unit: "pcs" },
        },
        team,
        now,
      ),
    { status: 409 },
  );
  state.configurations[0].archived = true;
  state.quotes = [
    {
      stage: "accepted",
      customer: "A",
      lines: [{ configuration, approval: "accepted" }],
    },
  ];
  assert.throws(archive, /pending accepted quote/);
  state.quotes = [];
  record();
  assert.throws(archive, /open customer/);
});

test("manual orders cannot inject a component list or override a frozen selection", () => {
  const { state, order, record, configuration, cables } = sample();
  assert.throws(
    () => changeCustomerOrder(state, { ...order, configuration }, team, now),
    { status: 409 },
  );
  const sale = record();
  configuration.parts.length = 0;
  assert.equal(sale.configuration.parts.length, 2);
  assert.throws(
    () =>
      changeCustomerOrder(
        state,
        {
          action: "fulfillCustomerOrder",
          customerOrderId: sale.id,
          quantity: 0.5,
          configuration,
        },
        team,
        now,
      ),
    { status: 400 },
  );
  assert.equal(cables.onHand, 5);
});

async function convert(f, quantity, priority = "standard") {
  const { quoteId } = await f.draft({
    lines: [{ ...f.configured(undefined, quantity), priority }],
  });
  const {
    quotes: [
      {
        lines: [line],
      },
    ],
  } = await f.approve(quoteId);
  const command = f.pack({
    action: "convertQuote",
    quoteId,
    lines: [
      {
        lineNo: 1,
        dueDate,
        reviewedReady: line.ready,
        reviewedStock: line.fromStock,
      },
    ],
  });
  const converted = await f.api(command);
  assert.deepEqual(
    (await f.api(command)).customerOrders,
    converted.customerOrders,
  );
  return { line, ...converted };
}

test("a configured quote ships in partial sets from several bins and invoices each shipment once", async (t) => {
  const f = await configurationFixture(t);
  const [machine, large, sensor] = f.stockIds;
  await f.write({
    action: "transferStock",
    itemId: sensor,
    fromLocation: "",
    toLocation: "Stores B",
    quantity: 3,
  });
  const { customerOrderId, customerOrders, stockIds, line } = await convert(
    f,
    2,
  );
  assert.deepEqual(stockIds, [machine, sensor]);
  assert.equal(customerOrders.length, 1);
  const sale = customerOrders[0];
  assert.equal(sale.sku, "C0342");
  assert.deepEqual(sale.configuration, line.configuration);
  const stock = (id) => f.read().items.find((i) => i.id === id);
  assert.equal(stock(sensor).customerReserved, 4);
  assert.equal(stock(machine).onHand, 2);
  assert.equal(stock(machine).available, 0);
  assert.equal(stock(large).available, 1);
  const ship = { action: "fulfillCustomerOrder", customerOrderId, quantity: 1 };
  const testResult = {
    action: "recordIntegration",
    customerOrderId,
    quantity: 1,
    result: "fail",
    note: "Connector loose",
  };
  await f.write(ship, 409);
  await f.write(testResult);
  await f.write(ship, 409);
  await f.write({ ...testResult, quantity: 3, result: "pass" }, 409);
  const pass = f.pack({ ...testResult, result: "pass", note: "Retested" });
  await f.api(pass);
  const checked = await f.api(pass);
  assert.equal(checked.customerOrders[0].integration.accepted, 1);
  assert.equal(
    checked.customerOrders[0].history.filter((e) => e.kind === "integration")
      .length,
    2,
  );
  assert.equal(checked.invoices.length, 0);
  await f.write({ ...ship, quantity: 2 }, 409);
  const first = f.pack(ship);
  await f.api(first);
  const replay = await f.api(first);
  assert.equal(replay.invoices.length, 1);
  assert.equal(replay.invoices[0].totalCents, 1235000);
  assert.equal(replay.invoices[0].movementIds.length, 3);
  assert.equal(stock(sensor).onHand, 2);
  assert.equal(stock(sensor).locations[0].quantity, 2);
  assert.equal(stock(machine).onHand, 1);
  await f.write(ship, 409);
  await f.write({ ...testResult, result: "pass", note: "Second machine" });
  const { tree } = await f.api(
    null,
    200,
    undefined,
    "?view=quote&customerOrder=" + customerOrderId,
  );
  assert.equal(progressSchedule(tree, today).days, 0);
  const done = await f.write(ship);
  assert.equal(done.invoices.length, 2);
  assert.equal(
    done.invoices.reduce((sum, i) => sum + i.totalCents, 0),
    line.totalCents,
  );
  assert.ok(done.customerOrders[0].completedAt);
  assert.equal(stock(sensor).onHand, 0);
  assert.equal(stock(machine).onHand, 0);
  assert.equal(stock(large).onHand, 1);
  assert.equal(
    done.movements.filter((m) => m.customerOrderId === customerOrderId).length,
    5,
  );
  await f.write(ship, 409);
});

test("configured shortages use frozen priority and final batches, then cancel without stock movement", async (t) => {
  const f = await configurationFixture(t);
  const { customerOrderId, line, movements } = await convert(f, 3, "p1");
  const { tree } = await f.api(
    null,
    200,
    undefined,
    "?view=quote&customerOrder=" + customerOrderId,
  );
  assert.equal(tree.reserved, 2);
  assert.equal(tree.gap, 1);
  const forecast = progressSchedule(tree, today);
  assert.equal(forecast.days, line.days);
  assert.equal(forecast.days, 7);
  assert.equal(forecast.top.steps[0].days, 2);
  assert.deepEqual(
    tree.children.filter((edge) => edge.item.uncovered).map((edge) => edge.per),
    [1, 2],
  );
  await f.write(
    { action: "fulfillCustomerOrder", customerOrderId, quantity: 3 },
    409,
  );
  const cancelled = await f.write({
    action: "cancelCustomerOrder",
    customerOrderId,
  });
  assert.deepEqual(cancelled.movements, movements);
  assert.deepEqual(cancelled.invoices, []);
  assert.ok(cancelled.items.every((item) => item.available === item.onHand));
});

test("a spare sold alongside its parent assembly counts once even when a nested part is visited first", () => {
  const spare = {
    key: "bearing",
    sku: "B1",
    purchase: true,
    leadDays: 3,
    unit: "pcs",
    children: [],
    backlog: 1,
    available: 0,
    receipts: [],
  };
  const machine = {
    key: "head",
    sku: "H1",
    children: [{ item: spare, per: 2 }],
    operations: [{ title: "Install", timing: { standard: 1 } }],
    uncovered: true,
  };
  const children = [
    { item: machine, per: 1 },
    { item: { ...spare, backlog: 0, uncovered: true }, per: 1 },
  ];
  for (const arrangement of [children, [...children].reverse()]) {
    const tree = {
      key: "system",
      children: arrangement,
      priority: "standard",
      dueDate: due,
      operations: [{ title: "Test", timing: { standard: 2 } }],
    };
    const result = progressSchedule(tree, "2026-12-01");
    const bearing = result.list.find((row) => row.item.key === "bearing");
    assert.equal(bearing.short, 3);
    assert.equal(bearing.lot, 3);
    assert.equal(result.days, 6);
  }
});
