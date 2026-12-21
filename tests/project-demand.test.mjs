import assert from "node:assert/strict";
import { test } from "node:test";
import { stockProduct } from "../assets/inventory-client.js";
import { loadInventory } from "../functions/api/inventory-store.js";
import { changeMembership } from "../functions/api/workshop-membership.js";
import { createStandalone } from "../functions/api/item-library.js";
import { projectDemand } from "../functions/api/project-demand.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { TestD1 } from "./helpers/d1.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture } from "./helpers/project-engine.mjs";

async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  return {
    ...f,
    read: () => projectDemand(f.db, f.owner.id),
    set: async (part, build) =>
      ok(await f.call("/occurrences/" + part.occurrenceId, "PATCH", { build })),
  };
}

test("inventory reads leave a fresh or outdated project database untouched", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  db.sqlite.exec("PRAGMA query_only=ON");
  assert.deepEqual(await projectDemand(db, "owner"), []);
  db.sqlite.exec(
    "PRAGMA query_only=OFF; CREATE TABLE project_engine_migrations (version INTEGER); INSERT INTO project_engine_migrations VALUES (1); PRAGMA query_only=ON",
  );
  assert.deepEqual(await projectDemand(db, "owner"), []);
});

test("open material demand multiplies assembly quantities and prunes completed, removed or zero branches", async (t) => {
  const { add, call, read, set, projectId, db } = await setup(t);
  const top = await add("Frame", { assembly: true, quantity: 2 });
  const sub = await add("Slide", {
    assembly: true,
    parent: top.occurrenceId,
    quantity: 3,
  });
  const part = await add("Rod", { parent: sub.occurrenceId, quantity: 4 });
  await set(top, { quantity: 2, unit: "sets", hidden: true });
  await set(part, { quantity: 0.375, unit: "m", build_status: "in_progress" });
  const placements = async (build) =>
    ok(await call("/items/" + part.itemId + "/placements", "POST", { build }));
  const spare = await placements({ quantity: 2, build_status: "ordered" });
  await placements({ quantity: 8, build_status: "complete" });
  await add("Tool", { is_tool: true });
  await add("Drawing", { kind: "document" });
  await add("Software", { kind: "code" });
  const { partId } = ok(await call("/state")).libraryItems.find(
    (row) => row.itemId === part.itemId,
  );
  const rod = {
    projectId,
    projectName: "Mixed assembly",
    projectNumber: "P1001",
    itemId: part.itemId,
    partId,
    productId: "",
    sku: "MX100",
    name: "Rod",
    made: true,
  };
  const outside = {
    ...rod,
    occurrenceId: spare.occurrenceId,
    unit: "pcs",
    quantity: 2,
  };
  assert.deepEqual(await read(), [
    { ...rod, occurrenceId: part.occurrenceId, unit: "m", quantity: 2.25 },
    outside,
  ]);
  await set(sub, { quantity: 3, build_status: "complete" });
  assert.deepEqual(await read(), [outside]);
  await set(sub, { quantity: 0 });
  assert.deepEqual(await read(), [outside]);
  await set(sub, { quantity: 3 });
  // Older archives can have a visible child under a removed parent.
  db.sqlite
    .prepare("UPDATE engine_occurrences SET removed_at='closed' WHERE id=?")
    .run(top.occurrenceId);
  assert.deepEqual(await read(), [outside]);
});

test("one original can have independent project demand after its own placements or project close", async (t) => {
  const f = await setup(t);
  const part = await f.add("Shim", {
    quantity: 2,
    fields: { supply: "purchased" },
  });
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      build: { quantity: 5 },
    }),
  );
  const [native, shared] = await f.read();
  assert.equal(native.made, false);
  assert.equal(shared.partId, native.partId);
  assert.equal(shared.itemId, pin.itemId);
  assert.equal(shared.occurrenceId, pin.occurrenceId);
  assert.equal(shared.projectNumber, "P1002");
  assert.equal(shared.quantity, 5);
  assert.equal(shared.made, false);
  ok(await f.call("/archive", "POST", { archived: true }));
  assert.deepEqual(await f.read(), [shared]);
  ok(await f.call("/archive", "POST", { archived: false }));
  assert.deepEqual(await f.read(), [native, shared]);
  ok(await f.call("/occurrences/" + part.occurrenceId + "/archive", "POST"));
  assert.deepEqual(await f.read(), [shared]);
});

