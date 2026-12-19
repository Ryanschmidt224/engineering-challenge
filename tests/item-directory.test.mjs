import test from "node:test";
import assert from "node:assert/strict";
import { directoryRows, sortDirectory } from "../assets/item-directory.js";

const use = (projectName, quantity, unit = "pcs", factor = 1) => ({
  projectName,
  projectId: projectName,
  quantity,
  effectiveQuantity: quantity * factor,
  unit,
});
const item = (n, name, uses, revision_level = 1, kind = "part") => ({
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
  ),
  item(20, "Washer", [use("Mill", 2), use("Mill", 3)], 2),
  item(10, " HOUSING  ", [], 26),
  item(11, "Program", [], 1, "code"),
  item(100, "Bar", [use("Stock", 2, "in"), use("Spare", 0.7, "m")]),
];
const order = (rows, key, reverse = false) =>
  sortDirectory(rows, key, reverse).map((r) => r.number);
test("quantities sum active placement totals by unit with precise project filtering", () => {
  const rows = directoryRows(items);
  assert.deepEqual(
    rows.map((r) => r.quantity),
    ["10", "5", "0", "—", "2 in · 0.7 m"],
  );
  assert.equal(rows[0].where, "Lathe, Mill");
  assert.equal(rows[1].where, "Mill");
  assert.deepEqual(
    directoryRows(items, { projectId: "Mill" }).map((r) => r.quantity),
    ["7", "5"],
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
