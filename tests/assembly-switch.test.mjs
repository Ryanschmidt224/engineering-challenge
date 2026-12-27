import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectTree } from "../assets/project-tree-model.js";

const source = (f, part) => ({
  sourceProjectId: f.projectId,
  sourceItemId: part.itemId,
  sourceOccurrenceId: part.rootId || part.occurrenceId,
});
const swap = (target, previous, f, part, options) =>
  target.call(
    "/switch-part",
    "POST",
    {
      itemId: previous.itemId,
      occurrenceId: previous.occurrenceId,
      ...source(f, part),
      sourceRevision: 1,
    },
    options,
  );
const activeTree = async (f) => {
  const state = ok(await f.call("/state"));
  return projectTree(state.items, state.occurrences);
};
const design = (tree, part) =>
  tree
    .subtree(part.occurrenceId)
    .map((row) => [
      tree.definitions.get(row.item_id).part_number,
      row.quantity,
    ]);
const releasePath = (item) => "/items/" + item.itemId + "/releases";
const release = async (f, item) =>
  ok(
    await f.call(releasePath(item), "POST", {
      occurrenceId: item.rootId || item.occurrenceId,
      whatChanged: "Selected stroke and bearing count",
      whyChanged: "Approve the axis design",
      fileIds: [],
    }),
  );
async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const parent = await f.add("Positioner", { assembly: true, quantity: 3 });
  const master = await f.add("Actuator", {
    assembly: true,
    parent: parent.occurrenceId,
    quantity: 2,
  });

  const add = async (
    name,
    part_number,
    { is_assembly = false, parentId = master.occurrenceId, quantity = 1 } = {},
  ) =>
    ok(
      await f.call("/items", "POST", {
        details: { name, part_number, is_assembly },
        assignNumber: false,
        parentId,
        build: { quantity },
      }),
    );
  const short = await add("Short rail", "RL100");
  const long = await add("Long rail", "RL250");
  const fixed = await add("Drive", "D10", { is_assembly: true });
  await add("Bearing", "B10", { parentId: fixed.occurrenceId, quantity: 2 });
  const copy = ok(
    await f.call("/library-items", "POST", {
      ...source(f, master),
      parentId: parent.occurrenceId,
      build: { quantity: 1, attention: true, attention_note: "Vertical axis" },
    }),
  );
  const setup = async () => {
    const builds = [short, long].map((rail, i) => ({
      id: crypto.randomUUID(),
      name: i ? "Long" : "Short",
      number: i ? "AC250" : "AC100",
      components: [
        { occurrenceId: rail.occurrenceId, quantity: i ? 2 : 1 },
        { occurrenceId: fixed.occurrenceId, quantity: 1 },
      ],
      operationIds: [],
    }));
    const result = ok(
      await f.call(
        "/items/" + master.itemId + "/assembly-configurations",
        "POST",
        {
          occurrenceId: master.occurrenceId,
          config: {
            rootId: master.occurrenceId,
            groups: [
              {
                name: "Stroke",
                mode: "one",
                occurrenceIds: [short.occurrenceId, long.occurrenceId],
              },
            ],
            blocked: [],
            builds,
            defaultId: builds[0].id,
          },
        },
      ),
    );
    return result.config.builds;
  };
  return { f, parent, master, copy, setup };
}

test("two positions of one assembly independently select complete subtrees and preserve the template, order, quantity and notes", async (t) => {
  const { f, parent, master, copy, setup } = await fixture(t);
  const [small, large] = await setup();
  const original = await activeTree(f);
  const opts = { operationId: crypto.randomUUID(), revision: f.revision() };
  const first = ok(await swap(f, master, f, small, opts));
  assert.deepEqual(ok(await swap(f, master, f, small, opts)), first);
  const partial = await activeTree(f);
  assert.equal(partial.placements.get(master.occurrenceId).parent_id, null);
  assert.deepEqual(design(partial, master), design(original, master));
  assert.deepEqual(
    partial.subtree(copy.occurrenceId),
    original.subtree(copy.occurrenceId),
  );
  const second = ok(await swap(f, copy, f, large));
  const chosen = await activeTree(f);
  assert.deepEqual(
    chosen.children
      .get(parent.occurrenceId)
      .filter(chosen.active)
      .map((o) => o.id),
    [first.occurrenceId, second.occurrenceId],
  );
  assert.deepEqual(design(chosen, first), [
    ["AC100", 2],
    ["RL100", 1],
    ["D10", 1],
    ["B10", 2],
  ]);
  assert.deepEqual(design(chosen, second), [
    ["AC250", 1],
    ["RL250", 2],
    ["D10", 1],
    ["B10", 2],
  ]);
  assert.equal(
    chosen.placements.get(second.occurrenceId).attention_note,
    "Vertical axis",
  );
  const activeFirst = chosen.subtree(first.occurrenceId);
  const changed = ok(await swap(f, second, f, small));
  const both = await activeTree(f);
  assert.deepEqual(both.subtree(first.occurrenceId), activeFirst);
  assert.equal(changed.itemId, first.itemId);
  assert.notEqual(changed.occurrenceId, first.occurrenceId);
  const undo = ok(await swap(f, changed, f, large));
  const after = await activeTree(f);
  assert.equal(undo.occurrenceId, second.occurrenceId);
  assert.deepEqual(design(after, undo), design(chosen, second));
  assert.deepEqual(after.subtree(first.occurrenceId), activeFirst);
  assert.equal(after.placements.size, both.placements.size);
  const event = ok(await f.call("/history/" + changed.eventId)).event;
  assert.equal(event.payload.snapshot.occurrence.id, second.occurrenceId);
  assert.deepEqual(
    event.payload.snapshot.composition.map((c) => c.item.part_number),
    ["RL250", "D10", "B10"],
  );
  assert.equal(event.payload.replacement.id, changed.occurrenceId);
});

