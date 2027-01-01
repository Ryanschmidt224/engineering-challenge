import { test } from "node:test";
import assert from "node:assert/strict";
import { designRows } from "../assets/development-rows.js";
import { directoryRows } from "../assets/item-directory.js";

const root = {
  id: "D-1",
  name: "Guide",
  root: true,
  version: "v1",
  details: { part_number: "HP100" },
  devRevision: 2,
};
const child = {
  id: "D-2",
  name: "Jaw",
  version: "v2",
  details: { part_number: "HP101" },
  devRevision: 3,
  qty: 3,
};
const ref = { id: "D-3", name: "Pin", version: "v3", ref: "pin", qty: 6 };
const space = {
  id: "fixture",
  name: "Guide",
  items: [root, child, ref],
  releases: [
    {
      parts: [
        { version: "v2", partId: "jaw" },
        { version: "v3", partId: "pin" },
      ],
    },
  ],
};

test("Only pending definitions join All parts and none receive stock or production IDs", () => {
  const items = designRows(space);
  assert.equal(items.length, 1);
  const [row] = directoryRows(items, { type: "Subassembly", rev: "X2" });
  assert.equal(row.number, "HP100-Dev");
  assert.equal(row.item.partId, undefined);
  assert.equal(row.qty, null);
  assert.equal(row.item.development.draft, true);
  assert.equal(
    new URLSearchParams(row.item.development.href.split("?")[1]).get("draft"),
    root.id,
  );
});
test("A reference and a released component keep inventory separate from per-build quantities", () => {
  const catalog = new Map([
    [
      "pin",
      { part_number: "PN123", revision_level: 2, stock: [{ quantity: 18 }] },
    ],
  ]);
  const rows = directoryRows(designRows(space, null, catalog));
  assert.deepEqual(
    rows.map((row) => row.revisionLabel),
    ["X2", "A", "B"],
  );
  assert.deepEqual(
    rows.map((row) => row.item.development.draft),
    [true, false, false],
  );
  assert.equal(rows[2].qty, 18);
  assert.equal(rows[2].item.uses[0].quantity, 6);
  assert.equal(rows[2].number, "PN123");
  assert.equal(
    rows[2].item.uses[0].development,
    "/items.html?view=development&design=fixture",
  );
});
test("Historical designs show the release state recorded at close", () => {
  const past = { dev: 1, items: [root, child], released: [] };
  const [, jaw] = directoryRows(designRows(space, past, new Map()));
  assert.equal(jaw.revisionLabel, "X3");
  assert.equal(jaw.number, "HP101-Dev");
  assert.match(jaw.item.development.href, /dev=1/);
});
