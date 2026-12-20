import assert from "node:assert/strict";
import { test } from "node:test";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { upload } from "./helpers/project-workspace.mjs";

const outsider = { id: "other-workspace" };
const id = () => crypto.randomUUID();
const headers = { origin: engineOrigin, "content-type": "application/json" };
const api = (f, path, options, owner = f.owner) =>
  handleProjectWorkspace(
    new Request(engineOrigin + "/api/project-engine" + path, options),
    f.env,
    owner,
  );

async function json(f, path, body) {
  const response = await api(
    f,
    path,
    body && {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, operationId: id() }),
    },
  );
  return ok({ status: response.status, result: await response.json() });
}

async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  return f;
}

const drawing = (f, part, contents) =>
  upload(
    { ...f, itemId: part.itemId },
    "shaft.pdf",
    new TextEncoder().encode(contents),
  );

async function resolve(f, partId, projectId, { itemId, occurrenceId }) {
  assert.match(partId, /^[0-9a-f]{32}$/);
  const row = await json(f, "/parts/" + partId);
  assert.equal(row.partId, partId);
  assert.equal(row.projectId, projectId);
  assert.equal(row.itemId, itemId);
  assert.equal(row.occurrenceId, occurrenceId);
  return row;
}

const flag = (f, revision, partId, note) =>
  json(f, "/responsibilities", {
    revision,
    action: "flag",
    id: partId,
    level: "now",
    note,
  });

test("archiving a project removes its uses while the shared design stays editable and other builds stay pinned", async (t) => {
  const f = await setup(t);
  const part = await f.add("Shaft", { quantity: 8 });
  const path = "/items/" + part.itemId;
  const { fileId } = await drawing(f, part, "Original drawing");
  ok(
    await f.call(path + "/steps", "POST", {
      title: "Deburr",
      body: "Break sharp edges.",
      occurrenceId: part.occurrenceId,
    }),
  );
  const note = ok(
    await f.call(path + "/records", "POST", {
      record: { type: "note", fields: { text: "Check the chamfer" } },
    }),
  );
  const history = () => f.call("/history/" + note.eventId).then(ok);
  const before = ok(await f.call("/state"));
  const { partId } = before.libraryItems[0];
  const event = await history();
  const other = await destination(f);
  const pin = ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      build: { quantity: 4, unit: "pcs" },
    }),
  );
  const pinned = await other.state();
  assert.equal(pinned.libraryItems[0].partId, partId);
  assert.equal(pinned.libraryItems[0].uses.length, 2);

  ok(await f.call("/archive", "POST", { archived: true }));
  const library = await json(f, "/library");
  assert.deepEqual(
    library.projects.map((p) => p.id),
    [other.projectId],
  );
  assert.equal(library.items.length, 1);
  const [item] = library.items;
  assert.equal(item.partId, partId);
  assert.equal(item.archived, false);
  assert.deepEqual(
    item.uses.map((u) => u.occurrenceId),
    [pin.occurrenceId],
  );
  const record = (await json(f, "/responsibilities")).records.find(
    (r) => r.id === partId,
  );
  assert.equal(record.partId, partId);
  assert.deepEqual(
    record.uses.map((u) => u.projectId),
    [other.projectId],
  );
  const source = await resolve(f, partId, f.projectId, part);
  assert.equal((await f.call(path + "/placements", "POST")).status, 409);
  const changeBuild = await f.call(path, "PATCH", {
    occurrenceId: part.occurrenceId,
    build: { quantity: 14, build_status: "complete" },
  });
  assert.equal(changeBuild.status, 409);
  const archived = ok(await f.call("/state"));
  for (const key of ["occurrences", "records", "steps"])
    assert.deepEqual(archived[key], before[key]);
  const file = await api(
    f,
    "/projects/" + source.projectId + "/files/" + fileId,
  );
  assert.equal(await file.text(), "Original drawing");

  ok(
    await f.call("/items/" + source.itemId + "/revisions", "POST", {
      occurrenceId: source.occurrenceId,
      details: { name: "Drive shaft", part_number: item.part_number },
    }),
  );
  const after = await other.state();
  for (const key of ["items", "occurrences", "libraryLinks"])
    assert.deepEqual(after[key], pinned[key]);
  assert.equal(after.libraryItems[0].revision_level, 2);
  assert.equal(after.libraryItems[0].partId, partId);
  assert.equal(after.libraryItems[0].uses[0].revision_level, 1);
  assert.deepEqual(await history(), event);

  ok(await other.call("/archive", "POST", { archived: true }));
  const [unused] = (await json(f, "/library")).items;
  assert.deepEqual(unused.uses, []);
  assert.equal(unused.archived, false);
  await resolve(f, partId, f.projectId, part);

  // A new project can use the latest revision before either project reopens.
  const next = await destination(f, f.owner, "NEW");
  ok(
    await next.use({
      sourceProjectId: source.projectId,
      sourceItemId: source.itemId,
      build: { quantity: 6 },
    }),
  );
  const fresh = await next.state();
  assert.equal(fresh.libraryItems[0].partId, partId);
  assert.equal(fresh.items[0].revision_level, 2);
  assert.equal(fresh.items[0].name, "Drive shaft");
  ok(await other.call("/archive", "POST", { archived: false }));
  ok(await f.call("/archive", "POST", { archived: false }));
  const [restored] = (await json(f, "/library")).items;
  assert.equal(restored.partId, partId);
  assert.equal(restored.name, "Drive shaft");
  assert.deepEqual(
    restored.uses
      .map((u) => [u.quantity, u.revision_level])
      .sort(([a], [b]) => a - b),
    [
      [4, 1],
      [6, 2],
      [8, 2],
    ],
  );
  await resolve(f, partId, f.projectId, part);
});

