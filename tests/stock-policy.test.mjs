import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { ok } from "./helpers/project-destination.mjs";
import { projectDemand } from "../functions/api/project-demand.js";
import { supplyPlan } from "../functions/api/supply-plan.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  inventoryPosition,
  buildStockTotals,
  customerBuildQuantity,
  orderQuantity,
  purchaseQuantity,
  replenishmentQuantity,
} from "../assets/work-order-stock.js";

test("customer demand takes physical stock ahead of plans without turning projected receipts into stock", () => {
  const raw = { id: "raw", unit: "pcs", onHand: 10 };
  const finished = { id: "finished", unit: "pcs", onHand: 0 };
  const plan = {
    id: "first",
    stockId: finished.id,
    quantity: 1,
    buildReason: "stock",
    recordType: "plannedWorkOrder",
    materials: [{ stockId: raw.id, required: 11 }],
  };
  const state = {
    items: [raw, finished],
    plannedOrders: [plan],
    customerOrders: [],
  };
  const check = (firm, soft, shortage) => {
    const totals = buildStockTotals(state);
    const position = inventoryPosition(state, raw, totals);
    assert.deepEqual(
      [position.hardReserved, position.softReserved, position.shortage],
      [firm, soft, shortage],
    );
    assert.equal(position.available, 10 - firm);
    assert.equal(position.unallocated, 0);
    assert.equal(totals.planAllocations.get(plan.id).get(raw.id), soft);
    assert.equal(raw.onHand, 10);
    const row = supplyPlan(state, []).find((r) => r.stockId === raw.id);
    assert.deepEqual(
      [row.required, row.reserved, row.softReserved, row.shortage],
      [11, firm, soft, shortage],
    );
  };
  check(0, 10, 1);
  state.customerOrders.push({
    id: "sale",
    source: "customer",
    stockId: raw.id,
    quantity: 5,
  });
  check(5, 5, 6);
  state.orders = [
    { status: "ordered", lines: [{ stockId: raw.id, quantity: 6 }] },
  ];
  check(5, 5, 0);
  assert.equal(inventoryPosition(state, finished).available, 0);
  assert.equal(inventoryPosition(state, finished).planned, 1);
  plan.cancelledAt = "today";
  assert.equal(inventoryPosition(state, raw).softReserved, 0);
  assert.equal(inventoryPosition(state, finished).planned, 0);
});

test("a plan covering an open sale takes precedence over stock work and release replaces the plan once", () => {
  const stock = { id: "stock", unit: "pcs", onHand: 6 };
  const build = {
    stockId: "shelf",
    quantity: 2,
    recordType: "plannedWorkOrder",
    buildReason: "stock",
    materials: [{ stockId: stock.id, required: 4 }],
  };
  const stockPlan = { ...build, id: "first", priority: "p1" };
  const orderPlan = {
    ...build,
    id: "later",
    stockId: "sold",
    priority: "standard",
  };
  const state = {
    items: [stock],
    plannedOrders: [stockPlan, orderPlan],
    customerOrders: [
      { id: "order", stockId: "sold", source: "customer", quantity: 1 },
    ],
  };
  const totals = buildStockTotals(state);
  assert.equal(totals.planAllocations.get("later").get(stock.id), 4);
  assert.equal(totals.planAllocations.get("first").get(stock.id), 2);
  orderPlan.releasedAt = "today";
  state.workOrders = [
    {
      id: "active",
      stockId: "sold",
      quantity: 2,
      materials: [{ stockId: stock.id, required: 4, reserved: 4 }],
    },
  ];
  const after = inventoryPosition(state, stock);
  assert.deepEqual(
    [after.reserved, after.softReserved, after.required, after.shortage],
    [4, 2, 8, 2],
  );
  assert.equal(
    supplyPlan(state, []).find((r) => r.stockId === stock.id).jobs.length,
    2,
  );
});

