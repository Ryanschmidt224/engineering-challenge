import { test } from "node:test";
import assert from "node:assert/strict";
import { TestD1 } from "./helpers/d1.mjs";
import { resetInventory } from "../functions/api/production-reset-inventory.js";

const allowed = async (db, { guard, values }) =>
  (
    await db
      .prepare("SELECT (" + guard + ") AS ok")
      .bind(...values)
      .first()
  ).ok;

test("Inventory reset previews an owner ledger, guards replies and edits and preserves PO numbering", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  db.sqlite.exec(`
    CREATE TABLE inventory_heads(owner_id TEXT PRIMARY KEY, revision TEXT, next_number INTEGER);
    CREATE TABLE inventory_records(owner_id TEXT, kind TEXT);
    CREATE TABLE inventory_commands(owner_id TEXT);
    CREATE TABLE inventory_routes(owner_id TEXT, kind TEXT, payload TEXT);
    CREATE TABLE vendor_portals(owner_id TEXT, order_id TEXT, revision TEXT);
    CREATE TABLE vendor_portal_operations(owner_id TEXT);
    INSERT INTO inventory_heads VALUES ('one','a',1027),('other','b',1051);
    INSERT INTO inventory_records SELECT owner_id,value FROM inventory_heads,json_each('["items","orders","movements"]');
    INSERT INTO inventory_commands SELECT owner_id FROM inventory_heads;
    INSERT INTO inventory_routes SELECT owner_id,'templates','{}' FROM inventory_heads;
    INSERT INTO inventory_routes SELECT owner_id,'batches',json_object('recordType',value) FROM inventory_heads,
      json_each('[null,"workOrder","manufacturingOwner","customerOrder","reorderMaterial","replenishment"]');
    INSERT INTO vendor_portals SELECT owner_id,'po','initial' FROM inventory_heads;
    INSERT INTO vendor_portal_operations SELECT owner_id FROM inventory_heads;
  `);
  const plan = await resetInventory(db, "one");
  assert.deepEqual(plan.counts, {
    stockItems: 1,
    movements: 1,
    purchaseOrders: 1,
    routeTemplates: 1,
    batches: 1,
    workOrders: 1,
    customerOrders: 1,
    manufacturingOwners: 1,
    reorderMaterials: 1,
    replenishment: 1,
    inventoryCommands: 1,
    vendorPortals: 1,
    vendorPortalOperations: 1,
  });
  const other = await resetInventory(db, "other");
  assert.equal(await allowed(db, plan), 1);
  db.sqlite.exec(
    "UPDATE vendor_portals SET revision='reply' WHERE owner_id='one'",
  );
  assert.equal(await allowed(db, plan), 0);
  const refreshed = await resetInventory(db, "one");
  db.sqlite.exec(
    "UPDATE inventory_heads SET revision='edited' WHERE owner_id='one'",
  );
  assert.equal(await allowed(db, refreshed), 0);
  const current = await resetInventory(db, "one");
  assert.deepEqual(current.counts, plan.counts);
  await db.batch(
    current.statements.map(([sql, ...args]) =>
      db.prepare(sql + " AND 1").bind(...args),
    ),
  );
  assert.equal(await allowed(db, current), 0);
  assert.equal(await allowed(db, other), 1);
  assert.deepEqual((await resetInventory(db, "other")).counts, other.counts);
  assert.ok(
    Object.values((await resetInventory(db, "one")).counts).every(
      (n) => n === 0,
    ),
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT next_number FROM inventory_heads WHERE owner_id='one'")
      .get().next_number,
    1027,
  );
});

test("Inventory reset does not install optional tables or overwrite first use", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  const empty = await resetInventory(db, "one");
  assert.deepEqual(empty.statements, []);
  assert.equal(await allowed(db, empty), 1);
  db.sqlite.exec(
    "CREATE TABLE inventory_heads(owner_id TEXT PRIMARY KEY,revision TEXT,next_number INTEGER)",
  );
  assert.equal(await allowed(db, empty), 0);
  const setup = await resetInventory(db, "one");
  assert.equal(await allowed(db, setup), 1);
  db.sqlite.exec("INSERT INTO inventory_heads VALUES('one','first',1001)");
  assert.equal(await allowed(db, setup), 0);
});