test("standalone placeholders, restoring projects, deletions and other owners never contribute", async (t) => {
  const f = await setup(t);
  const standalone = await createStandalone(f.db, f.owner.id, {
    operationId: crypto.randomUUID(),
    expectedRevision: null,
    details: { name: "Washer" },
  });
  assert.deepEqual(await f.read(), []);
  const pinned = ok(
    await f.call("/library-items", "POST", {
      sourceProjectId: standalone.projectId,
      sourceItemId: standalone.itemId,
      build: { quantity: 12 },
    }),
  );
  const other = await destination(f, { id: "different-owner" });
  ok(await other.call("/items", "POST", { details: { name: "Other part" } }));
  const [item] = await f.read();
  assert.equal(item.itemId, pinned.itemId);
  assert.equal(item.quantity, 12);
  f.db.sqlite
    .prepare("UPDATE engine_projects SET restore_job_id='pending' WHERE id=?")
    .run(f.projectId);
  assert.deepEqual(await f.read(), []);
  f.db.sqlite
    .prepare("UPDATE engine_projects SET restore_job_id=NULL WHERE id=?")
    .run(f.projectId);
  f.db.sqlite
    .prepare(
      `INSERT INTO engine_project_deletions(id,project_id,actor_id,expected_revision,request_hash,created_at)
    VALUES ('deletion',?,?,'revision',?,'now')`,
    )
    .run(f.projectId, f.owner.id, "0".repeat(64));
  f.db.sqlite.exec("PRAGMA query_only=ON");
  assert.deepEqual(await f.read(), []);
  assert.deepEqual(
    (await projectDemand(f.db, "different-owner")).map((row) => row.name),
    ["Other part"],
  );
});

test("each project keeps its selected Workshop product and generic needs have no suggested source", async (t) => {
  const f = await setup(t);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('fasteners','Fasteners');
    INSERT INTO workshop_products(id,family_id,name,part_source) VALUES
      ('pin-a','fasteners','Pin A','made'),('pin-b','fasteners','Pin B','purchased');
  `);
  const select = (productId) => ({
    familyId: "fasteners",
    productId,
    expectedFamilyRevision: 1,
    expectedProductRevision: productId ? 1 : null,
  });
  const part = ok(
    await f.call("/workshop-items", "POST", { selection: select("pin-a") }),
  );
  const generic = ok(
    await f.call("/workshop-items", "POST", { selection: select(null) }),
  );
  const other = await destination(f);
  const pin = ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      build: { quantity: 3 },
    }),
  );
  ok(
    await f.call("/items/" + part.itemId + "/selection", "POST", {
      occurrenceId: part.occurrenceId,
      selection: select("pin-b"),
      entryDetails: {
        whatChanged: "Use the alternate pin",
        whyChanged: "Availability",
      },
    }),
  );
  f.db.sqlite.exec("PRAGMA query_only=ON");
  const rows = await f.read();
  assert.deepEqual(
    rows.map((row) => [row.itemId, row.productId, row.made]),
    [
      [part.itemId, "pin-b", false],
      [generic.itemId, "", null],
      [pin.itemId, "pin-a", true],
    ],
  );
  assert.equal(rows[0].partId, rows[2].partId);
});

test("an owner with projects still awaiting the release migration sees an actionable message instead of zero demand", async (t) => {
  const f = await setup(t);
  await f.add("Bushing");
  f.db.sqlite.exec(
    "DELETE FROM project_engine_migrations WHERE version=22; PRAGMA query_only=ON",
  );
  await assert.rejects(f.read(), { status: 409, message: /Open Projects/ });
  assert.deepEqual(await projectDemand(f.db, "different-owner"), []);
});

test("the first plan shares Workshop aliases before inventory has a ledger", async (t) => {
  const f = await setup(t);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(
    "INSERT INTO workshop_families(id,name) VALUES ('rivets','Rivets')",
  );
  const native = await f.add("Rivet", {
    quantity: 2,
    fields: { supply: "purchased" },
  });
  const other = await destination(f);
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: native.itemId,
      build: { quantity: 3 },
    }),
  );
  const { productId } = await changeMembership(f.db, f.owner.id, {
    projectId: f.projectId,
    itemId: native.itemId,
    expectedRevision: f.revision(),
    operationId: crypto.randomUUID(),
    workshop: { familyId: "rivets", expectedFamilyRevision: 1 },
  });
  ok(
    await other.call("/workshop-items", "POST", {
      selection: {
        familyId: "rivets",
        productId,
        expectedFamilyRevision: 1,
        expectedProductRevision: 1,
      },
      build: { quantity: 4 },
    }),
  );
  f.db.sqlite.exec("PRAGMA query_only=ON");
  const state = await loadInventory(f.db, f.owner.id);
  assert.equal(state.revision, "empty-v1");
  assert.equal(state.stockAliases, undefined);
  const needs = await projectDemand(f.db, f.owner.id, state);
  assert.deepEqual(
    needs.map((row) => stockProduct(row, state.stockAliases)),
    [productId, productId, productId],
  );
  assert.equal(
    needs.reduce((total, row) => total + row.quantity, 0),
    9,
  );
  assert.equal(needs.filter((row) => row.productId).length, 1);
  const foreign = await loadInventory(f.db, "different-owner");
  assert.deepEqual(await projectDemand(f.db, "different-owner", foreign), []);
  assert.equal(foreign.stockAliases, undefined);
});
