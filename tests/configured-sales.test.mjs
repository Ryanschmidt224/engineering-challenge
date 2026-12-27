import { test } from "node:test";
import assert from "node:assert/strict";
import { configurationFixture } from "./helpers/configurations.mjs";
import { today } from "./helpers/sales.mjs";
import { salesTree } from "../assets/configured-sale.js";
import { forecastLines } from "../assets/sales-forecast.js";

test("a configured line shares real stock with spares, other builds and nested operations", async (t) => {
  const f = await configurationFixture(t);
  const [machine, , sensor] = f.stockIds;
  const one = f.configured();
  const spare = {
    kind: "stock",
    stockId: sensor,
    quantity: 1,
    fixedCents: 800,
  };
  const {
    quotes: [q],
  } = await f.draft({ lines: [one, spare, one] });
  assert.deepEqual(
    q.lines.map((l) => l.days),
    [2, 0, 7],
  );
  assert.equal(q.lines[1].fromStock, 1);
  assert.equal(q.totalCents, 2470800);
  assert.equal(f.read().items.find((i) => i.id === machine).reserved, 0);
  const parts = q.lines[0].configuration.parts;
  const part = (n, available) => ({
    key: parts[n].stockId,
    unit: "pcs",
    name: parts[n].name,
    sku: parts[n].sku,
    available,
    children: [],
    purchase: true,
    leadDays: 4,
  });
  const frame = part(0, 0),
    sensors = part(1, 2);
  Object.assign(frame, {
    children: [{ item: sensors, per: 1 }],
    purchase: false,
    operations: [{ title: "Align", timing: { standard: 3 } }],
  });
  const trees = new Map([
    [machine, frame],
    [sensor, sensors],
  ]);
  const [plan] = forecastLines([q.lines[0]], trees, today);
  assert.equal(plan.result.days, 9);
  assert.equal(plan.result.top.inputs[1].row.need, 3);
  assert.equal(plan.result.top.inputs[1].row.short, 1);
  assert.equal(plan.result.limit.row.item.key, sensor);
  assert.equal(salesTree(q.lines[0], trees).operations[0].timing.p1, 1);
});

test("changing setup terms cannot rewrite the offered combination, final time or unit price", async (t) => {
  const f = await configurationFixture(t);
  const {
    quoteId,
    quotes: [q],
  } = await f.draft({ lines: [{ ...f.configured(), fixedCents: 1122334 }] });
  await f.write({ action: "sendQuote", quoteId, date: today });
  const setup = {
    ...f.configuration,
    baseCents: 1000,
    days: { standard: 10 },
    kind: "Kit",
  };
  await f.write({ action: "saveConfiguration", configuration: setup });
  const {
    quotes: [after],
  } = await f.write({
    action: "acceptQuote",
    date: today,
    quoteId,
    reference: "PO-locked",
  });
  const line = after.lines[0];
  assert.deepEqual(line.configuration, q.lines[0].configuration);
  assert.equal(line.unitCents, 1122334);
  assert.equal(line.acceptedReady, q.ready);
  const next = await f.draft({
    lines: [
      {
        ...f.configured(),
        configuration: { ...f.configured().configuration, revision: 2 },
      },
    ],
  });
  assert.equal(next.quotes[1].days, 10);
  assert.equal(next.quotes[1].totalCents, 36000);
});
