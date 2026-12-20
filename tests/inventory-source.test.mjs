import { test } from "node:test";
import assert from "node:assert/strict";
import { inventorySource } from "../functions/api/inventory-source.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { engineFixture } from "./helpers/project-engine.mjs";
import { TestD1 } from "./helpers/d1.mjs";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const lookup = (itemId, extra = {}) =>
    inventorySource(f.db, f.owner.id, {
      projectId: f.projectId,
      itemId,
      ...extra,
    });
  return { ...f, lookup };
}

async function catalog(db) {
  await initializeWorkshop(db);
  db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('fasteners','Fasteners'),('other','Other');
    INSERT INTO workshop_products(id,family_id,name,mpn) VALUES
      ('bolt','fasteners','M8 bolt','B-8'),
      ('nut','fasteners','M8 nut','');
  `);
}

const keyFor = (db, projectId, itemId) =>
  db.sqlite
    .prepare(
      "SELECT part_id FROM engine_part_keys WHERE project_id=? AND item_id=?",
    )
    .get(projectId, itemId).part_id;

const missing = { status: 404, message: "Inventory source not found." };

test("empty and malformed source lookups do not bootstrap either database", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  db.sqlite.exec("PRAGMA query_only=ON");
  const query = (input) => inventorySource(db, "owner", input);
  await assert.rejects(query({ projectId: "p", itemId: "i" }), missing);
  await assert.rejects(query({ productId: "bolt" }), missing);
  for (const value of [
    null,
    {},
    { projectId: "p" },
    { itemId: "i", productId: "bolt" },
    { productId: [] },
    { productId: "bolt", unit: "pcs\0" },
    { productId: "bolt", unit: "x".repeat(41) },
  ])
    await assert.rejects(query(value), { status: 400 });
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master").first()).n,
    0,
  );
});

test("BOM prefill counts all active nested placements of the exact unit and scopes the part number", async (t) => {
  const { db, add, call, projectId, lookup } = await fixture(t);
  const top = await add("Frame", { assembly: true, quantity: 2 });
  const sub = await add("Arm", {
    assembly: true,
    quantity: 3,
    parent: top.occurrenceId,
  });
  const part = await add("Spacer", { quantity: 4, parent: sub.occurrenceId });
  for (const build of [
    { quantity: 1 },
    { quantity: 0.25, unit: "m" },
    { quantity: 0, unit: "kg" },
  ]) {
    const placement = await call(
      "/items/" + part.itemId + "/placements",
      "POST",
      { build },
    );
    assert.equal(placement.status, 200, JSON.stringify(placement.result));
  }
  assert.deepEqual(await lookup(part.itemId), {
    sku: "P1001-MX100",
    name: "Spacer",
    unit: "pcs",
    productId: "",
    projectId,
    itemId: part.itemId,
    partId: keyFor(db, projectId, part.itemId),
    quantity: 25,
  });
  assert.equal((await lookup(sub.itemId)).quantity, 6);
  assert.equal((await lookup(part.itemId, { unit: "m" })).quantity, 0.25);
  assert.equal((await lookup(part.itemId, { unit: "kg" })).quantity, 0);
  await assert.rejects(lookup(part.itemId, { unit: "M" }), missing);
  await assert.rejects(lookup(part.itemId, { productId: "bolt" }), missing);

  // Even an unmarked child below a removed parent must not count.
  db.sqlite
    .prepare("UPDATE engine_occurrences SET removed_at='removed' WHERE id=?")
    .run(top.occurrenceId);
  assert.equal((await lookup(part.itemId)).quantity, 1);
  await assert.rejects(lookup(sub.itemId), missing);
  db.sqlite
    .prepare(
      "UPDATE engine_occurrences SET removed_at='removed' WHERE item_id=? AND unit='pcs'",
    )
    .run(part.itemId);
  await assert.rejects(lookup(part.itemId), missing);
});

test("tools can be linked, documents and non-owner or unavailable projects cannot", async (t) => {
  const { db, projectId, add, lookup, owner } = await fixture(t);
  const { itemId } = await add("Gauge", { is_tool: true, quantity: 2 });
  assert.equal((await lookup(itemId)).quantity, 2);
  const drawing = await add("Drawing", { kind: "document" });
  await assert.rejects(lookup(drawing.itemId), missing);
  await assert.rejects(
    inventorySource(db, "foreign", { projectId, itemId }),
    missing,
  );
  await assert.rejects(
    lookup(itemId, { projectId: crypto.randomUUID() }),
    missing,
  );
  await assert.rejects(lookup(crypto.randomUUID()), missing);
  db.sqlite
    .prepare("UPDATE engine_projects SET restore_job_id='pending' WHERE id=?")
    .run(projectId);
  await assert.rejects(lookup(itemId), missing);
  db.sqlite
    .prepare("UPDATE engine_projects SET restore_job_id=NULL WHERE id=?")
    .run(projectId);
  db.sqlite
    .prepare(
      `INSERT INTO engine_project_deletions
    (id,project_id,actor_id,expected_revision,request_hash,created_at)
    VALUES ('deletion',?,?,'revision',?,'now')`,
    )
    .run(projectId, owner.id, "0".repeat(64));
  await assert.rejects(lookup(itemId), missing);
});

test("Workshop-only sources need an active product and family, not a project schema", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  await catalog(db);
  const query = (productId, unit) =>
    inventorySource(db, "owner", { productId, unit });
  assert.deepEqual(await query("bolt"), {
    sku: "B-8",
    name: "M8 bolt",
    unit: "pcs",
    productId: "bolt",
    projectId: "",
    itemId: "",
    quantity: 1,
  });
  assert.deepEqual(await query("nut", "box"), {
    sku: "",
    name: "M8 nut",
    unit: "box",
    productId: "nut",
    projectId: "",
    itemId: "",
    quantity: 1,
  });
  await assert.rejects(query("missing"), missing);
  db.sqlite.exec("UPDATE workshop_products SET archived=1 WHERE id='nut'");
  await assert.rejects(query("nut"), missing);
  db.sqlite.exec(
    "UPDATE workshop_families SET archived=1 WHERE id='fasteners'",
  );
  await assert.rejects(query("bolt"), missing);
});

test("linked projects recover the selected Workshop product and reject substitution, missing or stale links", async (t) => {
  const { db, projectId, call, lookup } = await fixture(t);
  await catalog(db);
  const selection = {
    familyId: "fasteners",
    productId: "bolt",
    expectedFamilyRevision: 1,
    expectedProductRevision: 1,
  };
  const result = await call("/workshop-items", "POST", {
    name: "Mounting hardware",
    selection,
    build: { quantity: 6 },
  });
  assert.equal(result.status, 200, JSON.stringify(result.result));
  const { itemId } = result.result;
  const expected = {
    sku: "B-8",
    name: "Mounting hardware",
    unit: "pcs",
    productId: "bolt",
    projectId,
    itemId,
    partId: keyFor(db, projectId, itemId),
    quantity: 6,
  };
  db.sqlite.exec("PRAGMA query_only=ON");
  assert.deepEqual(await lookup(itemId), expected);
  assert.deepEqual(await lookup(itemId, { productId: "bolt" }), expected);
  await assert.rejects(lookup(itemId, { productId: "nut" }), missing);
  await assert.rejects(
    inventorySource(db, "foreign", { projectId, itemId, productId: "bolt" }),
    missing,
  );
  db.sqlite.exec("PRAGMA query_only=OFF");
  db.sqlite.exec("UPDATE workshop_products SET archived=1 WHERE id='bolt'");
  await assert.rejects(lookup(itemId), missing);
  db.sqlite.exec(
    "UPDATE workshop_products SET archived=0 WHERE id='bolt'; UPDATE engine_selections SET family_id='other'",
  );
  await assert.rejects(lookup(itemId), missing);
  db.sqlite.exec(
    "UPDATE engine_selections SET family_id='fasteners'; UPDATE workshop_families SET archived=1 WHERE id='fasteners'",
  );
  await assert.rejects(lookup(itemId), missing);
});

test("a family-only selection keeps a project SKU and cannot silently acquire a product", async (t) => {
  const { db, call, lookup } = await fixture(t);
  await catalog(db);
  const result = await call("/workshop-items", "POST", {
    name: "Custom bolt",
    selection: {
      familyId: "fasteners",
      productId: null,
      expectedFamilyRevision: 1,
      expectedProductRevision: null,
    },
  });
  assert.equal(result.status, 200, JSON.stringify(result.result));
  const { itemId } = result.result;
  const source = await lookup(itemId);
  assert.equal(source.sku, "P1001-MX100");
  assert.equal(source.productId, "");
  await assert.rejects(lookup(itemId, { productId: "bolt" }), missing);
  db.sqlite.exec(
    "UPDATE workshop_families SET archived=1 WHERE id='fasteners'",
  );
  await assert.rejects(lookup(itemId), missing);
});