test("part links survive renames, renumbering and a recovered copy with identical local IDs", async (t) => {
  const f = await setup(t);
  const part = await f.add("Shaft");
  const view = await json(f, "/responsibilities");
  const original = view.records.find((r) => r.kind === "part");
  const partId = original.id;
  assert.equal(original.partId, partId);
  const project = view.records.find((r) => r.kind === "project");
  assert.equal((await api(f, "/parts/" + project.id)).status, 404);
  await flag(f, view.revision, partId, "Check the relief");
  ok(await f.call("", "PATCH", { name: "Renamed project" }));
  ok(
    await f.call("/items/" + part.itemId, "PATCH", {
      details: { name: "Spindle", part_number: "MX150" },
    }),
  );
  await resolve(f, partId, f.projectId, part);
  await drawing(f, part, "Backup drawing");
  const backup = await api(f, "/projects/" + f.projectId + "/export");
  const body = await backup.text();
  await drawing(f, part, "Updated drawing");
  const copyId = id();
  const imported = await api(
    f,
    "/projects/" + copyId + "/import-copy?name=Recovered",
    {
      method: "POST",
      headers: {
        origin: engineOrigin,
        "x-operation-id": id(),
        "x-project-revision": "new",
      },
      body,
    },
  );
  assert.equal(imported.status, 200, await imported.text());
  const { items } = await json(f, "/library");
  assert.equal(items.length, 2);
  assert(
    items.every(
      (i) =>
        i.numberConflict && i.part_number === "MX150" && i.name === "Spindle",
    ),
  );
  assert.equal(items.find((i) => i.projectId === f.projectId).partId, partId);
  const copy = items.find((i) => i.projectId === copyId);
  assert.notEqual(copy.partId, partId);
  const { records } = await json(f, "/responsibilities");
  assert.equal(
    records.find((r) => r.id === partId).flags[0].note,
    "Check the relief",
  );
  assert.deepEqual(records.find((r) => r.id === copy.partId).flags, []);
  for (const [key, projectId, expected] of [
    [partId, f.projectId, "Updated drawing"],
    [copy.partId, copyId, "Backup drawing"],
  ]) {
    const source = await resolve(f, key, projectId, part);
    const path = "/projects/" + source.projectId;
    const state = await json(f, path + "/state");
    assert.equal(
      state.libraryItems.find((i) => i.projectId === projectId).partId,
      key,
    );
    const active = state.file_links.find(
      (l) => l.active && l.item_id === source.itemId,
    );
    const file = path + "/files/" + active.file_id;
    assert.equal(await (await api(f, file)).text(), expected);
    for (const url of ["/parts/" + key, file])
      assert.equal((await api(f, url, {}, outsider)).status, 404);
  }
});

