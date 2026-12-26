import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture } from "./helpers/project-engine.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectBOM } from "../assets/project-tree-model.js";

const reuse = ({ projectId }, { itemId, occurrenceId }, extra = {}) => ({
  sourceProjectId: projectId,
  sourceItemId: itemId,
  sourceOccurrenceId: occurrenceId,
  ...extra,
});

test("reuse pins one engineering revision per project and adds fresh placements on later uses", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Shaft");
  const details = {
    name: "Spindle",
    part_number: "MX100",
    fields: {
      specs: [{ field_id: "len", label: "Length", value: 31, unit: "mm" }],
    },
  };
  ok(
    await f.call("/items/" + part.itemId + "/revisions", "POST", {
      details,
      build: { quantity: 8, build_status: "complete", attention: true },
    }),
  );
  const own = ok(
    await f.call(
      "/library-items",
      "POST",
      reuse(f, part, { build: { quantity: 4, unit: "pairs" } }),
    ),
  );
  assert.equal(own.itemId, part.itemId);
  assert.notEqual(own.occurrenceId, part.occurrenceId);
  assert.equal(
    ok(await f.call("/state")).occurrences.find(
      (row) => row.id === own.occurrenceId,
    ).unit,
    "pairs",
  );
  const target = await destination(f);
  const parent = ok(
    await target.call("/items", "POST", {
      details: { name: "Drive", is_assembly: true },
    }),
  );
  const data = reuse(f, part, {
    parentId: parent.occurrenceId,
    build: { quantity: 2.5, unit: "m" },
  });
  const sourceRevision = f.revision();
  const options = {
    operationId: crypto.randomUUID(),
    revision: target.revision(),
  };
  const saved = ok(await target.use(data, options));
  assert.notEqual(saved.itemId, part.itemId);
  assert.notEqual(saved.occurrenceId, part.occurrenceId);
  assert.deepEqual(ok(await target.use(data, options)), saved);
  assert.equal(ok(await f.call("/state")).project.revision, sourceRevision);
  const state = await target.state();
  const pin = state.items.find((row) => row.id === saved.itemId);
  assert.equal(pin.part_number, "MX100");
  assert.equal(pin.revision_level, 2);
  assert.deepEqual(pin.fields, details.fields);
  const placement = state.occurrences.find(
    (row) => row.id === saved.occurrenceId,
  );
  assert.equal(placement.parent_id, parent.occurrenceId);
  assert.equal(placement.quantity, 2.5);
  assert.equal(placement.unit, "m");
  assert.equal(placement.build_status, "not_started");
  assert.equal(placement.attention, 0);
  assert.deepEqual(state.libraryLinks, [
    {
      project_id: target.projectId,
      item_id: pin.id,
      source_project_id: f.projectId,
      source_item_id: part.itemId,
      source_revision: 2,
    },
  ]);
  ok(
    await f.call("/items/" + part.itemId + "/revisions", "POST", {
      occurrenceId: part.occurrenceId,
      details: { ...details, name: "Replacement spindle" },
    }),
  );
  const again = ok(
    await target.use(reuse(f, part, { build: { quantity: 0, unit: "pairs" } })),
  );
  assert.equal(again.itemId, saved.itemId);
  const next = await target.state();
  assert.equal(next.items.length, 2);
  assert.equal(next.items.find((row) => row.id === pin.id).name, "Spindle");
  const second = next.occurrences.find((row) => row.id === again.occurrenceId);
  assert.equal(second.quantity, 0);
  assert.equal(second.unit, "pairs");
});

test("archived nested assemblies keep their group and quantities, reusing pinned children without reviving earlier archives", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const top = await f.add("Head", { assembly: true });
  const assembly = await f.add("Gearbox", {
    parent: top.occurrenceId,
    assembly: true,
    quantity: 3,
  });
  const old = await f.add("Obsolete washer", { parent: assembly.occurrenceId });
  const child = await f.add("Bearing", {
    parent: assembly.occurrenceId,
    quantity: 4,
  });
  ok(
    await f.call("/items/" + child.itemId + "/placements", "POST", {
      parentId: top.occurrenceId,
      build: { quantity: 1, build_status: "complete", attention: true },
    }),
  );
  ok(await f.call("/occurrences/" + old.occurrenceId + "/archive", "POST"));
  ok(await f.call("/occurrences/" + top.occurrenceId + "/archive", "POST"));
  const target = await destination(f);
  const preexisting = ok(await target.use(reuse(f, child)));
  const group = ok(await target.use(reuse(f, top, { build: { quantity: 2 } })));
  assert.equal(group.placed, 4);
  const state = await target.state();
  assert.equal(state.items.length, 3);
  assert.equal(state.libraryLinks.length, 3);
  assert.ok(
    state.occurrences.every(
      (row) =>
        row.removed_at === null &&
        !row.attention &&
        row.build_status === "not_started",
    ),
  );
  assert.equal(
    projectBOM(state.items, state.occurrences).find(
      (row) => row.item.id === preexisting.itemId,
    ).quantity,
    27,
  );
  const frozen = ok(
    await target.call("/configurations/" + group.configurationId),
  ).snapshot;
  const nested = frozen.composition.find(
    (row) => row.design.item.name === "Gearbox",
  );
  assert.equal(nested.quantity, 3);
  assert.equal(nested.design.composition[0].design.item.id, preexisting.itemId);
  assert.equal(nested.design.composition[0].quantity, 4);
  const original = ok(await f.call("/state"));
  assert.ok(original.occurrences.every((row) => row.removed_at));
  const local = ok(await f.call("/library-items", "POST", reuse(f, top)));
  assert.equal(local.placed, 4);
  assert.equal(local.itemId, top.itemId);
  assert.equal(
    ok(await f.call("/state")).occurrences.filter((row) => row.removed_at)
      .length,
    5,
  );
});

