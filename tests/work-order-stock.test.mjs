import { test } from "node:test";
import assert from "node:assert/strict";
import { stockPosition, buildStockTotals } from "../assets/work-order-stock.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  resolveProductionStock,
  validateReorderSettings,
} from "../functions/api/inventory-source.js";
import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { TestD1 } from "./helpers/d1.mjs";

function stock() {
  return {
    id: "stock",
    name: "Plate",
    projectId: "project",
    itemId: "part",
    productId: "",
    unit: "pcs",
    onHand: 8,
    minStock: 10,
    reorderQty: 25,
    committed: 0,
    made: true,
    sku: "P1001-NR100",
  };
}

test("one replenishment need accounts for overlapping orders, actual output and committed demand", () => {
  const item = stock(),
    state = { workOrders: [] };
  const position = () => stockPosition(state, item);
  assert.deepEqual(position(), {
    inProduction: 0,
    projected: 8,
    needsReorder: true,
  });
  state.workOrders.push({ stockId: item.id, quantity: 25 });
  assert.deepEqual(position(), {
    inProduction: 25,
    projected: 33,
    needsReorder: false,
  });
  item.committed = 23;
  assert.equal(position().needsReorder, true);
  state.workOrders.push(
    { stockId: item.id, quantity: 25 },
    { stockId: "other", quantity: 40 },
  );
  assert.deepEqual(position(), {
    inProduction: 50,
    projected: 35,
    needsReorder: false,
  });
  state.workOrders[0].completedAt = "today";
  item.onHand += 22;
  assert.deepEqual(position(), {
    inProduction: 25,
    projected: 32,
    needsReorder: false,
  });
  state.workOrders[1].cancelledAt = "today";
  assert.deepEqual(position(), {
    inProduction: 0,
    projected: 7,
    needsReorder: true,
  });
  for (const extra of [
    { archived: true },
    { made: false },
    { reorderQty: 0 },
    { itemId: "" },
  ]) {
    assert.equal(
      stockPosition(state, { ...item, ...extra }).needsReorder,
      false,
    );
  }
});

test("only outstanding finished stock counts, including partial POs and exact decimal reorder points", () => {
  const line = { stockId: "stock", quantity: 0.3, received: 0.1 };
  const state = {
    orders: [
      { status: "draft", lines: [line] },
      { status: "cancelled", lines: [line] },
      {
        status: "partial",
        lines: [
          line,
          { ...line, workOrderId: "wo" },
          { ...line, opId: "raw" },
          { ...line, service: true },
          { ...line, stockId: "other" },
        ],
      },
      { status: "ordered", lines: [{ ...line, quantity: 0.4, received: 0 }] },
    ],
  };
  const item = { ...stock(), onHand: 0.1, unit: "m", minStock: 0.7 };
  const position = stockPosition(state, item, buildStockTotals(state));
  assert.deepEqual(position, {
    inProduction: 0,
    projected: 0.7,
    needsReorder: true,
  });
  assert.equal(
    stockPosition(state, { ...item, minStock: 0.6999 }).needsReorder,
    false,
  );
});

test("production quantities validate before posting and an active order protects its stock record", () => {
  const state = { items: [], movements: [], orders: [], workOrders: [] };
  const { id, onHand, ...data } = stock();
  const run = (cmd) =>
    applyInventory(state, cmd, { actorName: "Owner" }, "today");
  const save = (entry) => run({ action: "saveItem", item: entry });
  for (const extra of [
    { reorderQty: 0.2 },
    { committed: 0.9 },
    { committed: -1 },
    { reorderQty: -4 },
    { reorderQty: 1e10 },
    { committed: "2" },
    { made: false },
  ])
    assert.throws(() => save({ ...data, ...extra }), { status: 400 });
  assert.equal(state.items.length, 0);
  const { itemId } = save({ ...data, committed: 4 });
  const [item] = state.items;
  assert.equal(item.reorderQty, 25);
  assert.equal(item.committed, 4);
  save({ id: itemId, name: "Plate 2", unit: item.unit });
  assert.equal(item.reorderQty, 25);
  assert.equal(item.committed, 4);
  state.workOrders.push({ stockId: itemId, quantity: 12 });
  assert.throws(() => save({ ...item, unit: "ft", made: true }), /work orders/);
  assert.throws(() => run({ action: "archiveItem", itemId }), /work orders/);
  state.workOrders[0].cancelledAt = "today";
  run({ action: "archiveItem", itemId });
  assert.equal(item.archived, true);
});

test("only active made parts and assemblies in this owner's project offer production planning", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  await initializeProjectEngine(db);
  db.sqlite.exec(`
 INSERT INTO engine_projects(id,owner_id,name,revision,created_at)
 VALUES('project','owner','Test','rev','today');
 INSERT INTO engine_items(id,project_id,name,part_number,kind,source,fields,created_at,is_assembly) VALUES
 ('parent','project','Assembly','NR099','part','custom','{}','today',1),
 ('part','project','Plate','NR100','part','custom','{"supply":"made"}','today',0),
 ('bought','project','Bolt','NR101','part','custom','{"supply":"purchased"}','today',0);
 INSERT INTO engine_occurrences(id,project_id,item_id,parent_id) VALUES
 ('top','project','parent',NULL),('child','project','part','top'),('bolt','project','bought',NULL);
 `);
  const saved = stock(),
    purchased = { ...stock(), id: "bolt", itemId: "bought" };
  const data = {
    items: [
      saved,
      purchased,
      { ...stock(), itemId: "parent" },
      { ...stock(), unit: "m" },
    ],
  };
  const source = { ...stock() };
  await resolveProductionStock(db, "owner", data, source);
  assert.equal(source.made, true);
  assert.equal(source.productionOccurrenceId, "child");
  assert.deepEqual(
    data.items.map((item) => item.made),
    [true, false, true, false],
  );
  const forged = { ...purchased, made: true };
  await validateReorderSettings(db, "owner", data, forged);
  assert.equal(forged.made, false);
  await resolveProductionStock(db, "other", data);
  assert.equal(saved.made, false);
  db.sqlite.exec(
    "UPDATE engine_occurrences SET removed_at='gone' WHERE id='top'",
  );
  await resolveProductionStock(db, "owner", data);
  assert.equal(saved.made, false);
});
