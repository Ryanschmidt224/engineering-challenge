import assert from "node:assert/strict";
import test from "node:test";
import { priceQuote } from "../assets/sales-model.js";
import { salesDefaults } from "../functions/api/sales-cost.js";

const sample = {
  material: 138,
  setup: 90,
  cycle: 60,
  service: 24,
  rate: 96,
  extra: 0,
  margin: 30,
  quantity: 4,
};
test("Setup is charged once, outside rush fees pass through and customer line totals reconcile", () => {
  for (const fee of [0, 45, 90]) {
    const p = priceQuote(sample, fee);
    assert.equal(p.costCents, 117600 + fee * 100);
    assert.equal(p.totalCents, 168000 + fee * 100);
    assert.equal(p.profitCents, 50400);
    assert.equal(p.unitCents * 4, p.totalCents);
  }
  for (const n of [1, 3, 7, 10, 12, 104]) {
    const p = priceQuote({ ...sample, quantity: n }, 45);
    assert.equal(p.unitCents * n, p.totalCents);
    assert.ok(p.totalCents >= p.costCents);
  }
});
test("No duplicated stock cost, setup, overlapping machine time or outside lot charge in route defaults", () => {
  const stock = { unitCents: 7500 };
  assert.equal(salesDefaults(null, stock).material, 75);
  const plan = {
    rate: 96,
    operations: [
      { title: "Mill", source: "in-house", machine: 50, labor: 30, setup: 90 },
      { title: "Inspect", source: "in-house", labor: 10 },
      { title: "Hardening", source: "outside", partCost: 24 },
      { title: "Freight", source: "outside", batchCost: 40 },
    ],
  };
  assert.deepEqual(salesDefaults(plan, stock), {
    rate: 96,
    setup: 90,
    cycle: 60,
    material: 0,
    service: 24,
    extra: 40,
  });
  assert.throws(() =>
    priceQuote({
      ...sample,
      quantity: 1e6,
      rate: 999999,
      cycle: 999999,
      margin: 90,
    }),
  );
});