test("linked design and Workshop evidence omit project uploads and operational state", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { fileId } = await upload(
    f,
    "driver.js",
    new TextEncoder().encode("print(1)"),
    "support",
  );
  const external = {
    name: "Reference",
    role: "Documentation",
    url: "https://www.dropbox.com/scl/fi/abc/code.js?dl=0",
  };
  const item = await f.add("Controller", {
    fields: {
      code: {
        target: "Cortex",
        sources: [{ name: "Driver", role: "Source", fileId }, external],
      },
    },
  });
  f.db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json(?)) WHERE id=?",
    )
    .run(JSON.stringify({ setup: fileId }), item.itemId);
  const snapshot = {
    family: { id: "controllers" },
    product: { id: "A1" },
    documents: [
      { file_id: fileId },
      { title: "Manual", url: "https://example.test/manual" },
    ],
    fields: [
      {
        label: "Pins",
        value: 14,
        evidence: { document: { fileId, name: "Manual" } },
      },
    ],
  };
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_selections(id,project_id,family_id,product_id,family_revision,product_revision,snapshot,requirements) VALUES(?,?,?,?,?,?,?,?)",
    )
    .run(
      item.itemId,
      f.projectId,
      "controllers",
      "A1",
      2,
      1,
      JSON.stringify(snapshot),
      "{}",
    );
  const target = await destination(f);
  const saved = ok(await target.use(reuse(f, item)));
  const state = await target.state();
  assert.deepEqual(state.items[0].fields, {
    code: { target: "Cortex", sources: [external] },
  });
  assert.equal(state.selections[0].snapshot.fields[0].value, 14);
  assert.deepEqual(state.selections[0].snapshot.documents, [
    snapshot.documents[1],
  ]);
  assert.equal(
    state.files.length + state.file_links.length + state.media.length,
    0,
  );
  const config = ok(
    await target.call("/configurations/" + saved.configurationId),
  ).snapshot;
  assert.equal(config.selection.product_id, "A1");
  assert.equal(config.selection.family_revision, 2);
  assert.equal(config.item.id, saved.itemId);
  assert.ok(!JSON.stringify(config).includes(fileId));
  assert.ok(JSON.stringify(ok(await f.call("/state")).items).includes(fileId));
});

test("placement rejects foreign owners, invalid origins and destinations, and links to other links", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Source");
  const wrong = await f.add("Another part");
  const dest = await destination(f);
  const foreign = await destination(f, { id: "someone-else" });
  assert.equal((await foreign.use(reuse(f, part))).status, 404);
  assert.equal(
    (await dest.use(reuse(f, part, { sourceOccurrenceId: wrong.occurrenceId })))
      .status,
    404,
  );
  assert.equal(
    (await dest.use(reuse(f, part, { parentId: wrong.occurrenceId }))).status,
    400,
  );
  assert.equal(
    (await dest.use(reuse(f, part, { build: { quantity: -1 } }))).status,
    400,
  );
  assert.equal((await dest.state()).items.length, 0);
  const assembly = ok(
    await dest.call("/items", "POST", {
      details: { name: "Mixed", is_assembly: true },
    }),
  );
  const local = ok(
    await dest.use(reuse(f, part, { parentId: assembly.occurrenceId })),
  );
  const next = await destination(f);
  assert.equal((await next.use(reuse(dest, local))).status, 400);
  // Directly linking a local pin is still invalid. Reusing its parent now
  // walks through that pin and binds the child to the original company ID.
  const target = await destination(f, f.owner, "THIRD");
  assert.equal(ok(await target.use(reuse(dest, assembly))).placed, 2);
  const nested = (await target.state()).libraryLinks;
  assert.equal(nested.length, 2);
  assert.ok(
    nested.some(
      (link) =>
        link.source_project_id === f.projectId &&
        link.source_item_id === part.itemId,
    ),
  );
  assert.ok(!nested.some((link) => link.source_item_id === local.itemId));
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_library_spaces(project_id,owner_id) VALUES(?,?)",
    )
    .run(next.projectId, f.owner.id);
  assert.equal((await next.use(reuse(f, part))).status, 400);
  assert.equal((await next.state()).items.length, 0);
});

