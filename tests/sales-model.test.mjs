import assert from "node:assert/strict";
import test from "node:test";
import { priceQuote } from "../assets/sales-model.js";
import { forecastLines } from "../assets/sales-forecast.js";
import { status } from "../assets/quote-view.js";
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

const monday = "2026-12-07";
const item = (key, fields = {}) => ({
  key,
  unit: "pcs",
  available: 0,
  children: [],
  ...fields,
});
const line = (stockId, quantity, fields = {}) => ({
  kind: "stock",
  stockId,
  priority: "standard",
  quantity,
  fixedCents: 5000,
  ...fields,
});
const inventory = (...trees) => new Map(trees.map((tree) => [tree.key, tree]));

test("Fixed prices absorb rush fees while custom work passes them through", () => {
  const fixed = priceQuote(line("A", 3, { material: 10, margin: 50 }), 15);
  assert.equal(fixed.unitCents, 5000);
  assert.equal(fixed.totalCents, 15000);
  assert.equal(fixed.costCents, 4500);
  assert.equal(fixed.profitCents, 10500);
  const custom = priceQuote({ ...sample, kind: "custom", fixedCents: 1 }, 15);
  assert.equal(custom.totalCents, 169500);
  assert.equal(
    priceQuote(line("A", 1.005, { fixedCents: 100 })).totalCents,
    101,
  );
});

test("Each sale uses only remaining stock and approvals are rechecked from scratch", () => {
  const trees = inventory(
    item("X", { available: 3, purchase: true, leadDays: 4 }),
  );
  const lines = [line("X", 2), line("X", 3, { fixedCents: 2500 })];
  const before = structuredClone(trees);
  const [first, second] = forecastLines(lines, trees, monday, true);
  assert.equal(first.result.days, 0);
  assert.equal(first.price.totalCents, 10000);
  assert.equal(second.price.totalCents, 7500);
  assert.equal(second.result.top.used, 1);
  assert.equal(second.result.top.otherLines, 2);
  assert.equal(second.result.top.lot, 2);
  assert.equal(second.result.date, "2026-12-11");
  assert.deepEqual(
    second.choices.map((c) => c.result.top.used),
    [1, 1, 1, 1],
  );
  const [approved] = forecastLines([lines[1]], trees, monday);
  assert.equal(approved.result.top.used, 3);
  assert.equal(approved.result.days, 0);
  assert.deepEqual(trees, before);
});

test("Split POs and WOs keep their dates and earlier commitments consume supply once", () => {
  const trees = inventory(
    item("X", {
      backlog: 2,
      purchase: true,
      leadDays: 9,
      receipts: [
        {
          id: "work",
          number: "WO",
          quantity: 4,
          operations: [{ title: "Turn", machine: 480 }],
        },
        { number: "PO", quantity: 5, expected: "2026-12-08" },
      ],
    }),
  );
  const plans = forecastLines(
    [1, 3, 3, 1].map((q) => line("X", q)),
    trees,
    monday,
  ).map((p) => p.result);
  assert.deepEqual(
    plans.map((p) => p.days),
    [1, 4, 4, 9],
  );
  assert.deepEqual(
    plans.map((p) => p.top.lot),
    [0, 0, 0, 1],
  );
  assert.deepEqual(
    plans.flatMap((p) => p.top.arrivals.map((a) => [a.number, a.used])),
    [
      ["PO", 3],
      ["PO", 2],
      ["WO", 1],
      ["WO", 3],
    ],
  );
});

test("A direct sale protects its spare, while kits share the remaining component supply", () => {
  const part = item("pin", { available: 3, purchase: true, leadDays: 6 });
  const kit = (key) =>
    item(key, {
      children: [{ per: 2, item: structuredClone(part) }],
      operations: [{ title: "Assemble", machine: 45 }],
    });
  const trees = inventory(kit("A"), kit("B"), part);
  const [a, b, spare] = forecastLines(
    [line("A", 1), line("B", 1), line("pin", 1)],
    trees,
    monday,
  ).map((x) => x.result);
  assert.equal(a.days, 1);
  assert.equal(a.list[0].used, 2);
  assert.equal(b.days, 7);
  assert.equal(b.list[0].lot, 2);
  assert.equal(a.list[0].otherLines, 1);
  assert.equal(b.list[0].otherLines, 3);
  assert.equal(b.limit.row.item.key, "pin");
  assert.equal(spare.top.used, 1);
  assert.equal(spare.days, 0);
});

test("Lot surplus carries the selected timing and never charges a second rush fee", () => {
  const part = item("shaft", {
    minOrderQty: 5,
    operations: [
      { title: "Heat treat", source: "outside", timing: { p1Fee: 90 } },
    ],
  });
  const lines = [line("shaft", 2, { priority: "p1" }), line("shaft", 3)];
  const [a, b] = forecastLines(lines, inventory(part), monday, true).map(
    (x) => x.result,
  );
  assert.equal(a.top.lot, 5);
  assert.equal(a.fees, 90);
  assert.equal(b.days, 3);
  assert.equal(b.top.used, 0);
  assert.equal(b.top.lot, 0);
  assert.equal(b.fees, 0);
  assert.equal(b.limit.receipt.number, "Surplus from line 1");
  lines[0].priority = "filler";
  const pending = forecastLines(lines, inventory(part), monday);
  assert.deepEqual(
    pending.map((x) => x.result.date),
    ["", ""],
  );
  assert.deepEqual(
    pending.map((x) => x.result.days),
    [null, null],
  );
});

test("Standalone service uses its explicit duration without reading inventory", () => {
  const inputs = [0, 5, null].map((leadDays) => ({
    kind: "service",
    quantity: 2,
    fixedCents: 1500,
    leadDays,
  }));
  const result = forecastLines(inputs, new Map(), monday);
  assert.deepEqual(
    result.map((x) => x.result.date),
    [monday, "2026-12-14", ""],
  );
  assert.equal(result[1].price.totalCents, 3000);
  assert.equal(result[1].result.top.used, 0);
});

test("A receipt due today is distinct from a part already on the shelf", () => {
  const trees = inventory(
    item("pin", {
      available: 1,
      receipts: [{ number: "PO-14", quantity: 1, expected: monday }],
    }),
  );
  const results = forecastLines(
    [line("pin", 1), line("pin", 1)],
    trees,
    monday,
  );
  assert.deepEqual(
    results.map((x) => status(x.result)),
    ["Covered by stock", "Ready today"],
  );
});

test("assembly replacement cost includes direct components once and identifies missing costs", async () => {
  const { includeComponentCosts } =
    await import("../functions/api/sales-cost.js");
  const tree = {
    costDefaults: salesDefaults(
      { rate: 85, operations: [{ title: "Assemble", labor: 30 }] },
      { unitCents: 10500 },
    ),
    children: ["base", "bush", "cap"].map((key) => ({
      item: { key, sku: key },
      per: 1,
    })),
  };
  const items = ["base", "bush", "cap"].map((id, i) => ({
    id,
    unitCents: (i + 1) * 500,
  }));
  includeComponentCosts(tree, items);
  assert.equal(tree.costDefaults.material, 30);
  assert.equal(
    priceQuote({
      ...tree.costDefaults,
      quantity: 3,
      kind: "stock",
      fixedCents: 12500,
    }).actual,
    42,
  );
  tree.children[1].per = 2;
  items[2].unitCents = null;
  includeComponentCosts(tree, items);
  assert.equal(tree.costDefaults.material, 25);
  assert.deepEqual(tree.componentEstimate.missing, ["cap"]);
});
