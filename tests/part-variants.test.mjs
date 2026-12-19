import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { ok, destination } from "./helpers/project-destination.mjs";
import {
  projectManifest,
  validateManifest,
} from "../functions/api/project-backup.js";
import { modificationInputs } from "../assets/project-bom-model.js";
import { itemTypeLabel } from "../assets/system-labels.js";

async function sample(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const original = await f.add("Pilot bore housing", {
    short_name: "Housing",
    fields: {
      supply: "purchased",
      purchase_type: "off_the_shelf",
      manufacturer: "Sample",
      mpn: "P-42",
      specs: [{ field_id: "width", label: "Width", value: 23, unit: "mm" }],
    },
  });
  const action = (action, props = {}, options = {}) =>
    f.call(
      "/items/" + original.itemId + "/variants",
      "POST",
      { occurrenceId: original.occurrenceId, action, ...props },
      options,
    );
  const current = async () => ok(await f.call("/state"));
  const find = async ({ itemId }) =>
    (await current()).libraryItems.find((r) => r.itemId === itemId);
  return { f, original, action, current, find };
}
test("a configuration is a distinct library entry, with a unique number and no implied BOM demand", async (t) => {
  const { f, action, original, current, find } = await sample(t);
  const before = await find(original);
  ok(await action("enable", { material: "Aluminum", label: "Standard" }));
  const op = { operationId: crypto.randomUUID() };
  const data = {
    label: "Compact",
    dimensions: "12 × 6 mm",
    part_number: "V-2",
  };
  const compact = ok(await action("add", data, op));
  assert.deepEqual(ok(await action("add", data, op)), compact);
  const a = await find(original),
    b = await find(compact);
  assert.equal(a.part_number, before.part_number);
  assert.equal(a.variant.familyId, b.variant.familyId);
  assert.equal(b.variant.material, "Aluminum");
  assert.equal(b.variant.dimensions, data.dimensions);
  assert.equal(b.part_number, "V-2");
  assert.equal(b.name, "Housing - Compact");
  assert.equal(b.standalone, true);
  assert.deepEqual(b.uses, []);
  assert.equal((await current()).occurrences.length, 1);
  assert.equal(
    (await action("add", { label: "Other", part_number: "v-002" })).status,
    409,
  );
  assert.equal((await action("add", { label: " COMPACT " })).status, 409);
  assert.equal((await action("edit", { label: "Compact" })).status, 409);
  assert.equal((await action("disable")).status, 409);
  assert.equal(
    (await action("add", { label: "Other", name: before.name })).status,
    409,
  );
  ok(
    await action("add", {
      label: "Other",
      name: before.name,
      confirmDuplicateName: true,
    }),
  );
  assert.equal((await current()).libraryItems.length, 3);
  ok(await action("edit", { label: "Standard", dimensions: "44 mm" }));
  assert.equal((await find(original)).revision_level, 2);
  assert.equal((await find(compact)).revision_level, 1);
  const other = await destination(f, { id: "unrelated" });
  assert.equal((await other.state()).libraryItems.length, 0);
});
test("modifications pin a single input revision, preserve supplier facts and prevent erasing the source", async (t) => {
  const { f, action, original, find, current } = await sample(t);
  ok(await action("enable", { material: "Steel", dimensions: "Ø8" }));
  const mod = ok(
    await action("modify", {
      name: "Rebored housing",
      dimensions: "Ø10",
      modifiedBy: "vendor",
    }),
  );
  ok(await action("edit", { dimensions: "Ø9" }));
  const result = await find(mod),
    frozen = result.variant.original;
  assert.equal(itemTypeLabel(result), "Modification");
  assert.equal(frozen.source, "Purchased off the shelf");
  assert.equal(frozen.mpn, "P-42");
  assert.equal(frozen.specs[0].value, "23");
  assert.equal(frozen.dimensions, "Ø8");
  assert.equal(frozen.revision_level, 1);
  assert.equal((await find(original)).revision_level, 2);
  const preview = ok(
    await f.call("/occurrences/" + original.occurrenceId + "/delete-preview"),
  );
  assert.equal(preview.allowed, false);
  assert.match(preview.reason, /modification/i);
  assert.equal(
    (await f.call("/delete", "POST", { name: "Mixed assembly" })).status,
    409,
  );
  const manifest = await projectManifest(f.db, { id: mod.projectId });
  validateManifest(manifest, mod.projectId);
  const fields = JSON.parse(manifest.tables.items[0].fields);
  assert.equal(fields.purchase_type, "made_to_order");
  assert.deepEqual(fields.variant.original, frozen);
  const item = { fields };
  assert.deepEqual(
    modificationInputs([
      { item, quantity: 6, unit: "pcs" },
      { item, quantity: 4, unit: "pcs" },
      { item, quantity: 2, unit: "m" },
    ]).map((r) => r.quantity),
    [10, 2],
  );
  assert.equal((await current()).libraryItems.length, 2);
});
test("the configuration switch can be turned off for a single size without losing saved dimensions", async (t) => {
  const { f, action, original, find } = await sample(t);
  ok(await action("enable", { dimensions: "Ø12 × 30" }));
  ok(await action("disable"));
  const item = await find(original);
  assert.equal(item.variant.familyId, undefined);
  assert.equal(item.variant.dimensions, "Ø12 × 30");
  const bad = {
    name: "Forged relationship",
    fields: { variant: { familyId: crypto.randomUUID(), label: "Other" } },
  };
  assert.equal((await f.call("/items", "POST", { details: bad })).status, 400);
  assert.equal(
    (
      await f.call("/items/" + original.itemId, "PATCH", {
        occurrenceId: original.occurrenceId,
        details: { ...bad, part_number: item.part_number },
      })
    ).status,
    409,
  );
  const tool = await f.add("Gauge", { is_tool: true });
  assert.equal(
    (
      await f.call("/items/" + tool.itemId + "/variants", "POST", {
        action: "enable",
        occurrenceId: tool.occurrenceId,
      })
    ).status,
    400,
  );
});
