import test from "node:test";
import assert from "node:assert/strict";
import {
  availableComponents,
  inComponentScope,
} from "../assets/component-sources.js";
import {
  stockClassificationKey,
  classifyStock,
} from "../assets/stock-classification.js";
import { libraryPlacement } from "../assets/project-library-choice.js";
import { placementTargets } from "../assets/item-placement.js";

function definition(itemId, extra = {}) {
  return {
    partId: itemId,
    occurrenceId: itemId + "-row",
    itemId,
    kind: "part",
    projectId: "site",
    name: itemId,
    part_number: itemId,
    ...extra,
  };
}

test("component choices exclude ancestors, source of a pin, and software before applying common stock and collections", () => {
  const items = [
    definition("slide"),
    definition("bracket", { projectId: "other" }),
    definition("spacer"),
    definition("bolt"),
    definition("firmware", { kind: "code" }),
    definition("outdated", { archived: true }),
  ];
  const eligible = availableComponents(
    {
      project: { id: "site" },
      libraryItems: items,
      occurrences: [
        { id: "top", item_id: "slide" },
        { id: "lower", item_id: "pin", parent_id: "top" },
      ],
      libraryLinks: [
        {
          item_id: "pin",
          source_project_id: "other",
          source_item_id: "bracket",
        },
      ],
    },
    "lower",
  );
  assert.deepEqual(
    eligible.map((r) => r.itemId),
    ["spacer", "bolt"],
  );
  const org = {
    commonStock: ["bolt", "slide"],
    collections: [{ id: "one", partIds: ["spacer", "firmware"] }],
  };
  assert.deepEqual(inComponentScope(eligible, "collections", org, "one"), [
    items[2],
  ]);
  assert.deepEqual(inComponentScope(eligible, "stock", org), [items[3]]);
  const write = libraryPlacement(items[3], {
    parentId: "lower",
    build: { quantity: 4 },
  });
  assert.equal(write.parentId, "lower");
  assert.equal(write.autoAssembly, true);
  assert.equal(write.sourcePartId, "bolt");
  assert.equal(write.build.quantity, 4);
  assert.equal(
    Object.hasOwn(
      libraryPlacement(items[3], { parentId: null, build: {} }),
      "autoAssembly",
    ),
    false,
  );
});

test("an automatic assembly with only archived components remains available as a part", () => {
  const former = definition("plate", {
    is_assembly: true,
    effectiveAssembly: false,
  });
  const current = definition("clamp", { is_assembly: true });
  const state = { occurrences: [], libraryItems: [former, current] };
  assert.deepEqual(availableComponents(state, null), [former, current]);
  assert.deepEqual(availableComponents(state, null, { assembly: true }), [
    current,
  ]);
});

test("standalone parents keep independent destinations even when they share a storage revision", () => {
  const items = ["plate", "ring", "bracket"].map((id) =>
    definition(id, { destinationRevision: "same" }),
  );
  const options = placementTargets(new Map(), items, items[0]);
  assert.equal(options.size, 2);
  assert.equal(options.get("part:ring").parentId, "ring-row");
  assert.equal(options.get("part:bracket").parentId, "bracket-row");
  assert(!options.has("part:plate"));
});

test("marking common stock preserves saved groupings, order settings and distinct part identities", () => {
  const state = {
    partAliases: { "area/one": "part1", "area/two": "part2" },
    stockAliases: { "area/one": "catalog-x" },
  };
  const item = { productId: "catalog-x", minStock: 22, targetStock: 36 };
  assert.equal(stockClassificationKey(item, state), "part1");
  state.stockAliases["area/two"] = "catalog-x";
  assert.equal(stockClassificationKey(item, state), "");
  assert.equal(
    stockClassificationKey({ ...item, partId: "part2" }, state),
    "part2",
  );
  assert.equal(
    stockClassificationKey({ productId: "unlinked" }, state),
    "catalog:unlinked",
  );
  assert.equal(stockClassificationKey({ name: "Inventory only" }, state), "");
  const original = {
    pinned: ["part1"],
    collections: [{ id: "a", partIds: ["part2"] }],
    commonStock: ["part1"],
  };
  const saved = classifyStock(original, "part2", true);
  assert.deepEqual(saved.commonStock, ["part1", "part2"]);
  assert.deepEqual(classifyStock(saved, "part2", false), original);
  assert.deepEqual(original.commonStock, ["part1"]);
  assert.equal(item.minStock, 22);
  assert.equal(item.targetStock, 36);
});
