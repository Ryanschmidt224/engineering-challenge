import assert from "node:assert/strict";
import { test } from "node:test";
import { libraryDirectory } from "../functions/api/item-library.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture } from "./helpers/project-engine.mjs";

async function entry(f, part) {
  const { items } = await libraryDirectory(f.db, f.owner.id);
  return items.find(
    (item) => item.projectId === f.projectId && item.itemId === part.itemId,
  );
}

test("directory keeps raw units and multiplies each placement by its own project’s assemblies", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const root = await f.add("Rack", { assembly: true, quantity: 3 });
  const tray = await f.add("Tray", {
    assembly: true,
    parent: root.occurrenceId,
    quantity: 2.5,
  });
  const part = ok(
    await f.call("/items", "POST", {
      parentId: tray.occurrenceId,
      details: { name: "Cable" },
      build: { quantity: 0.125, unit: "m" },
    }),
  );
  const target = await destination(f);
  ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: root.itemId,
      sourceOccurrenceId: root.occurrenceId,
      build: { quantity: 4 },
    }),
  );
  const spare = ok(
    await f.call("/items/" + part.itemId + "/placements", "POST", {
      build: { quantity: 0, unit: "rolls" },
    }),
  );
  const other = await libraryDirectory(f.db, "other-owner", target.projectId);
  assert.deepEqual(other.items, []);
  assert.deepEqual(other.projects, []);
  assert.deepEqual(other.libraryLinks, []);
  const { uses } = await entry(f, part);
  assert.equal(uses.length, 3);
  const amounts = (use) => [use.quantity, use.effectiveQuantity, use.unit];
  assert.deepEqual(
    amounts(uses.find((u) => u.occurrenceId === part.occurrenceId)),
    [0.125, 0.9375, "m"],
  );
  assert.deepEqual(
    amounts(uses.find((u) => u.projectId === target.projectId)),
    [0.125, 1.25, "m"],
  );
  assert.deepEqual(
    amounts(uses.find((u) => u.occurrenceId === spare.occurrenceId)),
    [0, 0, "rolls"],
  );
  ok(await f.call("/occurrences/" + root.occurrenceId + "/archive", "POST"));
  const current = await entry(f, part);
  assert.equal(current.occurrenceId, spare.occurrenceId);
  assert.equal(current.archived, false);
  assert.deepEqual(
    current.uses.map((use) => use.effectiveQuantity).sort(),
    [0, 1.25],
  );
});

test("a zero-quantity assembly keeps its active child’s per-assembly quantity", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const root = await f.add("Rack", { assembly: true, quantity: 0 });
  const part = await f.add("Bracket", {
    parent: root.occurrenceId,
    quantity: 6,
  });
  const item = await entry(f, part);
  assert.equal(Object.hasOwn(item, "fields"), false);
  assert.equal(item.uses.length, 1);
  assert.equal(item.uses[0].quantity, 6);
  assert.equal(item.uses[0].effectiveQuantity, 0);
});
