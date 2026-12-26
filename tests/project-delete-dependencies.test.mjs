import assert from "node:assert/strict";
import { test } from "node:test";
import { newManufacturingSetup } from "../assets/manufacturing/model.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import {
  deletionJob,
  projectDeletionPrefixes,
} from "../functions/api/project-delete-status.js";
import { sweepProjectDeletions } from "../functions/api/project-delete.js";
import { fixture } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineOrigin } from "./helpers/project-engine.mjs";

const id = () => crypto.randomUUID();
const remove = (f, options) =>
  f.call("/delete", "POST", { name: "Bracket build" }, options);
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const keys = projectDeletionPrefixes(f.projectId).map(
    (prefix) => prefix + id(),
  );
  for (const key of keys) await f.env.PHOTOS.put(key, "protected");
  const blocked = async (reason) => {
    const response = await remove(f);
    assert.equal(response.status, 409, JSON.stringify(response.result));
    assert.match(response.result.error, reason);
    assert.equal(await deletionJob(f.db, f.projectId), null);
    for (const key of keys)
      assert.equal(await (await f.env.PHOTOS.get(key)).text(), "protected");
  };
  return { ...f, blocked };
}

function ledger(f) {
  f.db.sqlite
    .exec(`CREATE TABLE inventory_records(owner_id TEXT, kind TEXT, payload TEXT);
   CREATE TABLE inventory_routes(owner_id TEXT, kind TEXT, payload TEXT);`);
  return (kind, row, owner = f.owner.id) => {
    const table = kind === "batches" ? "inventory_routes" : "inventory_records";
    f.db.sqlite
      .prepare("INSERT INTO " + table + " VALUES(?,?,?)")
      .run(owner, kind, JSON.stringify(row));
  };
}

test("an archived group cannot be destroyed directly, and attached development tests stay protected", async (t) => {
  const f = await setup(t);
  ok(await f.call("/archive", "POST", { archived: true }));
  await f.blocked(/restore.*archived/i);
  ok(await f.call("/archive", "POST", { archived: false }));
  const other = await destination(f);
  ok(
    await other.call("", "PATCH", {
      developmentTest: { parentId: f.projectId, status: "in-progress" },
    }),
  );
  await f.blocked(/development tests/i);
});

test("stock, order lines, work orders, and production history prevent removing project files or backups", async (t) => {
  const f = await setup(t);
  const add = ledger(f);
  const { part_id: partId } = f.db.sqlite
    .prepare(
      "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    )
    .get(f.projectId, f.itemId);
  const source = { projectId: f.projectId, itemId: f.itemId };
  for (const [kind, row, reason] of [
    ["items", source, /inventory/i],
    ["items", { partId }, /inventory/i],
    ["movements", { partId }, /inventory/i],
    ["orders", { status: "received", lines: [{}, source] }, /purchase order/i],
    ["orders", { lines: [{ partId }] }, /purchase order/i],
    ["batches", source, /batch/i],
    ["batches", { partId, recordType: "workOrder" }, /work order/i],
  ]) {
    add(kind, row);
    await f.blocked(reason);
    f.db.sqlite.exec(
      "DELETE FROM inventory_records; DELETE FROM inventory_routes",
    );
  }
  // Unrelated inventory can reuse local IDs. Only owned permanent identities
  // or this project's own placement references are dependencies.
  add("items", { partId }, "another-owner");
  add("orders", { lines: [{ ...source, projectId: id() }] });
  assert.equal(ok(await remove(f)).deleting, true);
});

function responsibilityView(f) {
  return async (data) => {
    const r = await handleProjectWorkspace(
      new Request(
        engineOrigin + "/api/project-engine/responsibilities",
        data && {
          method: "POST",
          headers: { origin: engineOrigin, "content-type": "application/json" },
          body: JSON.stringify({ ...data, operationId: id() }),
        },
      ),
      f.env,
      f.owner,
    );
    return ok({ status: r.status, result: await r.json() });
  };
}

test("a knowledge reference or responsibility flag survives a deletion attempt", async (t) => {
  const f = await setup(t);
  const view = responsibilityView(f);
  const { revision, records } = await view();
  const part = records.find((r) => r.itemId === f.itemId);
  f.db.sqlite.exec(
    "CREATE TABLE IF NOT EXISTS knowledge_links(target_project_id TEXT,target_id TEXT)",
  );
  f.db.sqlite
    .prepare(
      "INSERT INTO knowledge_links(target_project_id,target_id) VALUES(NULL,?)",
    )
    .run(part.id);
  await f.blocked(/knowledge/i);
  await checkPlacement(f, part.occurrenceId, /knowledge/i);
  f.db.sqlite.exec("DELETE FROM knowledge_links");
  await view({
    revision,
    id: part.id,
    action: "flag",
    level: "now",
    note: "Confirm the chamfer.",
  });
  await f.blocked(/flag history/i);
  await checkPlacement(f, part.occurrenceId, /flag history/i);
  assert.equal(
    (await view()).records.find((r) => r.id === part.id).flags[0].note,
    "Confirm the chamfer.",
  );
});

test("the admission transaction catches new dependencies even when their entire table appeared after preflight", async (t) => {
  for (const firstUse of [false, true]) {
    const f = await setup(t);
    const add = firstUse ? null : ledger(f);
    const batch = f.db.batch.bind(f.db);
    let raced = false;
    f.db.batch = async (statements) => {
      f.db.batch = batch;
      (add || ledger(f))("items", { projectId: f.projectId, itemId: f.itemId });
      raced = true;
      return batch(statements);
    };
    await f.blocked(/changed/i);
    assert.ok(raced);
    await f.blocked(/inventory/i);
  }
});

test("resuming an already admitted job checks dependencies before the next page of R2 objects", async (t) => {
  const f = await setup(t);
  const options = { operationId: id(), revision: f.revision() };
  assert.equal(ok(await remove(f, options)).deleting, true);
  const remaining = [...f.env.PHOTOS.objects.keys()];
  assert.ok(remaining.length > 0);
  const list = f.env.PHOTOS.list.bind(f.env.PHOTOS);
  f.env.PHOTOS.list = async (args) => {
    const page = await list(args);
    if (page.objects.length) {
      f.env.PHOTOS.list = list;
      ledger(f)("batches", { projectId: f.projectId, itemId: f.itemId });
    }
    return page;
  };
  assert.equal((await remove(f, options)).status, 409);
  await sweepProjectDeletions(f.env);
  assert.equal((await deletionJob(f.db, f.projectId)).state, "deleting");
  assert.deepEqual([...f.env.PHOTOS.objects.keys()], remaining);
});

async function checkPlacement(f, occurrenceId, reason) {
  const path = "/occurrences/" + occurrenceId + "/delete";
  const preview = ok(await f.call(path + "-preview"));
  assert.equal(preview.allowed, false);
  assert.match(preview.reason, reason);
  const blocked = await f.call(path, "POST", { title: "Bracket" });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.result.error, preview.reason);
}
const removePlacement = async (f, occurrenceId) =>
  ok(
    await f.call("/occurrences/" + occurrenceId + "/delete", "POST", {
      title: "Bracket",
    }),
  );

