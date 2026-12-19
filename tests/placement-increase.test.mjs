import test from "node:test";
import assert from "node:assert/strict";
import { increasedQuantity } from "../assets/placement-quantity.js";
import { libraryDirectory } from "../functions/api/item-library.js";
import { engineFixture } from "./helpers/project-engine.mjs";

async function start(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const rows = () =>
    f.db.sqlite
      .prepare(
        "SELECT * FROM engine_occurrences WHERE project_id=? ORDER BY id",
      )
      .all(f.projectId)
      .map((row) => ({ ...row }));
  const increase = (placement, overrides = {}, options = {}) =>
    f.call(
      "/occurrences/" + placement.occurrenceId,
      "PATCH",
      {
        itemId: placement.itemId,
        parentId: null,
        unit: "pcs",
        increaseBy: 1,
        ...overrides,
      },
      options,
    );
  return { ...f, rows, increase };
}

test("increments target one placement per parent and preserve its status, flags, siblings and order", async (t) => {
  const f = await start(t);
  const housing = await f.add("Housing", { assembly: true, quantity: 3 });
  const parentId = housing.occurrenceId;
  const bearing = await f.add("Bearing", { parent: parentId, quantity: 2 });
  const { itemId, occurrenceId } = bearing;
  for (const id of [parentId, null]) {
    assert.equal(
      (
        await f.call("/items/" + itemId + "/placements", "POST", {
          sourceOccurrenceId: occurrenceId,
          parentId: id,
          build: { quantity: 7 },
        })
      ).status,
      200,
    );
  }
  const edit = await f.call("/occurrences/" + occurrenceId, "PATCH", {
    build: {
      quantity: 2,
      unit: "pcs",
      build_status: "ordered",
      attention: true,
      attention_note: "Verify dimensions",
      hidden: true,
    },
    sortOrder: 6,
  });
  assert.equal(edit.status, 200);
  const saved = f.rows();
  const response = await f.increase(bearing, { parentId });
  assert.equal(response.status, 200, JSON.stringify(response.result));
  assert.deepEqual(response.result, {
    itemId,
    occurrenceId,
    quantity: 3,
    revision: f.revision(),
  });
  assert.deepEqual(
    f.rows(),
    saved.map((row) =>
      row.id === occurrenceId ? { ...row, quantity: 3 } : row,
    ),
  );
  const directory = await libraryDirectory(f.db, f.owner.id);
  const selected = directory.items
    .find((item) => item.itemId === itemId)
    .uses.find((use) => use.occurrenceId === occurrenceId);
  assert.equal(selected.effectiveQuantity, 9);
});

test("replaying an increase never doubles the adjustment, even after another save", async (t) => {
  const f = await start(t);
  const part = await f.add("Stock", { quantity: 0.1 });
  const revision = f.revision(),
    operationId = crypto.randomUUID();
  const change = { increaseBy: 0.2 };
  const [first, replay] = await Promise.all([
    f.increase(part, change, { revision, operationId }),
    f.increase(part, change, { revision, operationId }),
  ]);
  assert.equal(first.status, 200);
  assert.equal(first.result.quantity, 0.3);
  assert.deepEqual(replay, first);
  assert.equal(f.rows()[0].quantity, 0.3);
  assert.equal((await f.increase(part, change, { revision })).status, 409);
  assert.equal(
    (await f.increase(part, { increaseBy: 2 }, { revision, operationId }))
      .status,
    409,
  );
  assert.equal(
    (await f.increase(part, { increaseBy: 0.05 })).result.quantity,
    0.35,
  );
  assert.deepEqual(
    await f.increase(part, change, { revision, operationId }),
    first,
  );
  assert.equal(f.rows()[0].quantity, 0.35);
});

test("increases refuse foreign, stale, mixed, mismatched and archived targets", async (t) => {
  const f = await start(t);
  const part = await f.add("Tool", { is_tool: true, quantity: 0 });
  const saved = f.rows(),
    revision = f.revision();
  assert.equal(
    (await f.increase(part, {}, { owner: { id: "other-owner" } })).status,
    404,
  );
  for (const override of [
    { itemId: crypto.randomUUID() },
    { parentId: crypto.randomUUID() },
    { unit: "mm" },
    { parentId: undefined },
  ])
    assert.equal((await f.increase(part, override)).status, 409);
  for (const override of [
    { build: { quantity: 3 } },
    { sortOrder: 2 },
    { increaseBy: 0 },
    { increaseBy: -1 },
    { increaseBy: "1" },
    { increaseBy: null },
  ]) {
    assert.equal((await f.increase(part, override)).status, 400);
  }
  assert.equal(f.revision(), revision);
  assert.deepEqual(f.rows(), saved);
  assert.equal((await f.increase(part)).result.quantity, 1);
  assert.equal(
    (await f.call("/occurrences/" + part.occurrenceId + "/archive", "POST"))
      .status,
    200,
  );
  const archived = f.rows();
  assert.equal((await f.increase(part)).status, 400);
  assert.deepEqual(f.rows(), archived);
});

test("only physical parts and assemblies can have quantities increased", async (t) => {
  const f = await start(t);
  for (const kind of ["document", "code"]) {
    const item = await f.add(kind, { kind });
    const before = f.rows();
    assert.equal((await f.increase(item)).status, 400);
    assert.deepEqual(f.rows(), before);
  }
  const assembly = await f.add("Panel", { assembly: true });
  await f.add("Nested part", {
    parent: assembly.occurrenceId,
    quantity: 1e307,
  });
  const saved = f.rows();
  assert.equal((await f.increase(assembly, { increaseBy: 20 })).status, 400);
  assert.deepEqual(f.rows(), saved);
  assert.equal((await f.increase(assembly)).result.quantity, 2);
});

test("decimal additions keep finer BOM precision without accepting unsafe sums", () => {
  for (const [current, by, expected] of [
    [0, 1, 1],
    [0.1, 0.2, 0.3],
    [0.29, 0.01, 0.3],
    [0.00000004, 0.00000003, 0.00000007],
    [0.125, 0.875, 1],
    [1e-9, 2e-8, 2.1e-8],
    [1.000005, 2, 3.000005],
  ])
    assert.equal(increasedQuantity(current, by), expected);
  for (const [current, by] of [
    [0, 0],
    [1, -1],
    [NaN, 1],
    [0, Infinity],
    [Number.MAX_VALUE, Number.MAX_VALUE],
    [1e20, 1],
    [1, 1e20],
  ])
    assert.throws(() => increasedQuantity(current, by));
});
