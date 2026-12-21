import test from "node:test";
import assert from "node:assert/strict";
import { stockQuantities } from "../assets/project-bom-inventory.js";
import { bomModel, filterBOM } from "../assets/project-bom-model.js";
import { projectBOM } from "../assets/project-tree-model.js";

function item(id, name, extra = {}) {
  return { id, name, part_number: id, kind: "part", fields: {}, ...extra };
}

function use(id, item_id, parent_id = null, quantity = 1, extra = {}) {
  return {
    id,
    item_id,
    parent_id,
    quantity,
    unit: "pcs",
    build_status: "complete",
    sort_order: 0,
    ...extra,
  };
}

function fixture() {
  return {
    items: [
      item("MF10", "Socket head cap screw", {
        fields: {
          manufacturer: "Acme",
          mpn: "AX-4",
          description: "Black oxide",
          specs: [
            { label: "Length", value: 12, unit: "mm" },
            { label: "Pitch", value: 0.7, unit: "mm" },
          ],
        },
      }),
      item("MF2", "Drive", { is_assembly: true }),
      item("MF1", "Frame", { is_assembly: true }),
      item("MF20", "Hex key", { is_tool: true }),
      item("MF21", "Drawing", { kind: "document" }),
      item("MF22", "Program", { kind: "code" }),
    ],
    occurrences: [
      use("frame", "MF1", null, 3),
      use("drive", "MF2", "frame", 2),
      use("a", "MF10", "drive", 4, { attention: 1 }),
      use("b", "MF10", "frame", 2, { build_status: "ordered", hidden: 1 }),
      use("pack", "MF10", "drive", 0, { unit: "box" }),
      use("tool-a", "MF20", "drive"),
      use("tool-b", "MF20", "frame"),
      use("drawing", "MF21", "drive"),
      use("code", "MF22"),
      use("archived", "MF1", null, 10, { removed_at: "2026-10-01" }),
      use("old-tool", "MF20", "archived"),
      use("old-part", "MF10", "archived"),
    ],
  };
}

test("BOM rows keep existing totals, parent multipliers and separate units, including zero", () => {
  const state = fixture(),
    before = structuredClone(state),
    { rows } = bomModel(state),
    materials = filterBOM(rows);
  assert.deepEqual(
    materials.map(({ item, unit, quantity, placements }) => ({
      item,
      unit,
      quantity,
      placements,
    })),
    projectBOM(state.items, state.occurrences),
  );
  const [frame, drive, screw, pack] = materials;
  assert.equal(frame.usedIn, "Top level");
  assert.equal(drive.usedIn, "Frame");
  assert.equal(screw.usedIn, "2 assemblies");
  assert.equal(screw.quantity, 30);
  assert.equal(screw.status, "mixed");
  assert.equal(screw.attention, true);
  assert.equal(Object.hasOwn(screw, "hidden"), false);
  assert.deepEqual(
    screw.uses.map(({ placement, location, multiplier, total }) => [
      placement.id,
      location,
      multiplier,
      total,
    ]),
    [
      ["a", "Frame / Drive", 6, 24],
      ["b", "Frame", 3, 6],
    ],
  );
  assert.equal(pack.material, true);
  assert.equal(pack.quantity, 0);
  assert.equal(pack.uses[0].multiplier, 6);
  assert.equal(pack.usedIn, "Drive");
  assert.deepEqual(state, before);
});

test("All items groups extras, excludes archived branches and honors the chosen subassembly", () => {
  const state = fixture(),
    { rows } = bomModel(state);
  const extras = filterBOM(rows, { scope: "all" }).filter(
    (row) => !row.material,
  );
  assert.deepEqual(
    extras.map(({ category, quantity, placements }) => [
      category,
      quantity,
      placements,
    ]),
    [
      ["tool", null, ["tool-a", "tool-b"]],
      ["document", null, ["drawing"]],
      ["code", null, ["code"]],
    ],
  );
  const scoped = bomModel(state, "drive").rows;
  assert.deepEqual(
    scoped.map((row) => row.placements),
    [["drive"], ["a"], ["pack"], ["tool-a"], ["drawing"]],
  );
  assert.equal(scoped[1].quantity, 24);
  assert.equal(scoped[1].status, "complete");
  assert.deepEqual(bomModel(state, "archived").rows, []);
});