test("a customer plan covers whole lots, while stock replenishment includes subsequent inventory-only lots", () => {
  const stock = { unit: "pcs", reorderQty: 4, minStock: 4 };
  assert.equal(customerBuildQuantity(stock, 4), 4);
  assert.equal(replenishmentQuantity(stock, -4), 12);
  assert.equal(customerBuildQuantity(stock, 5), 8);
  assert.equal(customerBuildQuantity({ unit: "pcs", reorderQty: 3 }, 2), 3);
  // A configured target runs all the way to that target in a single lot.
  assert.equal(customerBuildQuantity({ ...stock, targetStock: 10 }, 4), 14);
});

test("target, minimum and pack sizing round only the net shortage and never start an unconfigured reorder", () => {
  const stock = {
    id: "s",
    unit: "pcs",
    onHand: 2,
    minStock: 2,
    targetStock: 13,
    minOrderQty: 7,
    orderMultiple: 4,
  };
  const [row] = supplyPlan({ items: [stock] }, []);
  assert.deepEqual(
    [row.shortage, row.target, orderQuantity(stock, row.shortage)],
    [11, 13, 12],
  );
  assert.equal(orderQuantity(stock, 0), 0);
  assert.equal(orderQuantity(stock, 1), 8);
  assert.equal(
    orderQuantity({ unit: "kg", orderMultiple: 0.125 }, 0.26),
    0.375,
  );
  assert.equal(replenishmentQuantity(stock, 2), 0);
  const setup = { ...stock, reorderQty: 1, purchaseQty: 1 };
  assert.equal(replenishmentQuantity(setup, 3), 0);
  assert.equal(replenishmentQuantity(setup, 2), 12);
  assert.equal(replenishmentQuantity(setup, -4), 20);
  assert.equal(purchaseQuantity(setup, 2, 4), 8);
  assert.equal(purchaseQuantity(setup, 2, 11), 0);
});

test("stock settings retain zero workdays and hidden values and reject invalid policy or changes to a plan's units", () => {
  const state = { items: [], orders: [], movements: [] };
  const fields = { name: "Pad", unit: "pcs" };
  const save = (data) =>
    applyInventory(
      state,
      { action: "saveItem", item: { ...fields, ...data } },
      { actorName: "Owner" },
      "now",
    );
  for (const invalid of [
    { minOrderQty: -1 },
    { orderMultiple: 0.5 },
    { targetStock: 1, minStock: 3 },
    { leadDays: -1 },
    { leadDays: 1.25 },
    { leadDays: 3651 },
  ]) {
    assert.throws(() => save(invalid), { status: 400 });
  }
  const { itemId: id } = save({
    leadDays: 0,
    targetStock: 9,
    minOrderQty: 2,
    orderMultiple: 5,
  });
  save({ id });
  const [stock] = state.items;
  assert.deepEqual(
    [stock.leadDays, stock.targetStock, stock.minOrderQty, stock.orderMultiple],
    [0, 9, 2, 5],
  );
  save({ id, leadDays: null });
  assert.equal(stock.leadDays, null);
  for (const plan of [
    { stockId: id },
    { materials: [{ stockId: id }] },
    { outputSourceId: id },
  ]) {
    state.plannedOrders = [plan];
    assert.throws(() => save({ id, unit: "kg" }), { status: 409 });
    assert.throws(
      () =>
        applyInventory(
          state,
          { action: "archiveItem", itemId: id },
          { actorName: "Owner" },
          "now",
        ),
      { status: 409 },
    );
  }
});

