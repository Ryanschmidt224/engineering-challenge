import { changeProductionSettings } from "../functions/api/replenishment.js";
import { legacyStock } from "./helpers/legacy-stock.mjs";
import { catalogDeletePreview } from "../functions/api/catalog-unused-delete.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  matchStock,
  stockForDisplay,
  stockForLink,
} from "../assets/inventory-client.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  inventorySource,
  validateReorderSettings,
} from "../functions/api/inventory-source.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { createStandalone } from "../functions/api/item-library.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { changeMembership } from "../functions/api/workshop-membership.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture } from "./helpers/project-engine.mjs";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const {
    db,
    owner: { id: ownerId },
  } = f;
  await initializeWorkshop(db);
  db.sqlite.exec(
    "INSERT INTO workshop_families(id,name) VALUES ('gauges','Gauges')",
  );
  const read = () => loadInventory(db, ownerId);
  const source = (ref) => inventorySource(db, ownerId, ref);
  async function save(ref, initialQuantity) {
    return commitInventory(
      db,
      { admin: true, ownerId, userId: ownerId },
      {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        action: "saveItem",
        item: { name: "Gauge", unit: "pcs", initialQuantity, ...ref },
      },
      async (state, command, now) => {
        await validateReorderSettings(db, ownerId, state, command.item);
        return applyInventory(state, command, { actorName: "Owner" }, now);
      },
    );
  }
  const list = (
    ref,
    expectedRevision,
    workshop = { familyId: "gauges", expectedFamilyRevision: 1 },
  ) =>
    changeMembership(db, ownerId, {
      ...ref,
      expectedRevision,
      workshop,
      operationId: crypto.randomUUID(),
    });
  return { ...f, read, save, source, list };
}

test("a listed part uses pre-existing pin stock across BOMs, Workshop, removal and relisting", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Feeler gauge", { is_tool: true });
  const native = { projectId: f.projectId, itemId: part.itemId };
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      build: { quantity: 6 },
    }),
  );
  const pinned = { projectId: target.projectId, itemId: pin.itemId };
  const saved = await f.save(pinned, 3);
  const before = await f.read();
  const { productId } = await f.list(native, f.revision());
  const catalog = { productId };
  assert.deepEqual(await f.source(catalog), await f.source(native));
  const snapshot = ok(
    await target.call("/workshop-items", "POST", {
      selection: {
        familyId: "gauges",
        productId,
        expectedProductRevision: 1,
        expectedFamilyRevision: 1,
      },
    }),
  );
  const selected = await f.source({
    projectId: target.projectId,
    itemId: snapshot.itemId,
    productId,
  });
  assert.equal(selected.productId, productId);
  for (const revision of [1, 2, 3]) {
    if (revision > 1)
      await f.list(native, productId + ":" + (revision - 1), revision === 3);
    const state = await f.read();
    assert.deepEqual(state.items, before.items);
    assert.deepEqual(state.movements, before.movements);
    assert.equal(state.revision, before.revision);
    for (const ref of [native, pinned, catalog, selected]) {
      assert.equal(matchStock(state, ref)?.id, saved.itemId);
      assert.equal(stockForDisplay(state, ref).onHand, 3);
    }
    assert.equal(matchStock(state, { ...catalog, unit: "kg" }), undefined);
    await assert.rejects(f.save(native, 8), { status: 409 });
    await assert.rejects(f.save(catalog, 8), { status: 409 });
  }
  const other = await loadInventory(f.db, "other");
  assert.equal(other.stockAliases, undefined);
  const publicSource = await inventorySource(f.db, "other", catalog);
  assert.equal(publicSource.projectId, "");
  assert.equal(publicSource.productId, productId);
});

