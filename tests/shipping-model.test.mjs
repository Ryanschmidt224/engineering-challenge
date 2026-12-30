import { test } from "node:test";
import assert from "node:assert/strict";
import { shippingQueues, shippingReadiness } from "../assets/shipping-model.js";

const sale = {
  source: "customer",
  id: "so1",
  sequence: 1,
  quantity: 3,
  fulfilled: 0,
  cancelled: 0,
  stockId: "plate",
  unit: "pcs",
  history: [],
};

test("shipping counts stock once and excludes internal and cancelled lines", () => {
  const state = {
    items: [{ id: "plate", onHand: 5 }],
    customerOrders: [
      { ...sale, source: "internal", id: "i", quantity: 1, sequence: 0 },
      { ...sale, id: "so2", sequence: 2 },
      { ...sale, id: "c", sequence: 3, cancelled: 3 },
      sale,
    ],
  };
  const { ready, waiting } = shippingQueues(state);
  assert.deepEqual(
    ready.map((r) => r.order.id),
    ["so1"],
  );
  assert.deepEqual(
    waiting.map((r) => r.order.id),
    ["so2"],
  );
  assert.equal(waiting[0].available, 1);
  assert.equal(waiting[0].status, "2 pcs short");
});

test("service deliveries and configured assemblies honor the same test holds", () => {
  const equipment = {
    ...sale,
    quoteId: "q",
    quoteLineNo: 1,
    configuration: { kind: "Assembly", parts: [] },
    integration: { accepted: 1 },
  };
  const service = {
    ...sale,
    id: "so2",
    serviceOnly: true,
    quoteId: "q",
    requiresLine: 1,
    requiresOrderId: equipment.id,
  };
  const state = { customerOrders: [equipment, service] };
  const allocations = new Map([[equipment.id, 3]]);
  const check = (order) => shippingReadiness(state, order, allocations);
  assert.equal(check(equipment).available, 1);
  assert.equal(check(equipment).testing, true);
  assert.equal(check(service).ready, false);
  equipment.integration.accepted = 3;
  assert.equal(check(equipment).ready, true);
  assert.equal(check(service).ready, true);
  equipment.cancelled = 1;
  assert.equal(check(service).ready, false);
});