test("A1 allocates shared stock, expands uncovered customer builds and respects nested batch sizing", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const record = {};
  const initial = { A1: 2, A1a: 2, A1b: 7, A1c: 0, Bearing: 1, Screw: 7 };
  const bom = {
    A1a: { Bearing: 2, Screw: 4 },
    A1b: { Screw: 2 },
    A1c: { Screw: 2 },
  };
  record.A1 = await f.add("A1", { assembly: true, quantity: 4 });
  for (const [sub, parts] of Object.entries(bom)) {
    record[sub] = await f.add(sub, {
      assembly: true,
      parent: record.A1.occurrenceId,
    });
    const parent = record[sub].occurrenceId;
    for (const [name, quantity] of Object.entries(parts)) {
      if (record[name])
        ok(
          await f.call(
            "/items/" + record[name].itemId + "/placements",
            "POST",
            { parentId: parent, build: { quantity } },
          ),
        );
      else
        record[name] = await f.add(name, {
          parent,
          quantity,
          fields: { supply: "purchased" },
        });
    }
  }
  const s = ok(await f.call("/state"));
  const items = Object.entries(initial).map(([id, onHand]) => ({
    id,
    partId: s.libraryItems.find((x) => x.itemId === record[id].itemId).partId,
    onHand,
    projectId: f.projectId,
    itemId: record[id].itemId,
    unit: "pcs",
    made: id.startsWith("A1"),
    orderMultiple: { Screw: 10, Bearing: 4 }[id],
  }));
  const sale = { id: "order", source: "customer", stockId: "A1", quantity: 1 };
  const state = { items, customerOrders: [sale] };
  const read = async (features) => {
    const demand = await projectDemand(f.db, f.owner.id, state, features);
    return Object.fromEntries(
      supplyPlan(state, demand).map((r) => [
        r.stockId,
        [
          r.projectDemand,
          r.shortage,
          orderQuantity(
            items.find((i) => i.id === r.stockId),
            r.shortage,
          ),
        ],
      ]),
    );
  };
  let result = await read();
  assert.deepEqual(
    [result.A1, result.A1a, result.A1b, result.A1c],
    [
      [4, 3, 3],
      [3, 1, 1],
      [3, 0, 0],
      [3, 3, 3],
    ],
  );
  assert.deepEqual(result.Screw, [10, 3, 10]);
  assert.deepEqual(result.Bearing, [2, 1, 4]);
  // Planning the three units transfers their direct components to the
  // plan. Lower-level demand stays the same until more material arrives.
  state.plannedOrders = [
    {
      id: "a1-plan",
      stockId: "A1",
      buildReason: "stock",
      quantity: 3,
      recordType: "plannedWorkOrder",
      materials: Object.keys(bom).map((stockId) => ({ stockId, required: 3 })),
    },
  ];
  result = await read();
  assert.deepEqual(result.A1, [4, 0, 0]);
  assert.deepEqual(result.A1a, [0, 1, 1]);
  assert.deepEqual(result.Screw, [10, 3, 10]);
  assert.deepEqual(result.Bearing, [2, 1, 4]);
  state.plannedOrders = [];
  state.orders = [
    { status: "ordered", lines: [{ stockId: "A1c", quantity: 2 }] },
  ];
  assert.deepEqual((await read()).Screw, [6, 0, 0]);
  assert.deepEqual((await read({ purchasing: false })).Screw, [10, 3, 10]);
  state.orders = [];
  sale.quantity = 6;
  ok(
    await f.call("/occurrences/" + record.A1.occurrenceId, "PATCH", {
      build: { quantity: 5 },
    }),
  );
  result = await read();
  assert.deepEqual(
    [result.A1, result.A1a, result.A1b, result.A1c],
    [
      [5, 9, 9],
      [9, 7, 7],
      [9, 2, 2],
      [9, 9, 9],
    ],
  );
  assert.deepEqual(result.Screw, [50, 43, 50]);
  assert.deepEqual(result.Bearing, [14, 13, 16]);
  items.find((i) => i.id === "A1a").orderMultiple = 4;
  result = await read();
  assert.deepEqual(result.A1a, [9, 7, 8]);
  assert.deepEqual(result.Bearing, [16, 15, 16]);
  assert.deepEqual(result.Screw, [54, 47, 50]);
  // Closing the original project removes its five pieces. A new customer
  // order still requires a production run using the same component ratios.
  ok(
    await f.call("/occurrences/" + record.A1.occurrenceId, "PATCH", {
      build: { quantity: 5, build_status: "complete" },
    }),
  );
  result = await read();
  assert.deepEqual(result.A1, [0, 4, 4]);
  assert.deepEqual(result.A1a, [4, 2, 4]);
  assert.deepEqual(result.Bearing, [8, 7, 8]);
  assert.deepEqual(result.Screw, [24, 17, 20]);
  sale.quantity = 2;
  assert.equal((await read()).Screw, undefined);
});
