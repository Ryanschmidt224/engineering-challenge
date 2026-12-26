import { componentScope } from "../assets/component-tree-model.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  projectTree,
  placementMovePlan,
} from "../assets/project-tree-model.js";
import { engineFixture } from "./helpers/project-engine.mjs";
import { treeDropPlan } from "../assets/project-tree-drag.js";
const tree = () =>
  projectTree(
    [
      { id: "a", name: "A", is_assembly: true },
      { id: "b", name: "B", is_assembly: true },
      { id: "p", name: "Part" },
    ],
    [
      { id: "root", item_id: "a", parent_id: null, sort_order: 0 },
      { id: "nested", item_id: "b", parent_id: "root", sort_order: 0 },
      { id: "one", item_id: "p", parent_id: "root", sort_order: 1 },
      { id: "two", item_id: "p", parent_id: "root", sort_order: 2 },
    ],
  );
test("drag reorder supplies each sibling exactly once and ignores an unchanged order", () => {
  assert.deepEqual(treeDropPlan(tree(), "two", "one", "before").data.ids, [
    "nested",
    "two",
    "one",
  ]);
  assert.equal(treeDropPlan(tree(), "one", "two", "before"), null);
});
test("drag into an assembly uses one existing move command without changing build values", () => {
  assert.deepEqual(treeDropPlan(tree(), "one", "nested"), {
    path: "/occurrences/one",
    method: "PATCH",
    data: { parentId: "nested", sortOrder: 0 },
  });
  assert.equal(treeDropPlan(tree(), "one", "root"), null);
  assert.equal(treeDropPlan(tree(), "one", null).data.parentId, null);
});
test("drag rejects descendants and leaf destinations but accepts precise root gaps", () => {
  assert.throws(
    () => treeDropPlan(tree(), "root", "nested"),
    /cannot contain itself/,
  );
  assert.throws(() => treeDropPlan(tree(), "nested", "one"), /subassembly/);
  assert.deepEqual(treeDropPlan(tree(), "one", "root", "after").data, {
    ids: ["one"],
    parentId: null,
    beforeId: null,
  });
  assert.equal(treeDropPlan(tree(), "root", "root"), null);
});

test("group drag uses tree order, one command, and the same rules for valid drop targets", () => {
  const selected = ["two", "one"];
  assert.deepEqual(treeDropPlan(tree(), selected, "nested", "before"), {
    path: "/occurrences/one/reorder",
    method: "POST",
    data: { ids: ["one", "two", "nested"] },
  });
  assert.deepEqual(treeDropPlan(tree(), selected, "nested"), {
    path: "/occurrences/move",
    method: "POST",
    data: { ids: selected, parentId: "nested" },
  });
  assert.equal(treeDropPlan(tree(), selected, "one", "after"), null);
  assert.throws(
    () => treeDropPlan(tree(), ["root", "two"], "nested"),
    /cannot contain itself/,
  );
  assert.deepEqual(
    treeDropPlan(tree(), ["nested", "one"], "root", "before").data,
    { ids: ["nested", "one"], parentId: null, beforeId: "root" },
  );
});

test("cross-assembly edge drops use active adjacent placements, including duplicate sort orders", () => {
  const { definitions, placements } = tree();
  const t = projectTree(
    [...definitions.values()],
    [
      ...placements.values(),
      ...["aa", "bb", "cc"].map((id) => ({
        id,
        item_id: "p",
        parent_id: "nested",
        sort_order: 2,
        removed_at: id === "bb" ? 123 : null,
      })),
    ],
  );
  const plan = treeDropPlan(t, "two", "aa", "after");
  assert.deepEqual(plan, {
    path: "/occurrences/move",
    method: "POST",
    data: { ids: ["two"], parentId: "nested", beforeId: "cc" },
  });
  assert.deepEqual(treeDropPlan(t, "two", "cc", "before"), plan);
  assert.equal(treeDropPlan(t, "two", "cc", "after").data.beforeId, null);
  assert.throws(
    () => placementMovePlan(t, ["two"], "nested", "bb"),
    /active sibling/,
  );
  assert.throws(
    () => placementMovePlan(t, ["two"], "nested", "one"),
    /active sibling/,
  );
  assert.throws(
    () => placementMovePlan(t, ["two", "aa"], "nested", "aa"),
    /active sibling/,
  );
  assert.throws(
    () => treeDropPlan(t, "root", "aa", "before"),
    /cannot contain itself/,
  );
  const { positions, moved } = placementMovePlan(
    t,
    ["two", "aa", "one"],
    "nested",
    "cc",
  );
  assert.equal(moved, 3);
  assert.deepEqual(
    positions.map((row) => row.id),
    ["aa", "one", "two", "cc"],
  );
  assert.deepEqual(
    positions.map((row) => row.sortOrder),
    [0, 1, 2, 3],
  );
  assert.deepEqual(placementMovePlan(t, ["one"], "root", "two"), {
    positions: [],
    moved: 0,
  });
});

