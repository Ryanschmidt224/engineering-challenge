import { test } from "node:test";
import assert from "node:assert/strict";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture } from "./helpers/project-engine.mjs";

const use = ({ projectId, itemId, occurrenceId }) => ({
  sourceProjectId: projectId,
  sourceItemId: itemId,
  sourceOccurrenceId: occurrenceId,
});
const swap = (f, current, target, options) =>
  f.call(
    "/switch-part",
    "POST",
    {
      itemId: current.itemId,
      occurrenceId: current.occurrenceId,
      ...use(target),
    },
    options,
  );
const variant = async (f, part, action, data = {}) =>
  ok(
    await f.call("/items/" + part.itemId + "/variants", "POST", {
      occurrenceId: part.occurrenceId,
      action,
      ...data,
    }),
  );
async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const parent = await f.add("Frame", { assembly: true, quantity: 3 });
  const first = ok(
    await f.call("/items", "POST", {
      details: { name: "Spacer" },
      parentId: parent.occurrenceId,
      build: {
        quantity: 2.5,
        unit: "m",
        attention: true,
        attention_note: "Use on the left side",
      },
    }),
  );
  return { f, parent, first: { ...first, projectId: f.projectId } };
}
const positions = async (f) => ok(await f.call("/state")).occurrences;
const active = (rows) => rows.filter((row) => !row.removed_at);
const where = (rows, part) => rows.find((row) => row.id === part.occurrenceId);

test("switch one position, preserve the other uses and frozen history, and undo without orphaned rows", async (t) => {
  const { f, first } = await setup(t);
  const other = ok(
    await f.call("/library-items", "POST", {
      ...use(first),
      build: { quantity: 4 },
    }),
  );
  const original = await positions(f);
  await variant(f, first, "enable");
  const wide = await variant(f, first, "add", {
    label: "Wide",
    dimensions: "20 mm",
  });
  const opts = { operationId: crypto.randomUUID(), revision: f.revision() };
  const switched = ok(await swap(f, first, wide, opts));
  assert.deepEqual(ok(await swap(f, first, wide, opts)), switched);
  const state = ok(await f.call("/state"));
  assert.equal(state.libraryLinks.length, 1);
  assert.equal(state.libraryLinks[0].source_item_id, wide.itemId);
  assert.deepEqual(where(state.occurrences, switched), {
    ...where(original, first),
    id: switched.occurrenceId,
    item_id: switched.itemId,
  });
  assert.deepEqual(where(state.occurrences, other), where(original, other));
  assert.ok(where(state.occurrences, first).removed_at);
  const bom = ok(await f.call("/bom")).rows;
  assert.equal(bom.find((r) => r.item.id === first.itemId).quantity, 4);
  assert.equal(bom.find((r) => r.item.id === switched.itemId).quantity, 7.5);
  const undo = ok(await swap(f, switched, first));
  assert.equal(undo.occurrenceId, first.occurrenceId);
  assert.deepEqual(active(await positions(f)), original);
  const event = ok(await f.call("/history/" + switched.eventId)).event;
  assert.equal(event.payload.snapshot.occurrence.id, first.occurrenceId);
  assert.equal(event.payload.snapshot.item.id, first.itemId);
  const again = ok(await swap(f, first, wide));
  assert.equal(again.occurrenceId, switched.occurrenceId);
  assert.equal((await positions(f)).length, 4);
});

test("an existing pin can use a newly configured source, preserving unrelated archives", async (t) => {
  const { f, first } = await setup(t);
  const p = await destination(f);
  const local = ok(await p.use(use(first)));
  await variant(f, first, "enable");
  const b = await variant(f, first, "add", { label: "Medium" });
  const c = await variant(f, first, "add", { label: "Large" });
  const archived = ok(await p.use(use(b)));
  ok(
    await p.call("/occurrences/" + archived.occurrenceId + "/archive", "POST"),
  );
  const medium = ok(await swap(p, local, b));
  assert.notEqual(medium.occurrenceId, archived.occurrenceId);
  assert.equal(medium.itemId, archived.itemId);
  const large = ok(await swap(p, medium, c));
  const restored = ok(await swap(p, large, first));
  assert.equal(restored.occurrenceId, local.occurrenceId);
  const rows = await positions(p);
  assert.equal(active(rows).length, 1);
  assert.ok(where(rows, archived).removed_at);
  assert.ok(where(rows, archived).archive_group_id);
});

test("switching to the modified part counts the result once and leaves the pinned input intact", async (t) => {
  const { f, first } = await setup(t);
  const modified = await variant(f, first, "modify", {
    name: "Trimmed spacer",
  });
  const switched = ok(await swap(f, first, modified));
  const bom = ok(await f.call("/bom")).rows;
  assert.equal(
    bom.some((r) => r.item.id === first.itemId),
    false,
  );
  const row = bom.find((r) => r.item.id === switched.itemId);
  assert.equal(row.item.fields.variant.original.itemId, first.itemId);
  assert.equal(row.quantity, 7.5);
  const restored = ok(await swap(f, switched, first));
  assert.equal(restored.occurrenceId, first.occurrenceId);
});