test("stable part references protect originals without locking unused project pins", async (t) => {
  const f = await setup(t);
  const add = ledger(f);
  const { partId, occurrenceId } = ok(await f.call("/state")).libraryItems[0];
  assert.ok(partId);
  const other = await destination(f);
  const pin = ok(
    await other.use({ sourceProjectId: f.projectId, sourceItemId: f.itemId }),
  );
  add("items", { partId });
  await removePlacement(other, pin.occurrenceId);
  await checkPlacement(f, occurrenceId, /inventory/i);
  for (const [kind, ref, reason] of [
    ["movements", { partId }, /inventory/i],
    ["orders", { lines: [{ partId }] }, /purchase order/i],
    ["batches", { recordType: "workOrder", partId }, /work order/i],
  ]) {
    f.db.sqlite.exec(
      "DELETE FROM inventory_records; DELETE FROM inventory_routes",
    );
    add(kind, ref);
    await checkPlacement(f, occurrenceId, reason);
  }
  const extra = ok(
    await f.call("/items/" + f.itemId + "/placements", "POST", {}),
  );
  add("batches", { recordType: "workOrder", partId, occurrenceId });
  await checkPlacement(f, occurrenceId, /work order/i);
  assert.equal(
    (await removePlacement(f, extra.occurrenceId)).itemDeleted,
    false,
  );
});

test("an operation transfer protects its part while indexing and the part's own history alone allow deletion", async (t) => {
  const f = await setup(t);
  const { occurrenceId } = ok(await f.call("/state")).libraryItems[0];
  const orphan = ok(
    await f.call("/items", "POST", { details: { name: "Orphan" } }),
  );
  ok(await f.call("/items/" + orphan.itemId + "/revisions", "POST", {}));
  const operation = {
    id: id(),
    title: "Mill",
    source: "in-house",
    details: [],
  };
  ok(
    await f.call("/items/" + f.itemId + "/manufacturing", "PATCH", {
      plan: { ...newManufacturingSetup(), operations: [operation] },
      occurrenceId,
    }),
  );
  const view = responsibilityView(f);
  const { records, revision, people } = await view();
  assert.ok(records.some((r) => r.itemId === orphan.itemId));
  await view({
    action: "transfer",
    revision,
    ids: [records.find((r) => r.operationId === operation.id).id],
    ownerId: people.find((p) => p.name === "Wes").id,
  });
  await checkPlacement(f, occurrenceId, /ownership/i);
  // Cover the largest admission query with every optional module and a
  // project overview edit. TestD1 enforces D1's 100-parameter ceiling.
  ledger(f);
  ok(await f.call("/catalog?family=f-resistor"));
  ok(
    await f.call("/overview", "PATCH", {
      action: "field-attention",
      target: {
        itemId: orphan.itemId,
        section: "details",
        field: "name",
        title: "Part name",
      },
      note: "Verify name",
    }),
  );
  const path = "/occurrences/" + orphan.occurrenceId + "/delete";
  assert.ok(ok(await f.call(path + "-preview")).historyCount);
  assert.equal(
    ok(await f.call(path, "POST", { title: "Orphan" })).itemDeleted,
    true,
  );
});
