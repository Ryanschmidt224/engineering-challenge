import { legacyStock } from "./helpers/legacy-stock.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { applyInventory } from "../functions/api/inventory-model.js";
import { commitInventory } from "../functions/api/inventory-store.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import {
  readWebsiteSettings,
  websiteSettingsResponse,
} from "../functions/api/website-settings.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";

async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const directory = async () => {
    const response = await handleProjectWorkspace(
      new Request(engineOrigin + "/api/project-engine/library"),
      f.env,
      f.owner,
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const entry = async (part) =>
    (await directory()).items.find(
      (item) => item.projectId === f.projectId && item.itemId === part.itemId,
    );
  const team = {
    actorName: "Owner",
    people: [{ id: "buyer", name: "Buyer" }],
    vendors: [{ id: "vendor", name: "Vendor" }],
  };
  const stock = (ownerId = f.owner.id) => {
    let expectedRevision = "empty-v1";
    const change = async (command) => {
      const result = await commitInventory(
        f.db,
        { ownerId, userId: ownerId, admin: true },
        { ...command, operationId: crypto.randomUUID(), expectedRevision },
        (state, action, now) => applyInventory(state, action, team, now),
      );
      expectedRevision = result.revision;
      return result;
    };
    const save = (initialQuantity, ref) =>
      change({
        action: "saveItem",
        item: { name: "Inventory", unit: "pcs", initialQuantity, ...ref },
      });
    return { save, change };
  };
  return { ...f, directory, entry, stock, ...stock() };
}
const identity = (project, part) => ({
  projectId: project.projectId,
  itemId: part.itemId,
});
const reuse = (project, part, build) => ({
  sourceProjectId: project.projectId,
  sourceItemId: part.itemId,
  sourceOccurrenceId: part.occurrenceId,
  build,
});

test("Items returns only owner stock on hand, combining each native and linked balance once per unit", async (t) => {
  const f = await setup(t);
  const assembly = await f.add("Frame", { assembly: true, quantity: 5 });
  const spool = await f.add("Cable", {
    parent: assembly.occurrenceId,
    quantity: 8,
  });
  const target = await destination(f);
  const pinned = ok(await target.use(reuse(f, spool, { quantity: 18 })));
  ok(await target.use(reuse(f, spool, { quantity: 25 })));
  ok(await target.use(reuse(f, spool, { quantity: 1, unit: "m" })));
  ok(
    await f.call(
      "/library-items",
      "POST",
      reuse(f, spool, { quantity: 5, unit: "m" }),
    ),
  );
  const native = identity(f, spool),
    linked = identity(target, pinned);
  const stock = await f.save(4, {
    ...native,
    made: true,
    committed: 3,
    notes: "Private stock note",
    unitCents: 123,
  });
  legacyStock(f, { ...linked, unit: "PCS" }, 6);
  await f.save(0.1, { ...native, unit: "m" });
  legacyStock(f, { ...linked, unit: "m" }, 0.2);
  await f.stock("another owner").save(83, native);
  await f.save(76, { name: "Cable", sku: (await f.entry(spool)).part_number });
  const order = await f.change({
    action: "saveOrder",
    order: {
      vendorId: "vendor",
      buyerId: "buyer",
      lines: [{ stockId: stock.itemId, quantity: 44, unitCents: 100 }],
    },
  });
  await f.change({ action: "place", orderId: order.orderId });
  const row = await f.entry(spool);
  assert.equal(row.uses.length, 5);
  assert.equal(new Set(row.stockIds).size, 4);
  assert.ok(row.stockIds.includes(stock.itemId));
  assert.deepEqual(
    row.stock.sort((a, b) => a.unit.localeCompare(b.unit)),
    [
      { quantity: 0.3, unit: "m" },
      { quantity: 10, unit: "pcs" },
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(row),
    /Private stock note|unitCents|onOrder|committed|projected/,
  );
  await f.change({
    action: "adjust",
    itemId: stock.itemId,
    delta: -1,
    reason: "Issue",
  });
  assert.equal(
    (await f.entry(spool)).stock.find((s) => s.unit === "pcs").quantity,
    9,
  );
  const state = ok(await f.call("/state"));
  assert.equal(
    state.libraryItems.some((item) => "stock" in item),
    false,
  );
});

test("a Workshop product uses one stock balance across repeated pins and changes with its original selection", async (t) => {
  const f = await setup(t);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES('rings','Rings');
    INSERT INTO workshop_products(id,family_id,name,mpn) VALUES ('a','rings','Short','A'),('b','rings','Tall','B');`);
  const selection = {
    familyId: "rings",
    productId: "a",
    expectedFamilyRevision: 1,
    expectedProductRevision: 1,
  };
  const ring = ok(await f.call("/workshop-items", "POST", { selection }));
  const target = await destination(f);
  const pin = ok(await target.use(reuse(f, ring, { quantity: 2 })));
  ok(await target.use(reuse(f, ring, { quantity: 3 })));
  await f.save(12, { ...identity(target, pin), productId: "a" });
  await f.save(7, { productId: "b" });
  await f.stock("another owner").save(55, { productId: "a" });
  const unused = (await f.directory()).items.find(
    (row) => row.productId === "b",
  );
  assert.equal(unused.projectId, null);
  assert.deepEqual(unused.uses, []);
  assert.deepEqual(unused.stock, [{ quantity: 7, unit: "pcs" }]);
  assert.deepEqual((await f.entry(ring)).stock, [
    { quantity: 12, unit: "pcs" },
  ]);
  ok(
    await f.call("/items/" + ring.itemId + "/selection", "POST", {
      selection: { ...selection, productId: "b" },
      occurrenceId: ring.occurrenceId,
      entryDetails: { whatChanged: "Use the taller ring" },
    }),
  );
  const changed = await f.entry(ring);
  assert.deepEqual(changed.stock, [{ quantity: 7, unit: "pcs" }]);
  assert.equal("product_id" in changed, false);
  const pinned = (await f.directory()).items.find(
    (row) => row.productId === "a",
  );
  assert.equal(pinned.projectId, null);
  assert.deepEqual(pinned.stock, [{ quantity: 12, unit: "pcs" }]);
  assert.deepEqual(pinned.uses.map((use) => use.quantity).sort(), [2, 3]);
});

test("linking and unlisting a native part retains owner stock from the original, its pins and the product without multiplying it", async (t) => {
  const f = await setup(t);
  const part = await f.add("Clamp");
  const target = await destination(f);
  const pin = ok(await target.use(reuse(f, part, { quantity: 2 })));
  ok(await target.use(reuse(f, part, { quantity: 3 })));
  await f.save(3, identity(f, part));
  legacyStock(f, identity(target, pin), 8);
  assert.deepEqual((await f.entry(part)).stock, [
    { quantity: 11, unit: "pcs" },
  ]);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('clamps','Clamps');
    INSERT INTO workshop_products(id,family_id,name) VALUES ('clamp','clamps','Clamp');`);
  await f.save(4, { ...identity(f, part), productId: "clamp" });
  await f.stock("another owner").save(20, { productId: "clamp" });
  f.db.sqlite
    .prepare(
      "UPDATE workshop_products SET library_project_id=?, library_item_id=? WHERE id='clamp'",
    )
    .run(f.projectId, part.itemId);
  const listed = await f.entry(part);
  assert.equal(listed.uses.length, 3);
  assert.deepEqual(listed.stock, [{ quantity: 15, unit: "pcs" }]);
  f.db.sqlite.exec(
    "UPDATE workshop_products SET listed=0,revision=2 WHERE id='clamp'",
  );
  const unlisted = await f.entry(part);
  assert.equal(unlisted.workshopListed, false);
  assert.deepEqual(unlisted.stock, listed.stock);
});

test("inventory visibility, absent ledgers and stock archives distinguish untracked items from a tracked zero", async (t) => {
  const f = await setup(t);
  const tool = await f.add("Gauge", { is_tool: true, quantity: 3 });
  assert.equal((await f.directory()).inventoryVisible, true);
  assert.equal("stock" in (await f.entry(tool)), false);
  assert.equal(
    await f.db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='inventory_records'")
      .first(),
    null,
  );
  const empty = await f.save(0, identity(f, tool));
  assert.deepEqual((await f.entry(tool)).stock, [{ quantity: 0, unit: "pcs" }]);
  const settings = async (showInventory) => {
    const current = await readWebsiteSettings(f.db);
    await websiteSettingsResponse(f.db, {
      expectedRevision: current.revision,
      value: { ...current, showInventory, showPurchasing: false },
    });
  };
  await settings(false);
  assert.equal((await f.directory()).inventoryVisible, false);
  assert.equal("stock" in (await f.entry(tool)), false);
  await settings(true);
  assert.deepEqual((await f.entry(tool)).stock, [{ quantity: 0, unit: "pcs" }]);
  await f.change({ action: "archiveItem", itemId: empty.itemId });
  assert.equal("stock" in (await f.entry(tool)), false);
});