test("a stale child pin and a historical number conflict both stop an assembly before any writes", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const top = await f.add("Pump", { assembly: true });
  const child = await f.add("Rotor", { parent: top.occurrenceId });
  const target = await destination(f);
  ok(await target.use(reuse(f, child)));
  const before = target.revision();
  ok(
    await f.call("/items/" + child.itemId, "PATCH", {
      details: { name: "Modified rotor", part_number: "MX100" },
    }),
  );
  const stale = await target.use(reuse(f, top));
  assert.equal(stale.status, 409);
  assert.match(stale.result.error, /different version/);
  assert.equal((await target.state()).project.revision, before);
  const other = await destination(f);
  const prior = ok(
    await other.call("/items", "POST", { details: { name: "Legacy item" } }),
  );
  // Simulate a backup from a pre-library project that had already used MX100.
  f.db.sqlite
    .prepare(
      "UPDATE engine_configurations SET snapshot=json_set(snapshot,'$.item.part_number','mx00100') WHERE id=?",
    )
    .run(prior.configurationId);
  const conflict = await other.use(reuse(f, top));
  assert.equal(conflict.status, 409);
  assert.match(conflict.result.error, /MX100.*reserved/);
  const state = await other.state();
  assert.equal(state.items.length, 1);
  assert.equal(state.libraryLinks.length, 0);
  assert.equal(state.project.revision, prior.revision);
});

test("a source revision change at admission leaves no partial links, placements, or receipt", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const item = await f.add("Race");
  const target = await destination(f);
  const expected = target.revision(),
    operationId = crypto.randomUUID();
  const prepare = f.db.prepare.bind(f.db);
  let changed = false;
  f.db.prepare = (sql) => {
    if (!changed && sql.startsWith("INSERT INTO engine_operations")) {
      changed = true;
      f.db.sqlite
        .prepare("UPDATE engine_projects SET revision=? WHERE id=?")
        .run(crypto.randomUUID(), f.projectId);
    }
    return prepare(sql);
  };
  const result = await target.use(reuse(f, item), { operationId });
  f.db.prepare = prepare;
  assert.ok(changed);
  assert.equal(result.status, 409);
  const state = await target.state();
  assert.equal(state.project.revision, expected);
  assert.equal(
    state.items.length + state.occurrences.length + state.libraryLinks.length,
    0,
  );
  assert.equal(
    f.db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM engine_operations WHERE operation_id=?",
      )
      .get(operationId).n,
    0,
  );
  ok(await target.use(reuse(f, item), { operationId }));
});

test("a definition with no placements can start a build without changing the source", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const item = await f.add("Spare");
  f.db.sqlite
    .prepare("DELETE FROM engine_occurrences WHERE id=?")
    .run(item.occurrenceId);
  const data = reuse(f, item, { sourceOccurrenceId: null });
  const dest = await destination(f);
  const pin = ok(await dest.use(data));
  assert.notEqual(pin.itemId, item.itemId);
  assert.equal(ok(await f.call("/state")).occurrences.length, 0);
  const placed = ok(await f.call("/library-items", "POST", data));
  assert.equal(placed.itemId, item.itemId);
  assert.equal(ok(await f.call("/state")).occurrences.length, 1);
});

test("the full assembly limit fits one command and larger imports leave the destination unchanged", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const top = await f.add("Housing", { assembly: true });
  const insertItem = f.db.sqlite.prepare(
    "INSERT INTO engine_items(project_id,id,name,part_number,kind,source,fields,created_at) VALUES(?,?,?,?,'part','custom','{}',?)",
  );
  const insertPlacement = f.db.sqlite.prepare(
    "INSERT INTO engine_occurrences(project_id,id,item_id,parent_id) VALUES(?,?,?,?)",
  );
  function addMember(n) {
    const id = crypto.randomUUID();
    insertItem.run(
      f.projectId,
      id,
      "Member " + n,
      "PART" + n,
      new Date().toISOString(),
    );
    insertPlacement.run(f.projectId, crypto.randomUUID(), id, top.occurrenceId);
  }
  for (let n = 0; n < 99; n++) addMember(n);
  const target = await destination(f);
  const result = ok(await target.use(reuse(f, top)));
  assert.equal(result.placed, 100);
  assert.equal((await target.state()).libraryLinks.length, 100);
  addMember(99);
  const next = await destination(f);
  const rejected = await next.use(reuse(f, top));
  assert.equal(rejected.status, 400);
  assert.match(rejected.result.error, /100 placements/);
  assert.equal((await next.state()).items.length, 0);
});
