import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAssemblyConfig } from "../assets/assembly-config-model.js";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectTree } from "../assets/project-tree-model.js";
const uuid = () => crypto.randomUUID();
const save = (f, master, config, opts) =>
  f.call(
    "/items/" + master.itemId + "/assembly-configurations",
    "POST",
    { occurrenceId: master.occurrenceId, config },
    opts,
  );
const component = (part, quantity = 1, buildId) => ({
  occurrenceId: part.occurrenceId,
  quantity,
  ...(buildId && { buildId }),
});
const named = (name, number, ...components) => ({
  id: uuid(),
  name,
  number,
  components,
  operationIds: [],
});
const configuration = (part, ...builds) => ({
  rootId: part.occurrenceId,
  groups: [],
  blocked: [],
  builds,
  defaultId: builds[0].id,
});
const state = async (f) => ok(await f.call("/state"));

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const master = await f.add("Actuator", { assembly: true });
  const parent = master.occurrenceId;
  const bearing = await f.add("Bearing", { parent });
  const short = await f.add("Short rail", { parent });
  const long = await f.add("Long rail", { parent });
  const config = configuration(
    master,
    named("Short", "AX-01", component(short), component(bearing, 2)),
    named("Long", "AX-02", component(long), component(bearing, 4)),
  );
  config.groups.push({
    name: "Travel",
    mode: "one",
    occurrenceIds: [short.occurrenceId, long.occurrenceId],
  });
  return { f, master, short, long, bearing, config };
}

