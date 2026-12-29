import test from "node:test";
import assert from "node:assert/strict";
import { fixture, today, dueDate } from "./helpers/sales.mjs";
import { finishDate } from "../assets/quote-model.js";
import { rushWarning } from "../assets/expedite-note.js";
test("commissioning waits for the right quote line, includes the build in lead time and bills after acceptance", async (t) => {
  const { draft, stockId, write, read } = await fixture(t);
  const service = {
    kind: "service",
    description: "Commission",
    unit: "hr",
    quantity: 4,
    fixedCents: 14500,
    leadDays: 2,
    requiresLine: 1,
  };
  const lines = [
    { kind: "stock", stockId, quantity: 4, fixedCents: 10000 },
    service,
  ];
  await draft({ lines: [service] }, 400);
  await draft(
    { lines: [{ ...service, requiresLine: undefined }, service] },
    400,
  );
  const {
    quoteId,
    quotes: [q],
  } = await draft({ lines });
  assert.equal(q.lines[1].days, 7);
  assert.equal(q.ready, finishDate(today, 7));
  await write({ action: "sendQuote", date: today, quoteId });
  const accept = {
    action: "acceptQuote",
    quoteId,
    reference: "PO-102",
    date: today,
  };
  await write({ ...accept, acceptLines: [2] }, 409);
  await write(accept);
  await write({
    action: "convertQuote",
    date: today,
    quoteId,
    lines: q.lines.map((l) => ({
      lineNo: l.lineNo,
      reviewedReady: l.ready,
      reviewedStock: l.fromStock,
      dueDate,
    })),
  });
  const [a, b] = read().customerOrders;
  assert.equal(b.requiresOrderId, a.id);
  const deliver = {
    action: "fulfillCustomerOrder",
    customerOrderId: b.id,
    quantity: 4,
  };
  await write(deliver, 409);
  assert.equal(read().invoices.length, 0);
  await write({
    action: "adjust",
    itemId: stockId,
    delta: 1,
    reason: "Accepted",
  });
  const delivered = await write(deliver);
  assert.equal(delivered.invoices[0].totalCents, 58000);
});
test("expedite warning compares whole route dates and incremental known fees", () => {
  const base = { fees: 0, date: "2027-01-20" };
  const option = { fees: 270, date: base.date, priority: "p2" };
  assert.match(rushWarning(base, option), /270.00.*No time saved/);
  assert.equal(rushWarning(base, { ...option, date: "2027-01-19" }), "");
  assert.equal(rushWarning(base, { ...option, unpriced: 1 }), "");
});

import { displacedOrders } from "../functions/api/schedule-impact.js";
test("a rush plan reports the earlier promise it would displace without changing the ledger", () => {
  const plan = (id, priority) => ({
    id,
    customerOrderId: id,
    number: "PLAN-" + id,
    recordType: "plannedWorkOrder",
    buildReason: "customer",
    priority,
    stockId: "head",
    quantity: 1,
    materials: [{ stockId: "camera", required: 1, consumed: 0 }],
  });
  const state = {
    items: [
      { id: "camera", sku: "CAM", unit: "pcs", onHand: 1 },
      { id: "head", onHand: 0 },
    ],
    orders: [],
    workOrders: [],
    movements: [],
    plannedOrders: [plan("a", "standard")],
    customerOrders: ["a", "b"].map((id, i) => ({
      id,
      reference: id,
      source: "customer",
      sequence: i + 1,
      dueDate: "2027-01-05",
      stockId: "head",
      quantity: 1,
      fulfilled: 0,
      cancelled: 0,
    })),
  };
  const proposed = structuredClone(state);
  proposed.plannedOrders.push(plan("b", "p1"));
  assert.deepEqual(
    [...displacedOrders(state, proposed)],
    [["a", ["PLAN-a loses 1 pcs of CAM"]]],
  );
  assert.deepEqual([...displacedOrders(state, state)], []);
});
