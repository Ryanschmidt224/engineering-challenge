import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildStockTotals,
  inventoryPosition,
} from "../assets/work-order-stock.js";
import { customerCoverage } from "../assets/order-schedule.js";
import { shipmentTrace } from "../functions/api/shipment-trace.js";
import { recordIssue } from "../functions/api/assembly-trace.js";
import { reserveAssembly } from "../functions/api/assembly-bom.js";
import { scheduleWork } from "../functions/api/work-schedule.js";

const stockId = "head";
const delivery = (id, releaseId, sequence, quantity = 1) => ({
  id,
  releaseId,
  stockId,
  source: "customer",
  sequence,
  quantity,
  fulfilled: 0,
  cancelled: 0,
  history: [],
  dueDate: "2027-03-02",
});
function shop() {
  const item = {
    id: stockId,
    sku: "TEST-H",
    name: "Head",
    unit: "pcs",
    location: "Shelf",
    onHand: 4,
  };
  const jobs = ["A", "B"].map((r, i) => ({
    id: "job-" + r,
    stockId,
    completedAt: "2026-12-28T00:00:00Z",
    good: 2,
    quantity: 2,
    releaseId: r,
    releaseLevel: i + 1,
    trace: { lot: r, serials: [r + 1, r + 2] },
  }));
  const state = {
    items: [item],
    workOrders: jobs,
    customerOrders: [],
    plannedOrders: [],
  };
  const line = {
    stockId,
    releaseId: "A",
    level: 1,
    revision: "A",
    required: 2,
  };
  const job = {
    id: "parent",
    stockId: "station",
    assembly: { components: [line] },
  };
  const order = delivery("direct", "A", 1, 2);
  const kit = delivery("kit", "", 2, 1);
  kit.stockId = "";
  kit.configuration = {
    kind: "Collection",
    parts: [{ stockId, releaseId: "B", quantity: 2 }],
  };
  const pick = (release, serials) => ({
    stockId,
    sourceWorkOrderId: "job-" + release,
    serials,
    quantity: serials.length,
  });
  return { state, item, job, line, order, kit, pick };
}
test("orders share stock only within the promised revision, including configured picks", () => {
  const { state, order, kit, pick } = shop();
  const second = delivery("other-A", "A", 3);
  state.customerOrders.push(order, kit, second);
  const totals = buildStockTotals(state);
  assert.equal(totals.allocations.get("direct"), 2);
  assert.equal(totals.allocations.get("kit"), 1);
  assert.equal(totals.allocations.get("other-A"), 0);
  const A = pick("A", ["A1", "A2"]),
    B = pick("B", ["B1", "B2"]);
  for (const [sale, correct, wrong] of [
    [order, A, B],
    [kit, B, A],
  ]) {
    assert.throws(
      () => shipmentTrace(state, sale, sale.quantity, { tracePicks: [wrong] }),
      { status: 409 },
    );
    assert.deepEqual(
      shipmentTrace(state, sale, sale.quantity, {}).tracePicks[0].serials,
      correct.serials,
    );
  }
});
test("an A-only assembly cannot use a B unit, an invented outside lot, or a previously issued A", () => {
  const { state, job, line, item } = shop();
  const external = { lot: "External", vendor: "Supplier", quantity: 1 };
  assert.throws(() => recordIssue(state, job, line, external), /outside stock/);
  item.onHand++;
  assert.equal(recordIssue(state, job, line, external).lot, "External");
  item.onHand--;
  state.workOrders.push(job);
  state.customerOrders.push(delivery("first", "A", 1));
  assert.throws(
    () => reserveAssembly(state, job, { actorName: "Operator" }, "now"),
    /component revision A/,
  );
  state.customerOrders.length = 0;
  item.traceWithdrawals = [
    { stockId, quantity: 1, serials: ["A1"], sourceWorkOrderId: "job-A" },
  ];
  item.onHand--;
  assert.throws(
    () => reserveAssembly(state, job, { actorName: "Operator" }, "now"),
    /component revision A/,
  );
  assert.throws(() => recordIssue(state, job, line, external), /outside stock/);
  assert.throws(
    () => recordIssue(state, job, line, { quantity: 1, serials: ["A1"] }),
    /already used/,
  );
  assert.equal(
    recordIssue(state, job, line, { quantity: 1, serials: ["A2"] })
      .sourceWorkOrderId,
    "job-A",
  );
});
test("a post-production hold cannot become outside stock or a second available serial", () => {
  const { state, item, order, kit, line, job } = shop();
  state.workOrders[0].assemblyHistory = [
    { kind: "test", serial: "A1", disposition: "fail", at: "2026-12-29" },
  ];
  state.customerOrders.push(order, kit);
  const totals = buildStockTotals(state);
  assert.equal(totals.allocations.get("direct"), 1);
  assert.equal(totals.allocations.get("kit"), 1);
  const stock = inventoryPosition(state, item, totals);
  assert.equal(stock.qualityHeld, 1);
  assert.equal(stock.available, 0);
  assert.throws(
    () =>
      recordIssue(state, job, line, {
        quantity: 1,
        lot: "Shop",
        vendor: "Vendor",
      }),
    /outside stock/,
  );
  state.workOrders[0].assemblyHistory.push({
    kind: "test",
    serial: "A1",
    disposition: "pass",
    at: "2026-12-30",
  });
  assert.equal(buildStockTotals(state).allocations.get("direct"), 2);
});
test("a plan cannot claim another revision or promise work built to a different release", () => {
  const { state, order, line } = shop();
  state.customerOrders.push(order);
  state.plannedOrders.push({
    id: "plan",
    stockId: "station",
    quantity: 1,
    materials: [line],
  });
  assert.equal(
    buildStockTotals(state).planAllocations.get("plan").get(stockId),
    0,
  );
  const wrong = { id: "later", quantity: 2, stockId, releaseId: "B" };
  assert.throws(
    () =>
      scheduleWork(
        state,
        wrong,
        { buildReason: "customer", customerOrderId: order.id },
        "standard",
      ),
    /revision promised/,
  );
  state.workOrders = [wrong, { ...wrong, id: "suitable", releaseId: "A" }];
  const coverage = customerCoverage(state, new Map());
  assert.equal(coverage.has("later"), false);
  assert.equal(coverage.get("suitable")[0].quantity, 2);
});
