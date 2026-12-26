import { changeMaterials } from "../functions/api/work-materials.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  customerCoverage,
  dateStatus,
  shopDate,
} from "../assets/order-schedule.js";
import {
  buildStockTotals,
  inventoryPosition,
  materialReadiness,
} from "../assets/work-order-stock.js";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import {
  scheduleWork,
  planWork,
  readyPlan,
  reservePlannedMaterials,
} from "../functions/api/work-schedule.js";

const team = { actorName: "Planner" };
const now = "2026-12-21T19:30:00.000Z";
function setup() {
  const material = { id: "metal", name: "Steel", unit: "pcs", onHand: 10 };
  const finished = { id: "part", name: "A1", unit: "pcs", onHand: 2 };
  const state = {
    items: [material, finished],
    customerOrders: [],
    plannedOrders: [],
    workOrders: [],
    orders: [],
    reorderMaterials: [
      {
        stockId: finished.id,
        materialStockId: material.id,
        perPiece: 1,
        unit: "pcs",
      },
    ],
  };
  function plan(id, quantity = 3, options = {}) {
    const job = { id, stockId: finished.id, quantity };
    scheduleWork(state, job, options);
    planWork(state, job, {});
    return state.plannedOrders.at(-1);
  }
  function customer(quantity, stockId = "part", dueDate = "2027-04-11") {
    return changeCustomerOrder(
      state,
      {
        action: "recordCustomerOrder",
        source: "customer",
        stockId,
        name: "Sales",
        reference: "SO-" + state.customerOrders.length,
        dueDate,
        quantity,
      },
      team,
      now,
    ).customerOrderId;
  }
  return { state, material, finished, plan, customer };
}

test("A1 stock meets the first sale, then one plan covers only the remaining customer need", () => {
  const { state, finished, plan, customer } = setup();
  const job = plan("build");
  const first = customer(1);
  let totals = buildStockTotals(state);
  assert.equal(totals.allocations.get(first), 1);
  assert.equal(customerCoverage(state, totals.allocations).size, 0);
  assert.equal(inventoryPosition(state, finished).projected, 4);
  const second = customer(3);
  totals = buildStockTotals(state);
  const links = customerCoverage(state, totals.allocations);
  assert.deepEqual(links.get(job.id), [
    {
      customerOrderId: second,
      reference: "SO-1",
      quantity: 2,
      dueDate: "2027-04-11",
    },
  ]);
  assert.equal(job.buildReason, "stock");
  assert.equal(inventoryPosition(state, finished).projected, 1);
  changeCustomerOrder(
    state,
    { action: "cancelCustomerOrder", customerOrderId: second },
    team,
    now,
  );
  assert.equal(
    customerCoverage(state, buildStockTotals(state).allocations).size,
    0,
  );
});

test("Ten on hand for eleven required shows one short. Sales preempt soft claims before release", () => {
  const { state, material, plan, customer } = setup();
  const job = plan("build", 11);
  const position = () => inventoryPosition(state, material);
  assert.equal(position().available, 10);
  assert.equal(position().softReserved, 10);
  assert.equal(position().shortage, 1);
  assert.throws(() => readyPlan(state, job, now), { status: 409 });
  customer(2, "metal");
  assert.equal(position().softReserved, 8);
  assert.equal(position().shortage, 3);
  assert.equal(material.onHand, 10);
  material.onHand = 13;
  readyPlan(state, job, now);
  const work = { id: "released", quantity: 11, stockId: "part" };
  state.workOrders.push(work);
  reservePlannedMaterials(state, work, team, now, job);
  assert.equal(position().hardReserved, 13);
  assert.equal(position().softReserved, 0);
  assert.equal(position().shortage, 0);
  assert.equal(work.materials[0].reserved, 11);
  assert.equal(materialReadiness(work).issue, true);
  assert.throws(
    () =>
      changeMaterials(
        state,
        {
          kind: "release",
          stockId: material.id,
          workOrderId: work.id,
          quantity: 11,
        },
        team,
        now,
      ),
    { status: 409 },
  );
});

test("Customer deadlines follow linked orders while historical work and unrelated plans stay unchanged", () => {
  const { state, plan, customer } = setup();
  const customerOrderId = customer(4);
  const linked = plan("linked", 1, {
    buildReason: "customer",
    customerOrderId,
    dueDate: "2027-09-01",
    targetDate: "2027-04-03",
  });
  const other = plan("stock");
  state.workOrders.push({
    ...linked,
    id: "past",
    completedAt: now,
    recordType: "workOrder",
  });
  scheduleWork(state, linked, { priority: "p1" });
  assert.equal(linked.targetDate, "2027-04-03");
  assert.equal(linked.customerOrderId, customerOrderId);
  assert.equal(linked.dueDate, "2027-04-11");
  const change = (dueDate) =>
    changeCustomerOrder(
      state,
      { action: "editCustomerOrder", customerOrderId, dueDate },
      team,
      now,
    );
  assert.throws(() => change("2027-04-02"), { status: 409 });
  change("2027-04-09");
  assert.equal(linked.dueDate, "2027-04-09");
  assert.equal(state.workOrders[0].dueDate, "2027-04-11");
  assert.equal(other.dueDate, "");
  assert.equal(state.customerOrders[0].history[0].previous, "2027-04-11");
  assert.throws(
    () =>
      plan("wrong", 1, {
        buildReason: "customer",
        customerOrderId: customer(4, "metal"),
      }),
    { status: 409 },
  );
  assert.throws(() => customer(2, "part", "2027-02-30"), { status: 400 });
  assert.throws(
    () => plan("wrong", 1, { buildReason: "stock", dueDate: "2027-01-30" }),
    { status: 400 },
  );
});

test("an open job can miss its shop target without missing the promised date", () => {
  const job = { targetDate: "2026-12-20", dueDate: "2026-12-24" };
  assert.equal(shopDate(new Date(2026, 11, 24, 23, 59)), "2026-12-24");
  assert.equal(dateStatus(job, "2026-12-20"), "");
  assert.equal(dateStatus(job, "2026-12-24"), "Past target");
  assert.equal(dateStatus(job, "2026-12-25"), "Overdue");
  assert.equal(dateStatus({ ...job, completedAt: now }, "2026-12-25"), "");
  assert.equal(
    dateStatus({ targetDate: job.targetDate }, "2026-12-25"),
    "Past target",
  );
});
