import test from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";

async function setup(t) {
  const { db, add, call, owner, projectId } = await engineFixture();
  t.after(() => db.close());
  const { itemId, occurrenceId } = await add("Bracket");
  const path = "/occurrences/" + occurrenceId + "/delete";
  const ok = async (...args) => {
    const { status, result } = await call(...args);
    assert.equal(status, 200, JSON.stringify(result));
    return result;
  };
  const place = async () =>
    (await ok("/items/" + itemId + "/placements", "POST")).occurrenceId;
  const remove = (id) =>
    ok("/occurrences/" + id + "/delete", "POST", { title: "Bracket" });
  const stock = async (source = {}, ownerId = owner.id) => {
    const { revision } = await loadInventory(db, ownerId);
    await commitInventory(
      db,
      { ownerId, userId: ownerId, admin: true },
      {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        action: "saveItem",
        item: { name: "Bracket", unit: "pcs", projectId, itemId, ...source },
      },
      (state, command, now) => applyInventory(state, command, {}, now),
    );
  };
  return {
    db,
    owner,
    projectId,
    add,
    call,
    itemId,
    occurrenceId,
    path,
    ok,
    place,
    remove,
    stock,
  };
}

test("inventory links protect the last placement in preview and on delete", async (t) => {
  const { call, itemId, path, ok, place, remove, stock } = await setup(t);
  const extra = await place();
  await stock();
  assert.equal((await remove(extra)).itemDeleted, false);
  const preview = await ok(path + "-preview");
  assert.equal(preview.allowed, false);
  assert.match(preview.reason, /inventory/i);
  const blocked = await call(path, "POST", { title: "Bracket" });
  assert.equal(blocked.status, 409);
  assert.match(blocked.result.error, /inventory/i);
  assert.deepEqual(
    (await ok("/state")).occurrences.map((o) => o.item_id),
    [itemId],
  );
});

test("unrelated stock allows deletion and only the final placement loses its price and flags", async (t) => {
  const { add, itemId, occurrenceId, path, ok, place, remove, stock } =
    await setup(t);
  const other = await add("Base");
  await stock({ itemId: other.itemId });
  await stock({ projectId: crypto.randomUUID() });
  await stock({}, "another-owner");

  const edit = (data) => ok("/overview", "PATCH", data);
  const overview = async () =>
    JSON.parse((await ok("/state")).project.overview);
  const price = {
    price: 10,
    basis: "per_part",
    packageQuantity: 1,
    currency: "USD",
  };
  await edit({
    action: "prices",
    prices: { [itemId]: price, [other.itemId]: price },
  });
  await edit({ action: "note", record: { title: "Keep this project note" } });
  for (const id of [itemId, other.itemId])
    await edit({
      action: "field-attention",
      target: {
        itemId: id,
        section: "details",
        field: "name",
        title: "Part name",
      },
      note: "Verify name",
    });
  const before = await overview();
  await remove(await place());
  assert.deepEqual(await overview(), before);
  assert.equal((await ok(path + "-preview")).allowed, true);
  assert.equal((await remove(occurrenceId)).itemDeleted, true);
  const after = await overview();
  assert.deepEqual(after, {
    ...before,
    prices: { [other.itemId]: price },
    fieldAttention: before.fieldAttention.filter(
      (flag) => flag.itemId === other.itemId,
    ),
  });
  await edit({ action: "prices", prices: after.prices });
});

test("a stock link added after preview and before commit blocks the entire delete", async (t) => {
  const { db, add, stock, call, ok, path, itemId } = await setup(t);
  const other = await add("Base");
  await stock({ itemId: other.itemId });
  await ok("/items/" + itemId + "/revisions", "POST");
  assert.equal((await ok(path + "-preview")).allowed, true);
  const before = await ok("/state");
  const batch = db.batch.bind(db);
  let injected = false;
  db.batch = async (statements) => {
    // Inject the independent inventory write just as project admission starts.
    if (!injected && statements.length > 0 && statements[0].isAdmission) {
      injected = true;
      await stock();
    }
    return batch(statements);
  };
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const prepared = prepare(sql);
    if (sql.startsWith("INSERT INTO engine_operations")) {
      const bind = prepared.bind;
      prepared.bind = (...values) => ({
        ...bind(...values),
        isAdmission: true,
      });
    }
    return prepared;
  };
  const blocked = await call(path, "POST", { title: "Bracket" });
  assert.equal(injected, true);
  assert.equal(blocked.status, 409);
  assert.deepEqual(await ok("/state"), before);
});

for (const [table, kind, reason] of [
  ["inventory_routes", "batches", /manufacturing batch/i],
  ["inventory_records", "orders", /purchase order/i],
]) {
  test(
    kind +
      " protect their referenced placement and allow removing an unused copy",
    async (t) => {
      const {
        db,
        owner,
        projectId,
        call,
        ok,
        path,
        place,
        remove,
        itemId,
        occurrenceId,
      } = await setup(t);
      const extra = await place();
      const link = { projectId, itemId, occurrenceId };
      const payload =
        kind === "orders" ? { lines: [{ description: "Other" }, link] } : link;
      db.sqlite.exec(
        `CREATE TABLE ${table}(owner_id TEXT, kind TEXT, id TEXT, payload TEXT)`,
      );
      db.sqlite
        .prepare(`INSERT INTO ${table} VALUES(?,?,?,?)`)
        .run(owner.id, kind, crypto.randomUUID(), JSON.stringify(payload));
      assert.match((await ok(path + "-preview")).reason, reason);
      assert.equal((await remove(extra)).itemDeleted, false);
      assert.match((await ok(path + "-preview")).reason, reason);
      assert.equal(
        (await call(path, "POST", { title: "Bracket" })).status,
        409,
      );
      assert.deepEqual(
        (await ok("/state")).occurrences.map((o) => o.id),
        [occurrenceId],
      );
    },
  );
}

test("directory deletes exclude project placements and protect development references", async (t) => {
  const { db, owner, projectId, itemId, path, ok, call } = await setup(t);
  const { part_id: partId } = db.sqlite
    .prepare(
      "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    )
    .get(projectId, itemId);
  assert.equal((await ok(path + "-preview")).allowed, true);
  assert.equal(
    (await call(path, "POST", { title: "Bracket", partId })).status,
    409,
  );
  db.sqlite
    .prepare("INSERT INTO development_workspaces VALUES(?,?,?)")
    .run(
      owner.id,
      1,
      JSON.stringify({ spaces: [{ items: [{ ref: partId }] }] }),
    );
  assert.match((await ok(path + "-preview")).reason, /development/i);
  assert.equal(
    (await call(path, "POST", { title: "Bracket", partId })).status,
    409,
  );
  assert.equal((await ok("/state")).occurrences.length, 1);
});