test("an assembly pinned before configurations existed can adopt a released build without changing the other pin or past parent releases", async (t) => {
  const { f, master, setup } = await fixture(t);
  const p = await destination(f);
  const parent = ok(
    await p.call("/items", "POST", {
      details: { name: "Twin positioner", is_assembly: true },
    }),
  );
  const install = () =>
    p.use({ ...source(f, master), parentId: parent.occurrenceId }).then(ok);
  const a = await install(),
    b = await install();
  const [small, large] = await setup();
  const smallRelease = await release(f, small);
  const largeRelease = await release(f, large);
  const before = await activeTree(p);
  const left = ok(await swap(p, a, f, small));
  assert.deepEqual(
    (await activeTree(p)).subtree(b.occurrenceId),
    before.subtree(b.occurrenceId),
  );
  const right = ok(await swap(p, b, f, large));
  const after = await activeTree(p);
  assert.deepEqual(design(after, left), [
    ["AC100", 1],
    ["RL100", 1],
    ["D10", 1],
    ["B10", 2],
  ]);
  assert.deepEqual(design(after, right), [
    ["AC250", 1],
    ["RL250", 2],
    ["D10", 1],
    ["B10", 2],
  ]);
  const issued = await release(p, parent);
  const read = async () =>
    ok(await p.call(releasePath(parent) + "/" + issued.releaseId)).dependencies;
  const frozen = await read();
  assert.deepEqual(
    frozen
      .filter((d) => d.parentId === parent.occurrenceId)
      .map((d) => d.releaseId),
    [smallRelease.releaseId, largeRelease.releaseId],
  );
  const changed = ok(await swap(p, left, f, large));
  assert.equal(changed.itemId, right.itemId);
  assert.deepEqual(design(await activeTree(p), changed), design(after, right));
  assert.deepEqual(await read(), frozen);
});

test("active work, unrelated assemblies and nested changes inside fixed builds cannot rewrite the selected branch", async (t) => {
  const { f, parent, master, copy, setup } = await fixture(t);
  const [small, large] = await setup();
  const original = await activeTree(f);
  assert.equal((await swap(f, copy, f, master)).status, 400);
  const other = await f.add("Other unit", {
    assembly: true,
    parent: parent.occurrenceId,
  });
  assert.equal((await swap(f, other, f, small)).status, 400);
  const db = f.db.sqlite;
  db.exec(
    "CREATE TABLE IF NOT EXISTS inventory_routes (owner_id TEXT,kind TEXT,payload TEXT)",
  );
  const work = original.subtree(copy.occurrenceId).at(-1);
  db.prepare(
    "INSERT INTO inventory_routes(owner_id,kind,payload) VALUES(?,?,?)",
  ).run(
    f.owner.id,
    "batches",
    JSON.stringify({
      projectId: f.projectId,
      itemId: work.item_id,
      occurrenceId: work.id,
    }),
  );
  assert.equal((await swap(f, copy, f, small)).status, 409);
  assert.deepEqual(
    (await activeTree(f)).subtree(copy.occurrenceId),
    original.subtree(copy.occurrenceId),
  );
  db.prepare(
    "UPDATE inventory_routes SET payload=json_set(payload,'$.completedAt','2026-01-01')",
  ).run();
  const first = ok(await swap(f, copy, f, small));
  const tree = await activeTree(f);
  const nested = tree.subtree(first.occurrenceId)[2];
  assert.equal(
    (
      await swap(
        f,
        { itemId: nested.item_id, occurrenceId: nested.id },
        f,
        large,
      )
    ).status,
    409,
  );
  assert.deepEqual(
    (await activeTree(f)).subtree(first.occurrenceId),
    tree.subtree(first.occurrenceId),
  );
});