test("distinct native and pin balances stay independently editable and count once per unit", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Runout gauge");
  const native = { projectId: f.projectId, itemId: part.itemId };
  const target = await destination(f);
  const reuse = { sourceProjectId: f.projectId, sourceItemId: part.itemId };
  const pin = ok(await target.use(reuse));
  ok(await target.use(reuse));
  const pinned = { projectId: target.projectId, itemId: pin.itemId };
  const a = await f.save(native, 0.1);
  await assert.rejects(f.save(pinned, 0.2), { status: 409 });
  const b = { itemId: legacyStock(f, pinned, 0.2) };
  const { productId } = await f.list(native, f.revision());
  const state = await f.read();
  assert.equal(matchStock(state, native).id, a.itemId);
  assert.equal(matchStock(state, pinned).id, b.itemId);
  const combined = stockForDisplay(state, { productId, unit: "PCS" });
  assert.equal(combined.onHand, 0.3);
  assert.equal(combined.items.length, 2);
  await f.save({ id: a.itemId, name: "Main cabinet" }, 0);
  const after = await f.read();
  assert.equal(matchStock(after, native).name, "Main cabinet");
  assert.equal(matchStock(after, pinned).name, "Gauge");
  assert.equal(stockForDisplay(after, native).onHand, 0.3);
});

test("a standalone Workshop item opens its pin's non-piece stock without changing the unit", async (t) => {
  const f = await fixture(t);
  const item = await createStandalone(f.db, f.owner.id, {
    operationId: crypto.randomUUID(),
    expectedRevision: null,
    details: { name: "Gauge wire" },
  });
  const native = { projectId: item.projectId, itemId: item.itemId };
  const pin = ok(
    await f.call("/library-items", "POST", {
      sourceProjectId: item.projectId,
      sourceItemId: item.itemId,
      build: { quantity: 4, unit: "m" },
    }),
  );
  const saved = await f.save(
    { projectId: f.projectId, itemId: pin.itemId, unit: "m" },
    1.25,
  );
  const { productId } = await f.list(native, item.revision);
  const state = await f.read();
  const source = await f.source({ productId });
  const params = new URLSearchParams({ product: productId });
  assert.equal(stockForLink(state, source, params).id, saved.itemId);
  params.set("unit", "pcs");
  assert.equal(stockForLink(state, source, params), undefined);
  assert.equal(matchStock(state, { ...native, unit: "m" }).onHand, 1.25);
});

test("first tracking stock through Workshop retains its original native identity after removal", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Thread gauge", { quantity: 8, is_tool: true });
  const native = { projectId: f.projectId, itemId: part.itemId };
  const { productId } = await f.list(native, f.revision());
  const source = await f.source({ productId });
  assert.deepEqual(source, await f.source(native));
  assert.equal(source.quantity, 8);
  assert.deepEqual((await f.read()).items, []);
  const saved = await f.save({ productId }, 2);
  await f.list(native, productId + ":1", false);
  const state = await f.read();
  assert.equal(state.items.length, 1);
  const item = matchStock(state, native);
  assert.equal(item.id, saved.itemId);
  assert.equal(item.productId, "");
  assert.equal(item.projectId, native.projectId);
  assert.equal(item.itemId, native.itemId);
  assert.equal(item.onHand, 2);
  assert.equal(matchStock(state, { productId }), item);
  await assert.rejects(f.save(native, 1), { status: 409 });
});

test("unlisted catalog products retain their inventory dependency on permanent delete", async (t) => {
  const { db, save, list } = await fixture(t);
  db.sqlite.exec(
    "INSERT INTO workshop_products(id,family_id,name) VALUES('gauge-stock','gauges','Gauge')",
  );
  const preview = () => catalogDeletePreview(db, "product", "gauge-stock");
  assert.equal((await preview()).allowed, true);
  await save({ productId: "gauge-stock" }, 3);
  await list(
    { projectId: null, itemId: "gauge-stock" },
    "gauge-stock:1",
    false,
  );
  assert.equal((await preview()).allowed, false);
});

