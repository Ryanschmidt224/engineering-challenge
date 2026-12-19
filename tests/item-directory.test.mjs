import test from "node:test";
import assert from "node:assert/strict";
import {
  directoryRows,
  membershipTarget,
  sortDirectory,
} from "../assets/item-directory.js";

const use = (projectName, quantity, unit = "pcs", factor = 1) => ({
  projectName,
  projectId: projectName,
  quantity,
  effectiveQuantity: quantity * factor,
  unit,
});
const stock = (quantity, unit = "pcs") => ({ quantity, unit });
const item = (n, name, uses, revision_level = 1, kind = "part", balances) => ({
  stock: balances,
  name,
  part_number: "IT" + n,
  kind,
  revision_level,
  uses,
});
const items = [
  item(
    2,
    "Housing",
    [use("Mill", 2, "pcs", 3), use("Mill", 1), use("Lathe", 3)],
    28,
    "part",
    [stock(12)],
  ),
  item(20, "Washer", [use("Mill", 2), use("Mill", 3)], 2, "part", [stock(2)]),
  item(10, " HOUSING  ", [], 26, "part", [stock(0)]),
  item(11, "Program", [], 1, "code", [stock(1)]),
  item(100, "Bar", [use("Stock", 2, "in"), use("Spare", 0.7, "m")], 1, "part", [
    stock(1.25, "m"),
    stock(3, "in"),
  ]),
];
const order = (rows, key, reverse = false) =>
  sortDirectory(rows, key, reverse).map((r) => r.number);
test("on-hand quantities are independent of placement demand and project filters", () => {
  const rows = directoryRows(items);
  assert.deepEqual(
    rows.map((r) => r.quantity),
    ["12", "2", "0", "—", "3 in · 1.25 m"],
  );
  assert.equal(rows[0].where, "Lathe, Mill");
  assert.equal(rows[1].where, "Mill");
  assert.deepEqual(
    directoryRows(items, { projectId: "Mill" }).map((r) => r.quantity),
    ["12", "2"],
  );
  assert.deepEqual(
    directoryRows(items, { filter: "one" }).map((r) => r.number),
    ["IT20"],
  );
  assert.deepEqual(
    directoryRows(items, { filter: "repeated" }).map((r) => r.number),
    ["IT2", "IT10"],
  );
  assert.equal(
    directoryRows(items, { search: "software" })[0].type,
    "Software",
  );
});
test("natural number order and revisions past Z, with nonnumeric quantities last in both directions", () => {
  const rows = directoryRows(items);
  assert.deepEqual(order(rows, "number"), [
    "IT2",
    "IT10",
    "IT11",
    "IT20",
    "IT100",
  ]);
  assert.deepEqual(order(rows, "revision", true), [
    "IT2",
    "IT10",
    "IT20",
    "IT11",
    "IT100",
  ]);
  assert.deepEqual(order(rows, "qty"), [
    "IT10",
    "IT20",
    "IT2",
    "IT11",
    "IT100",
  ]);
  assert.deepEqual(order(rows, "qty", true), [
    "IT2",
    "IT20",
    "IT10",
    "IT11",
    "IT100",
  ]);
});

test("zero balance, untracked, document and non-piece units remain distinct", () => {
  const rows = directoryRows([
    item(1, "No stock record", [use("Shop", 18)]),
    item(2, "Out of stock", [], 1, "part", [stock(0)]),
    item(3, "Blueprint", [], 1, "document", [stock(7)]),
    item(4, "Tube", [], 1, "part", [stock(0.1, "in"), stock(0.2, "in")]),
    item(5, "No active stock", [], 1, "part", []),
  ]);
  assert.deepEqual(
    rows.map((r) => r.quantity),
    ["—", "0", "—", "0.3 in", "—"],
  );
  assert.deepEqual(order(rows, "qty", true), [
    "IT4",
    "IT2",
    "IT1",
    "IT3",
    "IT5",
  ]);
});

test("Workshop search finds unplaced products and distinct numbered items sharing a catalog source", () => {
  const catalog = {
    productId: "x",
    familyName: "Cutters",
    productName: "End mill",
    manufacturer: "Acme",
    mpn: "M10",
    is_tool: true,
  };
  const placed = [
    {
      ...item(14, "Roughing mill", [use("Lathe", 1)]),
      ...catalog,
      projectId: "Lathe",
    },
    {
      ...item(11, "Finishing mill", [use("Mill", 2)]),
      ...catalog,
      projectId: "Mill",
    },
  ];
  const unplaced = {
    ...item(1, "End mill", []),
    ...catalog,
    projectId: null,
    part_number: "M10",
    productId: "y",
    itemId: "y",
  };
  const all = [...placed, unplaced, ...items];
  const rows = directoryRows(all, {
    search: "acme m10 cutters end",
    type: "Tool",
  });
  assert.deepEqual(order(rows, "number"), ["IT11", "IT14", "M10"]);
  assert.deepEqual(order(rows, "number", true), ["IT14", "IT11", "M10"]);
  assert.equal(directoryRows(all, { filter: "workshop" }).length, 3);
  assert.deepEqual(
    directoryRows(all, { filter: "unused", type: "Tool" }).map(
      (row) => row.item,
    ),
    [unplaced],
  );
  assert.equal(
    directoryRows(all, { filter: "workshop", projectId: "Mill" })[0].name,
    "Finishing mill",
  );
  assert.deepEqual(
    directoryRows(all, { selected: { itemId: "y", projectId: null } }).map(
      (row) => row.item,
    ),
    [unplaced],
  );
});

test("Workshop filtering ignores unlisted products while membership links still resolve the original", () => {
  const unlisted = {
    ...item(1, "Key", [{ ...use("Assembly", 2), itemId: "copy" }]),
    itemId: "real",
    projectId: "source",
    productId: "product",
    membershipRevision: "v1",
    workshopListed: false,
  };
  const visible = {
    ...unlisted,
    itemId: "visible",
    productId: "listed",
    workshopListed: true,
    uses: [],
  };
  const all = [unlisted, visible];
  assert.equal(directoryRows(all).length, 2);
  for (const filter of [{ filter: "workshop" }, { search: "Workshop" }])
    assert.deepEqual(
      directoryRows(all, filter).map((r) => r.item),
      [visible],
    );
  assert.equal(membershipTarget(all, "product"), unlisted);
  assert.equal(membershipTarget(all, "real", "source"), unlisted);
  assert.equal(membershipTarget(all, "copy", "Assembly"), unlisted);
  assert.equal(membershipTarget(all, "real", "other"), undefined);
});
