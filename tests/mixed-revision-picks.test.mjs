import { test } from "node:test";
import assert from "node:assert/strict";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import { buildStockTotals } from "../assets/work-order-stock.js";
import { shipmentChoices } from "../assets/shipment-trace.js";

// The quoted customer already owns the only A in general stock. B is
// physically interchangeable for an internal issue, but not for that sale.
function mixedOrders(source) {
  const stockId = "head";
  const state = {
    items: [
      {
        id: stockId,
        name: "Camera head",
        sku: "IH410",
        unit: "pcs",
        onHand: 2,
        location: "Rack 2",
      },
    ],
    orders: [],
    plannedOrders: [],
    movements: [],
    customerOrders: [],
    workOrders: ["A", "B"].map((rev, i) => ({
      id: "job-" + rev,
      number: "WO-" + (1001 + i),
      stockId,
      quantity: 1,
      good: 1,
      releaseLevel: i + 1,
      releaseId: "release-" + rev,
      completedAt: "2026-12-2" + (6 + i) + "T12:00:00Z",
      trace: { lot: "L-" + rev, serials: ["H-" + rev] },
    })),
  };
  const apply = (cmd) =>
    changeCustomerOrder(
      state,
      cmd,
      { actorName: "Taylor" },
      "2026-12-28T12:00:00Z",
    );
  function record(kind, reference) {
    return apply({
      action: "recordCustomerOrder",
      source: kind,
      name: kind === "internal" ? "Bench" : "Gauge Works",
      reference,
      stockId,
      quantity: 1,
      ...(kind === "customer" && { dueDate: "2027-01-20" }),
    }).customerOrderId;
  }
  const first = record("customer", "PO-701");
  // convertLine in sales-quotes.js copies the approved release onto the order.
  Object.assign(state.customerOrders[0], {
    quoteId: "q-701",
    quoteLineNo: 1,
    releaseId: "release-A",
    partRevision: "A",
  });
  const later = record(source, "REQ-702");
  const balance = (id) => buildStockTotals(state).allocations.get(id);
  assert.equal(balance(first), 1);
  assert.equal(balance(later), 1);
  function issue(rev) {
    return apply({
      action: "fulfillCustomerOrder",
      customerOrderId: later,
      quantity: 1,
      location: "Rack 2",
      tracePicks: [
        {
          stockId,
          quantity: 1,
          sourceWorkOrderId: "job-" + rev,
          serials: ["H-" + rev],
        },
      ],
    });
  }
  return { state, issue, firstRemaining: () => balance(first) };
}

for (const source of ["internal", "customer"]) {
  test(
    source +
      " picker excludes stock promised to an earlier revision-specific order",
    () => {
      const { state } = mixedOrders(source);
      const [line] = shipmentChoices(state, state.customerOrders[1], 1);
      assert.deepEqual(
        line.sources.flatMap((s) => s.serials),
        ["H-B"],
      );
    },
  );
  test(
    source + " cannot consume the sole A by posting its serial directly",
    () => {
      const { issue } = mixedOrders(source);
      assert.throws(() => issue("A"), { status: 409 });
    },
  );
  test(source + " can take B and keep the A promise", () => {
    const { issue, state, firstRemaining } = mixedOrders(source);
    issue("B");
    assert.equal(state.customerOrders[1].fulfilled, 1);
    assert.equal(
      state.customerOrders[1].history[0].kind,
      source === "internal" ? "issue" : "ship",
    );
    assert.equal(state.items[0].onHand, 1);
    assert.equal(firstRemaining(), 1);
  });
}

test("a partial claim leaves the balance of the same lot available, including for correction", () => {
  const { state, firstRemaining, issue } = mixedOrders("internal");
  state.items[0].onHand++;
  const job = state.workOrders[0];
  job.good = job.quantity = 2;
  job.trace.serials.push("H-A2");
  const [line] = shipmentChoices(state, { stockId: "head" }, 1, "adjust");
  assert.equal(line.sources.find((s) => s.sourceWorkOrderId === job.id).max, 1);
  issue("A");
  assert.equal(firstRemaining(), 1);
});

test("only genuine surplus can be picked from opening stock and from separate lots", () => {
  const { state } = mixedOrders("internal");
  state.customerOrders[0].quantity = 3;
  state.items[0].onHand = 4;
  const job = state.workOrders[0];
  state.workOrders.push({
    ...job,
    id: "second-a",
    number: "WO-1003",
    trace: { lot: "LA2", serials: ["H-A2"] },
  });
  const [line] = shipmentChoices(state, state.customerOrders[1], 1);
  assert.deepEqual(
    line.sources.map((s) => s.sourceWorkOrderId),
    ["job-B"],
  );
});

test("a released assembly keeps the only matching revision ahead of a manual sale", () => {
  const { state } = mixedOrders("customer");
  state.customerOrders.shift();
  state.workOrders.push({
    id: "assembly",
    materials: [{ stockId: "head", reserved: 1, required: 1, consumed: 0 }],
    assembly: {
      components: [{ stockId: "head", releaseId: "release-A", level: 1 }],
    },
  });
  const [line] = shipmentChoices(state, state.customerOrders[0], 1);
  assert.deepEqual(
    line.sources.flatMap((s) => s.serials),
    ["H-B"],
  );
});
