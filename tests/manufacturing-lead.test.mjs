import assert from "node:assert/strict";
import { test } from "node:test";
import { operationLeadTime } from "../assets/manufacturing/lead-time.js";
import {
  estimateManufacturing,
  normalizeManufacturing,
} from "../assets/manufacturing/model.js";

const heat = {
  id: crypto.randomUUID(),
  title: "Heat treat",
  source: "outside",
  details: [],
  partCost: 25,
};
const assembly = {
  id: crypto.randomUUID(),
  title: "Mechanical assembly",
  source: "in-house",
  details: [],
  setup: 60,
  machine: 90,
  labor: 105,
};

test("setup runs once per batch and the longer cycle controls working days", () => {
  const op = { ...assembly, timing: { standard: 2 } };
  const batch = operationLeadTime(op, 4);
  assert.equal(batch.minutes, 480);
  assert.equal(batch.days, 3);
  assert.equal(operationLeadTime(op, 5).days, 4);
  assert.equal(operationLeadTime({ ...op, machine: 115 }, 4).days, 4);
  const rush = operationLeadTime(op, 4, "p2");
  assert.equal(rush.days, 3);
  assert.match(rush.reason, /Standard/);
  assert.equal(rush.fee, 0);
  const check = { title: "Inspect", source: "in-house" };
  assert.equal(operationLeadTime(check, 1).days, null);
  assert.equal(operationLeadTime({ ...check, labor: 15 }, 1).days, 1);
  assert.equal(operationLeadTime(op, 4, "filler").days, null);
  assert.equal(
    operationLeadTime({ ...op, timing: { filler: 0 } }, 4, "filler").days,
    1,
  );
});

test("heat treat presets respect batch overrides, rush fees and unknown lead times", () => {
  assert.equal(operationLeadTime(heat, 5).days, 15);
  assert.equal(operationLeadTime(heat, 5, "p1").days, 3);
  assert.equal(operationLeadTime(heat, 5, "p2").days, 9);
  assert.equal(operationLeadTime(heat, 5, "p2").fee, null);
  assert.equal(operationLeadTime({ ...heat, title: "Anodize" }, 5).days, null);
  const vendor = { ...heat, priority: "p2", timing: { p2: 0, p2Fee: 0 } };
  const result = operationLeadTime(vendor, 20, "p1");
  assert.equal(result.priority, "p2");
  assert.equal(result.days, 0);
  assert.equal(result.fee, 0);
  const plan = { priority: "p1", operations: [heat] };
  const missing = estimateManufacturing(plan, 4);
  assert.equal(missing.total, 100);
  assert.equal(missing.incomplete, true);
  assert.equal(missing.missingExpedite, true);
  const priced = {
    ...plan,
    operations: [{ ...heat, timing: { p1Fee: 67.4 } }],
  };
  const cost = estimateManufacturing(priced, 4);
  assert.equal(cost.total, 167.4);
  assert.equal(cost.expedite, 67.4);
  assert.equal(cost.incomplete, false);
  assert.equal(estimateManufacturing(priced, 4, "standard").total, 100);
});

test("only valid priority, days and currency survive route normalization", () => {
  const timing = {
    standard: 10,
    p1: 1,
    p2: 3,
    filler: 40,
    p1Fee: 27.89,
    p2Fee: 0,
  };
  const plan = {
    workOrders: true,
    builds: [],
    operations: [{ ...heat, timing, priority: "standard" }],
    priority: "filler",
  };
  const clean = normalizeManufacturing(plan);
  assert.equal(clean.priority, "filler");
  assert.equal(clean.operations[0].priority, "standard");
  assert.deepEqual(clean.operations[0].timing, timing);
  const legacy = normalizeManufacturing({ builds: [], operations: [heat] });
  assert.ok(!("priority" in legacy));
  assert.ok(!("timing" in legacy.operations[0]));
  for (const bad of ["__proto__", "now", "P1", ["p1"], null]) {
    assert.throws(() => normalizeManufacturing({ ...plan, priority: bad }));
    assert.throws(() =>
      normalizeManufacturing({
        ...plan,
        operations: [{ ...heat, priority: bad }],
      }),
    );
  }
  for (const bad of [
    null,
    [],
    { p1: -1 },
    { p2: "5" },
    { standard: 0.5 },
    { filler: 3651 },
    { p2Fee: 1.111 },
    { p1Fee: Infinity },
    { p2Fee: -1 },
  ])
    assert.throws(() =>
      normalizeManufacturing({
        ...plan,
        operations: [{ ...heat, timing: bad }],
      }),
    );
});