test("a standalone part retains its link after the only project using it is archived", async (t) => {
  const f = await setup(t);
  const part = await json(f, "/library", {
    details: { name: "Jig" },
    expectedRevision: null,
  });
  const [item] = (await json(f, "/library")).items;
  assert.deepEqual(item.uses, []);
  await resolve(f, item.partId, part.projectId, part);
  ok(
    await f.call("/library-items", "POST", {
      sourceProjectId: part.projectId,
      sourceItemId: part.itemId,
    }),
  );
  assert.equal((await json(f, "/library")).items[0].uses.length, 1);
  ok(await f.call("/archive", "POST", { archived: true }));
  const addAgain = await f.call("/library-items", "POST", {
    sourceProjectId: part.projectId,
    sourceItemId: part.itemId,
  });
  assert.equal(addAgain.status, 409);
  const [after] = (await json(f, "/library")).items;
  assert.equal(after.partId, item.partId);
  assert.deepEqual(after.uses, []);
  await resolve(f, item.partId, part.projectId, part);
});

test("a legacy definition without placements can be revised without absorbing unrelated roots or creating a build", async (t) => {
  const f = await setup(t);
  await f.add("Unrelated shaft");
  const assembly = await f.add("Spare fixture", { assembly: true });
  // Simulate an old import that retained the design without a placement.
  f.db.sqlite
    .prepare("DELETE FROM engine_occurrences WHERE project_id=? AND id=?")
    .run(f.projectId, assembly.occurrenceId);
  const before = ok(await f.call("/state"));
  const item = before.libraryItems.find((i) => i.itemId === assembly.itemId);
  assert.deepEqual(item.uses, []);
  const source = await resolve(f, item.partId, f.projectId, {
    itemId: assembly.itemId,
    occurrenceId: null,
  });
  const saved = ok(
    await f.call("/items/" + source.itemId + "/revisions", "POST", {
      occurrenceId: source.occurrenceId,
      details: {
        name: "Revised fixture",
        part_number: item.part_number,
        is_assembly: true,
      },
    }),
  );
  const history = ok(await f.call("/history/" + saved.eventId));
  assert.equal(history.event.payload.snapshot.item.name, "Spare fixture");
  assert.deepEqual(history.event.payload.snapshot.composition, []);
  const current = ok(await f.call("/configurations/" + saved.configurationId));
  assert.equal(current.snapshot.item.name, "Revised fixture");
  assert.deepEqual(current.snapshot.composition, []);
  assert.deepEqual(ok(await f.call("/state")).occurrences, before.occurrences);
});