test("a missing position, unrelated item, foreign owner, or active production cannot change the build", async (t) => {
  const { f, first } = await setup(t);
  const second = await f.add("Different part");
  const other = await destination(f, { id: "other-owner" });
  const foreign = ok(
    await other.call("/items", "POST", {
      details: { name: "Other owner's part" },
    }),
  );
  const modified = await variant(f, first, "modify", { name: "Short spacer" });
  const rows = await positions(f);
  assert.equal(
    (await swap(f, first, { ...second, projectId: f.projectId })).status,
    400,
  );
  assert.equal(
    (await swap(f, first, { ...foreign, projectId: other.projectId })).status,
    404,
  );
  assert.equal(
    (await swap(f, { ...first, occurrenceId: second.occurrenceId }, modified))
      .status,
    404,
  );
  const db = f.db.sqlite;
  db.exec(
    "CREATE TABLE inventory_routes (owner_id TEXT,kind TEXT,payload TEXT);CREATE TABLE inventory_records (owner_id TEXT,kind TEXT,payload TEXT)",
  );
  const order = {
    projectId: f.projectId,
    occurrenceId: first.occurrenceId,
    itemId: first.itemId,
    recordType: "workOrder",
  };
  db.prepare("INSERT INTO inventory_routes VALUES(?, 'batches', ?)").run(
    f.owner.id,
    JSON.stringify(order),
  );
  assert.equal((await swap(f, first, modified)).status, 409);
  db.prepare("UPDATE inventory_routes SET payload=?").run(
    JSON.stringify({ ...order, completedAt: "2026-01-01" }),
  );
  db.prepare("INSERT INTO inventory_records VALUES(?, 'orders', ?)").run(
    f.owner.id,
    JSON.stringify({
      status: "partial",
      lines: [{ ...order, quantity: 2, received: 1 }],
    }),
  );
  assert.equal((await swap(f, first, modified)).status, 409);
  assert.deepEqual(await positions(f), rows);
  db.exec("DELETE FROM inventory_records");
  ok(
    await f.call("/occurrences/" + first.occurrenceId, "PATCH", {
      build: { build_status: "in_progress" },
    }),
  );
  assert.equal((await swap(f, first, modified)).status, 409);
  ok(
    await f.call("/occurrences/" + first.occurrenceId, "PATCH", {
      build: { build_status: "not_started" },
    }),
  );
  ok(await swap(f, first, modified));
});

test("a source revision race cannot leave a partial swap or mark history as archived", async (t) => {
  const { f, first } = await setup(t);
  const modified = await variant(f, first, "modify", { name: "Short spacer" });
  const before = await positions(f);
  const prepare = f.db.prepare.bind(f.db);
  let changed = false;
  f.db.prepare = (sql) => {
    if (!changed && sql.startsWith("INSERT INTO engine_operations")) {
      changed = true;
      f.db.sqlite
        .prepare("UPDATE engine_projects SET revision=? WHERE id=?")
        .run(crypto.randomUUID(), modified.projectId);
    }
    return prepare(sql);
  };
  const result = await swap(f, first, modified);
  f.db.prepare = prepare;
  assert.equal(changed, true);
  assert.equal(result.status, 409);
  assert.deepEqual(await positions(f), before);
  assert.equal(ok(await f.call("/state")).libraryLinks.length, 0);
  assert.equal(ok(await f.call("/history")).total, 0);
});

test("tied legacy sort indexes keep their visual positions and stale target previews are rejected", async (t) => {
  const { f, first, parent } = await setup(t);
  await f.add("Left", { parent: parent.occurrenceId });
  await f.add("Right", { parent: parent.occurrenceId });
  const newPart = await variant(f, first, "modify", { name: "Painted spacer" });
  const change = {
    itemId: first.itemId,
    occurrenceId: first.occurrenceId,
    ...use(newPart),
  };
  const db = f.db.sqlite;
  db.prepare(
    "UPDATE engine_occurrences SET sort_order=0 WHERE project_id=?",
  ).run(f.projectId);
  const view = async () =>
    active(await positions(f))
      .filter((p) => p.parent_id === parent.occurrenceId)
      .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
      .map((p) => p.id);
  const before = await view();
  assert.equal(
    (await f.call("/switch-part", "POST", { ...change, sourceRevision: 2 }))
      .status,
    409,
  );
  assert.deepEqual(await view(), before);
  const next = ok(
    await f.call("/switch-part", "POST", { ...change, sourceRevision: 1 }),
  );
  assert.deepEqual(
    await view(),
    before.map((id) => (id === first.occurrenceId ? next.occurrenceId : id)),
  );
});

test("a configuration already pinned in the destination uses its displayed revision", async (t) => {
  const { f, first } = await setup(t);
  const p = await destination(f);
  await variant(f, first, "enable");
  const wide = await variant(f, first, "add", { label: "Wide" });
  const pinned = ok(await p.use(use(first)));
  const other = ok(await p.use(use(wide)));
  await variant(f, first, "edit", { dimensions: "Changed at Rev B" });
  const change = {
    itemId: other.itemId,
    occurrenceId: other.occurrenceId,
    ...use(first),
  };
  assert.equal(
    (await p.call("/switch-part", "POST", { ...change, sourceRevision: 2 }))
      .status,
    409,
  );
  const switched = ok(
    await p.call("/switch-part", "POST", { ...change, sourceRevision: 1 }),
  );
  assert.equal(switched.itemId, pinned.itemId);
  const { items } = await p.state();
  assert.equal(items.find((it) => it.id === switched.itemId).revision_level, 1);
});
