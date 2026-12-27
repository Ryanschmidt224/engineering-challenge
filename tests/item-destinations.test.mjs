import { assemblyOptions } from "../assets/item-placement.js";
import assert from "node:assert/strict";
import test from "node:test";
import { libraryDirectory } from "../functions/api/item-library.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture } from "./helpers/project-engine.mjs";

test("Items offers each active subassembly placement in tree order and preserves parent and sibling identity", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const read = () => libraryDirectory(f.db, f.owner.id);
  assert.deepEqual((await read()).projects[0].assemblies, []);
  const rack = await f.add("Rack", { assembly: true, quantity: 3 });
  const bench = await f.add("Bench", { assembly: true });
  const tray = await f.add("Tray", {
    assembly: true,
    parent: rack.occurrenceId,
  });
  const pin = await f.add("Pin", { parent: tray.occurrenceId, quantity: 2 });
  const spare = ok(
    await f.call("/items/" + pin.itemId + "/placements", "POST", {
      parentId: tray.occurrenceId,
      build: { quantity: 4 },
    }),
  );
  ok(
    await f.call("/occurrences/" + pin.occurrenceId + "/reorder", "POST", {
      ids: [spare.occurrenceId, pin.occurrenceId],
    }),
  );
  const second = ok(
    await f.call("/items/" + tray.itemId + "/placements", "POST", {
      parentId: rack.occurrenceId,
      sourceOccurrenceId: tray.occurrenceId,
    }),
  );
  const root = ok(await f.call("/items/" + pin.itemId + "/placements", "POST"));
  const archived = await f.add("Old rack", { assembly: true });
  await f.add("Old tray", { assembly: true, parent: archived.occurrenceId });
  ok(
    await f.call("/occurrences/" + archived.occurrenceId + "/archive", "POST"),
  );

  const {
    projects: [project],
    items,
  } = await read();
  assert.deepEqual(
    project.assemblies.map(({ id, parentId, itemId }) => [
      id,
      parentId,
      itemId,
    ]),
    [
      [rack.occurrenceId, null, rack.itemId],
      [tray.occurrenceId, rack.occurrenceId, tray.itemId],
      [second.occurrenceId, rack.occurrenceId, tray.itemId],
      [bench.occurrenceId, null, bench.itemId],
    ],
  );
  const uses = items.find((item) => item.itemId === pin.itemId).uses;
  assert.equal(
    uses.find((use) => use.occurrenceId === root.occurrenceId).parentId,
    null,
  );
  assert.equal(
    uses.filter((use) => use.parentId === second.occurrenceId).length,
    2,
  );
  assert.deepEqual(
    uses
      .filter((use) => use.parentId === tray.occurrenceId)
      .map((use) => [
        use.occurrenceId,
        use.sortOrder,
        use.quantity,
        use.effectiveQuantity,
      ]),
    [
      [spare.occurrenceId, 0, 4, 12],
      [pin.occurrenceId, 1, 2, 6],
    ],
  );
  const workspace = await libraryDirectory(f.db, f.owner.id, f.projectId);
  assert.equal(Object.hasOwn(workspace.projects[0], "assemblies"), false);
  assert.ok(
    workspace.items.every((item) =>
      item.uses.every(
        (use) =>
          !("parentName" in use || "parentNumber" in use || "sortOrder" in use),
      ),
    ),
  );
  // Both trays use the same definition. Each pin still points to the
  // exact tray occurrence so Used in can reconstruct the higher path.
  const trayId = workspace.items.find((i) => i.itemId === tray.itemId).partId;
  const placements = workspace.items.find((i) => i.itemId === pin.itemId).uses;
  for (const row of placements) {
    if (row.occurrenceId === root.occurrenceId) {
      assert.equal("parentId" in row, false);
      assert.equal("parentPartId" in row, false);
      continue;
    }
    assert.equal(row.parentPartId, trayId);
    assert.equal(
      row.parentId,
      [spare.occurrenceId, pin.occurrenceId].includes(row.occurrenceId)
        ? tray.occurrenceId
        : second.occurrenceId,
    );
  }
  assert.equal(placements.length, 5);
  assert.equal(workspace.libraryRevision, (await read()).libraryRevision);
});

test("Items uses the destination project's pinned label and local IDs after the original is revised", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const rack = await f.add("Rack", { assembly: true });
  const part = await f.add("Shelf", { parent: rack.occurrenceId });
  const target = await destination(f);
  const pinned = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: rack.itemId,
      sourceOccurrenceId: rack.occurrenceId,
    }),
  );
  const number = (await target.state()).items.find(
    (row) => row.id === pinned.itemId,
  ).part_number;
  ok(
    await f.call("/items/" + rack.itemId + "/revisions", "POST", {
      occurrenceId: rack.occurrenceId,
      details: { name: "Updated rack", is_assembly: true, part_number: number },
    }),
  );
  const { projects, items } = await libraryDirectory(f.db, f.owner.id);
  assert.equal(
    projects.find((p) => p.id === f.projectId).assemblies[0].name,
    "Updated rack",
  );
  assert.deepEqual(projects.find((p) => p.id === target.projectId).assemblies, [
    {
      id: pinned.occurrenceId,
      parentId: null,
      itemId: pinned.itemId,
      name: "Rack",
      part_number: number,
    },
  ]);
  assert.equal(
    items
      .find((i) => i.itemId === part.itemId)
      .uses.find((use) => use.projectId === target.projectId).parentId,
    pinned.occurrenceId,
  );
  assert.deepEqual((await libraryDirectory(f.db, "other-owner")).projects, []);
});

test("repeated siblings have distinct paths, and an assembly cannot be placed under itself or a descendant", () => {
  const branch = (id, parentId = null) => ({
    id,
    parentId,
    itemId: parentId ? "jaw" : "fixture",
    part_number: parentId ? "J1" : "F1",
    name: parentId ? "Jaw" : "Fixture",
  });
  const project = {
    id: "shop",
    assemblies: [
      branch("left"),
      branch("a", "left"),
      branch("right"),
      branch("b", "right"),
    ],
  };
  const labels = assemblyOptions(project, {});
  assert.deepEqual(
    labels.map((r) => r.value),
    ["left", "a", "right", "b"],
  );
  assert.match(labels[1].label, /1 of 2.*Fixture.*Jaw/);
  assert.match(labels[3].label, /2 of 2.*Fixture.*Jaw/);
  const fixture = {
    is_assembly: true,
    uses: [{ projectId: "shop", itemId: "fixture" }],
  };
  assert.deepEqual(assemblyOptions(project, fixture), []);
  const jaw = {
    is_assembly: true,
    uses: [
      { projectId: "other", itemId: "fixture" },
      { projectId: "shop", itemId: "jaw" },
    ],
  };
  assert.deepEqual(
    assemblyOptions(project, jaw).map((r) => r.value),
    ["left", "right"],
  );
});