test("opening a project immediately after the first Workshop import retains the catalog identity and flag", async (t) => {
  const f = await setup(t);
  await initializeWorkshop(f.db);
  f.db.sqlite
    .exec(`INSERT INTO workshop_families(id,name) VALUES('pads','Pads');
    INSERT INTO workshop_products(id,family_id,name) VALUES('legacy-pad','pads','Stock pad');`);
  const view = await json(f, "/responsibilities");
  const original = view.records.find(
    (r) => r.workshopOnly && r.productId === "legacy-pad",
  );
  await flag(f, view.revision, original.id, "Verify dimensions");
  const part = ok(
    await f.call("/workshop-items", "POST", {
      selection: {
        familyId: "pads",
        productId: "legacy-pad",
        expectedFamilyRevision: 1,
        expectedProductRevision: 1,
      },
    }),
  );
  // A catalog responsibility predates the numbered part. Promotion retains
  // its flags without replacing the part link already issued to the project.
  const { partId } = ok(await f.call("/state")).libraryItems[0];
  assert.notEqual(partId, original.id);
  const { records } = await json(f, "/responsibilities");
  const promoted = records.find((r) => r.id === original.id);
  assert.equal(promoted.partId, partId);
  assert.equal(promoted.itemId, part.itemId);
  assert.equal(promoted.flags[0].note, "Verify dimensions");
  assert.equal((await json(f, "/library")).items[0].partId, partId);
  await resolve(f, partId, f.projectId, part);
});

test("a shared part stays editable after its only source placement is archived with its assembly", async (t) => {
  const f = await setup(t);
  const group = await f.add("Wheel", { assembly: true });
  const part = await f.add("Bearing", {
    parent: group.occurrenceId,
    quantity: 2,
  });
  const other = await destination(f);
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      build: { quantity: 6 },
    }),
  );
  const pinned = await other.state();
  const original = pinned.libraryItems.find((i) => i.itemId === part.itemId);
  const path = "/occurrences/" + group.occurrenceId;
  ok(await f.call(path + "/archive", "POST"));
  const archived = ok(await f.call("/state"));
  assert(archived.occurrences.every((o) => o.removed_at));
  const source = await resolve(f, original.partId, f.projectId, part);
  ok(
    await f.call("/items/" + source.itemId, "PATCH", {
      occurrenceId: source.occurrenceId,
      details: { name: "Wheel bearing", part_number: original.part_number },
    }),
  );
  const edited = ok(await f.call("/state"));
  assert.deepEqual(edited.occurrences, archived.occurrences);
  const after = await other.state();
  assert.deepEqual(after.items, pinned.items);
  assert.deepEqual(after.occurrences, pinned.occurrences);
  const current = after.libraryItems.find((i) => i.partId === original.partId);
  assert.equal(current.name, "Wheel bearing");
  assert.deepEqual(
    current.uses.map((u) => u.projectId),
    [other.projectId],
  );
  ok(await f.call(path + "/restore", "POST"));
  const restored = ok(await f.call("/state"));
  assert.equal(
    restored.items.find((i) => i.id === part.itemId).name,
    "Wheel bearing",
  );
  assert.equal(
    restored.occurrences.find((o) => o.id === part.occurrenceId).quantity,
    2,
  );
});

test("Add to project accepts only the permanent identity and rejects conflicting or foreign sources", async (t) => {
  const f = await setup(t);
  const part = await f.add("Gripper");
  const other = await f.add("Clamp");
  const dest = await destination(f);
  const { partId } = (await json(f, "/library")).items.find(
    (row) => row.itemId === part.itemId,
  );
  const source = { sourcePartId: partId, build: { quantity: 7 } };
  for (const invalid of [
    { ...source, sourceItemId: other.itemId },
    { ...source, sourceProjectId: dest.projectId },
    { ...source, sourcePartId: "invalid" },
    { ...source, sourcePartId: "f".repeat(32) },
  ])
    assert.equal((await dest.use(invalid)).status, 404);
  ok(await f.call("/archive", "POST", { archived: true }));
  const pin = ok(await dest.use(source));
  const after = await dest.state();
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].name, "Gripper");
  assert.equal(
    after.occurrences.find((o) => o.id === pin.occurrenceId).quantity,
    7,
  );
  assert.equal(after.libraryLinks[0].source_item_id, part.itemId);
  assert.equal(
    after.libraryItems.find((i) => i.itemId === part.itemId).partId,
    partId,
  );
});