test("a design can be saved without stock, then numbered once without changing an earlier build", async (t) => {
  const { f, master, config } = await fixture(t);
  config.builds[1].number = "";
  const opts = { operationId: uuid(), revision: f.revision() };
  const initial = ok(await save(f, master, config, opts));
  assert.deepEqual(ok(await save(f, master, config, opts)), initial);
  const [first, second] = initial.config.builds;
  assert.ok(first.rootId);
  assert.equal(second.itemId, undefined);
  const original = await state(f);
  assert.equal(original.items.length, 5);
  second.number = "AX-02";
  const next = ok(await save(f, master, initial.config));
  assert.equal(next.config.builds[0].itemId, first.itemId);
  const result = await state(f);
  assert.equal(result.items.length, 6);
  assert.deepEqual(
    result.items.find((i) => i.id === first.itemId),
    original.items.find((i) => i.id === first.itemId),
  );
  assert.ok(
    result.libraryItems.find((i) => i.itemId === master.itemId).assemblyConfig
      .builds[1].itemId,
  );
  assert.equal(ok(await save(f, master, next.config)).noop, true);
  next.config.builds[0].components[0].quantity = 50;
  assert.match(
    (await save(f, master, next.config)).result.error,
    /Copy a published/,
  );
  assert.deepEqual((await state(f)).items, result.items);
});
test("invalid pairs, missing required parts, duplicate numbers and forged identities cannot partially publish", async (t) => {
  const { f, master, config, bearing, short, long } = await fixture(t);
  const extra = await f.add("Brake", { parent: master.occurrenceId });
  config.groups.push({
    name: "Extras",
    mode: "optional",
    occurrenceIds: [extra.occurrenceId],
  });
  config.blocked.push([short.occurrenceId, extra.occurrenceId]);
  config.builds[1].components.push(component(extra));
  const invalid = [
    [(b) => b[0].components.push(component(extra)), /incompatible/],
    [(b) => b[0].components.push(component(long)), /exactly one/],
    [
      (b) =>
        (b[1].components = b[1].components.filter(
          (c) => c.occurrenceId !== bearing.occurrenceId,
        )),
      /required/,
    ],
    [(b) => (b[0].components[1].quantity = 0.5), /whole pieces/],
    [(b) => (b[1].number = "ax-1"), /distinct part numbers/],
    [(b) => (b[1].itemId = uuid()), /Only publishing/],
    [(b) => b[1].operationIds.push(uuid()), /operations/],
    [(b) => (b[0].components[0].occurrenceId = uuid()), /active component/],
  ];
  const before = f.revision();
  for (const [change, message] of invalid) {
    const draft = structuredClone(config);
    change(draft.builds);
    assert.match((await save(f, master, draft)).result.error, message);
  }
  assert.equal(f.revision(), before);
  const draft = structuredClone(config);
  const part = (await state(f)).items.find((i) => i.id === bearing.itemId);
  draft.builds[1].number = part.part_number;
  assert.equal((await save(f, master, draft)).status, 409);
  assert.equal((await state(f)).items.length, 5);
  const valid = ok(await save(f, master, config));
  assert.equal(valid.config.builds.length, 2);
});
test("two occurrences of the same remotely linked master resolve to different numbered assemblies in one parent", async (t) => {
  const { f, master, config } = await fixture(t);
  const other = await destination(f);
  const table = ok(
    await other.call("/items", "POST", {
      details: { name: "XY Table", is_assembly: true },
    }),
  );
  const insert = () =>
    other.use({
      sourceProjectId: f.projectId,
      sourceItemId: master.itemId,
      sourceOccurrenceId: master.occurrenceId,
      parentId: table.occurrenceId,
    });
  const horizontal = ok(await insert()),
    vertical = ok(await insert());
  const {
    builds: [x, y],
  } = ok(await save(f, master, config)).config;
  const combined = configuration(
    table,
    named(
      "Cross slide",
      "C-001",
      component(horizontal, 1, x.id),
      component(vertical, 2, y.id),
    ),
    named(
      "Pair",
      "C-002",
      component(horizontal, 1, x.id),
      component(vertical, 1, x.id),
    ),
  );
  const { builds } = ok(await save(other, table, combined)).config;
  const data = await state(other);
  const tree = projectTree(data.items, data.occurrences);
  const root = tree.placements.get(builds[0].rootId);
  const [a, b] = tree.children.get(root.id);
  for (const [row, number] of [
    [a, "AX-01"],
    [b, "AX-02"],
  ])
    assert.equal(tree.definitions.get(row.item_id).part_number, number);
  assert.equal(b.quantity, 2);
  const brg = tree
    .subtree(root.id)
    .filter((p) => tree.definitions.get(p.item_id).name === "Bearing");
  assert.deepEqual(
    brg.map((p) => tree.total(p)),
    [2, 8],
  );
  assert.equal(brg[0].item_id, brg[1].item_id);
  assert.equal(
    tree.children.get(builds[1].rootId).filter((r) => r.item_id === a.item_id)
      .length,
    2,
  );
  assert.equal(
    data.libraryLinks.filter((l) => l.source_item_id === x.itemId).length,
    1,
  );
});
test("other editing routes cannot redirect a configuration or change the BOM inside a concrete build", async (t) => {
  const { f, master, config, short } = await fixture(t);
  const {
    config: {
      builds: [member],
    },
  } = ok(await save(f, master, config));
  const initial = await state(f);
  const row = initial.occurrences.find((r) => r.parent_id === member.rootId);
  const template = initial.items.find((i) => i.id === master.itemId);
  const details = {
    name: "Changed",
    part_number: template.part_number,
    is_assembly: true,
    fields: { assemblyConfig: {} },
  };
  assert.equal(
    (
      await f.call("/items/" + master.itemId, "PATCH", {
        details,
        occurrenceId: master.occurrenceId,
      })
    ).status,
    409,
  );
  assert.match(
    (
      await f.call("/items", "POST", {
        details: { name: "Other" },
        parentId: member.rootId,
      })
    ).result.error,
    /fixed/,
  );
  assert.match(
    (
      await f.call("/occurrences/" + row.id, "PATCH", {
        build: { quantity: 15 },
      })
    ).result.error,
    /fixed/,
  );
  assert.match(
    (
      await f.call("/occurrences/" + short.occurrenceId, "PATCH", {
        parentId: null,
      })
    ).result.error,
    /template/,
  );
  assert.deepEqual((await state(f)).occurrences, initial.occurrences);
  delete details.fields.assemblyConfig;
  ok(
    await f.call("/items/" + master.itemId, "PATCH", {
      details,
      occurrenceId: master.occurrenceId,
    }),
  );
  assert.equal(
    (await state(f)).items.find((i) => i.id === master.itemId).fields
      .assemblyConfig.builds.length,
    2,
  );
});
test("recipe validator accepts measured inputs, preserving per-occurrence quantities", () => {
  const input = { id: uuid(), unit: "m" },
    build = named("Wound", "", component({ occurrenceId: input.id }, 1.25));
  const config = configuration({ occurrenceId: uuid() }, build);
  assert.deepEqual(validateAssemblyConfig(config, [input], []), config);
});