test("a single guarded command inserts selected rows, preserves descendants and undoes displaced siblings", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const state = async () => (await f.call("/state")).result;
  const { occurrenceId: parentId } = await f.add("Drive", { assembly: true });
  const { occurrenceId: first } = await f.add("Motor", { parent: parentId });
  const { occurrenceId: last } = await f.add("Pin", { parent: parentId });
  const { occurrenceId: group } = await f.add("Carrier", { assembly: true });
  const { occurrenceId: child } = await f.add("Bearing", { parent: group });
  const { occurrenceId: plate } = await f.add("Plate", { quantity: 5 });
  const before = await state();
  const ordered = (rows) =>
    rows
      .filter((r) => r.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((r) => r.id);
  const body = { ids: [plate, child, group], parentId, beforeId: last };
  const token = { revision: f.revision(), operationId: crypto.randomUUID() };
  const move = (data, opts) => f.call("/occurrences/move", "POST", data, opts);
  assert.equal((await move({ ...body, beforeId: child })).status, 400);
  assert.equal(
    (await move({ ...body, beforeId: crypto.randomUUID() })).status,
    400,
  );
  assert.equal((await move({ ...body, ids: [parentId] })).status, 400);
  assert.deepEqual(await state(), before);
  const result = await move(body, token);
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.result.moved, 2);
  assert.deepEqual(await move(body, token), result);
  assert.equal((await move(body, { revision: token.revision })).status, 409);
  const after = await state();
  assert.deepEqual(ordered(after.occurrences), [first, group, plate, last]);
  assert.equal(after.occurrences.find((r) => r.id === plate).quantity, 5);
  assert.equal(after.occurrences.find((r) => r.id === child).parent_id, group);
  assert.deepEqual(after.items, before.items);
  const undo = await f.call("/occurrences/undo-move", "POST", {
    moveId: result.result.moveId,
  });
  assert.equal(undo.status, 200);
  assert.equal(undo.result.moved, 2);
  assert.deepEqual((await state()).occurrences, before.occurrences);

  const edit = (beforeId) =>
    f.call("/occurrences/" + plate, "PATCH", {
      parentId,
      beforeId,
      build: { quantity: 7 },
    });
  assert.equal((await edit(child)).status, 400);
  assert.deepEqual((await state()).occurrences, before.occurrences);
  assert.equal((await edit(last)).status, 200);
  const placed = await state();
  assert.deepEqual(ordered(placed.occurrences), [first, plate, last]);
  assert.equal(placed.occurrences.find((r) => r.id === plate).quantity, 7);
  assert.equal((await edit(last)).result.revision, placed.project.revision);
});

test("standalone BOM moves cannot escape the current root or edit a pinned branch", () => {
  const state = {
    project: { id: "space" },
    librarySpace: true,
    items: [
      ["root", true],
      ["linked", true],
      ["child", false],
      ["washer", false],
      ["other", true],
    ].map(([id, is_assembly]) => ({ id, is_assembly, kind: "part" })),
    occurrences: [
      ["root", null],
      ["linked", "root"],
      ["child", "linked"],
      ["washer", "root"],
      ["other", null],
    ].map(([id, parent_id], sort_order) => ({
      id,
      item_id: id,
      parent_id,
      sort_order,
    })),
    libraryLinks: [
      {
        item_id: "linked",
        source_project_id: "elsewhere",
        source_item_id: "original",
      },
      {
        item_id: "child",
        source_project_id: "elsewhere",
        source_item_id: "inset",
      },
    ],
    libraryItems: [
      { projectId: "elsewhere", itemId: "original", partId: "source" },
    ],
  };
  const scoped = componentScope(state, "root");
  assert.equal(scoped.entries.get("linked").source.partId, "source");
  assert.equal(scoped.entries.has("other"), false);
  for (const args of [
    ["washer", "other", "inside"],
    ["washer", "root", "before"],
    ["root", "washer", "after"],
    ["washer", "linked", "inside"],
    ["washer", "child", "before"],
    ["child", "root", "inside"],
  ]) {
    assert.throws(() => scoped.drop(...args), /editable assembly/);
  }
  assert.deepEqual(scoped.drop("washer", "linked", "before").data.ids, [
    "washer",
    "linked",
  ]);
  assert.throws(() => scoped.removal("root"), /choose a component/i);
  assert.throws(() => scoped.removal("child"), /choose a component/i);
  assert.equal(scoped.removal("washer").detach, true);
  assert.equal(scoped.removal("linked").detach, false);
  assert.throws(
    () =>
      componentScope({ ...state, librarySpace: false }, "root").removal(
        "washer",
      ),
    /only original/,
  );
});