test("company parts and all active uses share a unit balance before Workshop listing", async (t) => {
  const f = await fixture(t);
  const item = await createStandalone(f.db, f.owner.id, {
    operationId: crypto.randomUUID(),
    expectedRevision: null,
    details: { name: "Nylon spacer" },
  });
  const native = { projectId: item.projectId, itemId: item.itemId };
  const { partId } = await f.source(native);
  assert.match(partId, /^[a-f0-9]{32}$/);
  const pin = ok(
    await f.call("/library-items", "POST", {
      sourceProjectId: item.projectId,
      sourceItemId: item.itemId,
      build: { quantity: 3 },
    }),
  );
  const pinned = { projectId: f.projectId, itemId: pin.itemId };
  assert.equal((await f.source(pinned)).partId, partId);
  assert.deepEqual(await f.source({ partId }), await f.source(native));
  await assert.rejects(inventorySource(f.db, "another owner", { partId }), {
    status: 404,
  });
  await assert.rejects(f.save({ ...pinned, partId: "f".repeat(32) }, 9), {
    status: 404,
  });
  const saved = await f.save({ partId }, 7);
  await assert.rejects(f.save(pinned, 3), { status: 409 });
  await assert.rejects(
    f.save({ id: saved.itemId, partId: "f".repeat(32) }, 0),
    { status: 404 },
  );
  const state = await f.read();
  assert.equal(state.items[0].partId, partId);
  assert.equal(state.movements[0].partId, partId);
  assert.equal(state.items[0].onHand, 7);
  for (const ref of [pinned, native, { partId }])
    assert.equal(matchStock(state, ref)?.id, saved.itemId);
  assert.equal(matchStock(state, { partId, unit: "m" }), undefined);
  const other = await loadInventory(f.db, "another owner");
  assert.ok(!Object.values(other.partAliases || {}).includes(partId));
});

test("Workshop manufacturing owners stay scoped to a live product or its one numbered original", async (t) => {
  const f = await fixture(t);
  const {
    db,
    owner: { id: ownerId },
    read,
  } = f;
  const productId = "gauge-only";
  db.sqlite.exec(
    "INSERT INTO workshop_products(id,family_id,name) VALUES('gauge-only','gauges','Gauge')",
  );
  const id = crypto.randomUUID(),
    directory = { people: [{ id, name: "Operator" }] };
  const identity = { admin: true, ownerId, userId: ownerId, directory };
  const assign = async (fields = {}) =>
    commitInventory(
      db,
      identity,
      {
        operationId: crypto.randomUUID(),
        expectedRevision: (await read()).revision,
        action: "setManufacturingOwner",
        productId,
        personId: id,
        expectedProductRevision: 1,
        ...fields,
      },
      (state, command, now, versions) =>
        changeProductionSettings(
          db,
          identity,
          state,
          command,
          { ...directory, actorName: "Admin" },
          now,
          versions,
        ),
    );
  await assert.rejects(assign({ personId: "" }), { status: 400 });
  await assert.rejects(assign({ partId: "a".repeat(32) }), { status: 400 });
  await assert.rejects(assign({ expectedProductRevision: 2 }), { status: 409 });
  db.sqlite.exec("UPDATE workshop_families SET archived=1 WHERE id='gauges'");
  await assert.rejects(assign(), { status: 409 });
  db.sqlite.exec("UPDATE workshop_families SET archived=0 WHERE id='gauges'");
  assert.deepEqual((await read()).manufacturingOwners, []);
  await assign();
  const saved = await read();
  assert.equal(saved.items.length, 0);
  assert.equal(saved.workOrders.length, 0);
  assert.equal(saved.manufacturingOwners[0].productId, productId);
  assert.equal(
    (await catalogDeletePreview(db, "product", productId)).allowed,
    false,
  );
  assert.deepEqual(
    (await loadInventory(db, "other-owner")).manufacturingOwners,
    [],
  );
  const select = async (prefix) => {
    const target = await destination(f, f.owner, prefix);
    const item = ok(
      await target.call("/workshop-items", "POST", {
        selection: {
          familyId: "gauges",
          productId,
          expectedProductRevision: 1,
          expectedFamilyRevision: 1,
        },
      }),
    );
    return (
      await f.source({
        projectId: target.projectId,
        itemId: item.itemId,
        productId,
      })
    ).partId;
  };
  const first = await select("GA");
  await assert.rejects(assign(), { status: 409 });
  const [projected] = (await read()).manufacturingOwners;
  assert.equal(projected.partId, first);
  assert.equal(projected.personId, id);
  assert.equal(projected.id, saved.manufacturingOwners[0].id);
  assert.notEqual(await select("GB"), first);
  assert.deepEqual(
    (await read()).manufacturingOwners,
    saved.manufacturingOwners,
  );
});