test("Parts filters match any placement without changing the BOM quantity, status or order", () => {
  const { rows } = bomModel(fixture());
  const options = {
    status: "ordered",
    kind: "part",
    long: true,
    query: "  acME  AX-4  BLACK  length 12 mm  mf10  screw ",
  };
  const selected = filterBOM(rows, options);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].quantity, 30);
  assert.equal(selected[0].status, "mixed");
  assert.deepEqual(selected[0].placements, ["a", "b"]);
  assert.equal(selected[0].specifications, "Length: 12 mm; Pitch: 0.7 mm");
  assert.deepEqual(filterBOM(rows, { status: "mixed" }), selected);
  assert.deepEqual(filterBOM(rows, { kind: "tool" }), []);
  assert.deepEqual(
    filterBOM(rows, { scope: "all", kind: "tool" }).map((r) => r.item.name),
    ["Hex key"],
  );
  assert.deepEqual(
    filterBOM(rows, { sort: "name", kind: "assembly" }).map((r) => r.item.name),
    ["Drive", "Frame"],
  );
  assert.equal(rows[0].item.name, "Frame");
});

test("Manufacturer fields and part source follow Workshop selections and explicit part choices", () => {
  const state = fixture();
  state.selections = [{ id: "MF10" }];
  const fields = state.items[0].fields;
  function read() {
    const row = bomModel(state).rows.find((r) => r.item.id === "MF10");
    return [row.source, row.manufacturer, row.mpn];
  }
  assert.deepEqual(read(), ["Purchased from outside vendor", "Acme", "AX-4"]);
  fields.supply = "made";
  assert.deepEqual(read(), ["Made in house", "", ""]);
  fields.supply = "purchased";
  fields.purchase_type = "made_to_order";
  assert.deepEqual(read(), ["Made to order by vendor", "Acme", "AX-4"]);
});

test("shortages respect each row, fractional quantities and excess stock", () => {
  const stock = { onHand: 1.1, onOrder: 0.2 };
  assert.deepEqual(stockQuantities(2, stock), {
    "On hand": 1.1,
    Reserved: 0,
    Available: 1.1,
    "In production": 0,
    "On order": 0.2,
    Shortage: 0.7,
  });
  assert.deepEqual(
    stockQuantities(10, {
      onHand: 8,
      reserved: 6,
      inProduction: 2,
      onOrder: 1,
    }),
    {
      "On hand": 8,
      Reserved: 6,
      Available: 2,
      "In production": 2,
      "On order": 1,
      Shortage: 5,
    },
  );
  assert.equal(stockQuantities(2, stock).Shortage, 0.7);
  assert.equal(stockQuantities(1, stock).Shortage, 0);
  assert.equal(stockQuantities(0, stock).Shortage, 0);
  assert.equal(
    stockQuantities(0.1 + 0.2, { onHand: 0.1, onOrder: 0.2 }).Shortage,
    0,
  );
  assert.equal(stockQuantities(0.00001).Shortage, 0.00001);
  assert.equal(
    stockQuantities(1000000000, { onHand: 999999999.9999 }).Shortage,
    0.0001,
  );
});

test("legacy software quantities and units never split the software item", () => {
  const state = fixture();
  state.occurrences.push(use("copy", "MF22", "frame", 4, { unit: "each" }));
  const software = bomModel(state).rows.filter(
    (row) => row.category === "code",
  );
  assert.equal(software.length, 1);
  assert.equal(software[0].unit, "");
  assert.equal(software[0].quantity, null);
  assert.deepEqual(software[0].placements, ["code", "copy"]);
});
