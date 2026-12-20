import assert from "node:assert/strict";
import test from "node:test";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";

async function setup(t, details = {}) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const source = await f.add("Valve", {
    fields: { description: "Finished bore" },
  });
  const local = await destination(f);
  const parent = ok(
    await local.call("/items", "POST", {
      details: { name: "Manifold", is_assembly: true },
    }),
  );
  // Reproduce a pre-library duplicate. Allocate the two parts independently
  // so both start with real, correctly fingerprinted configuration histories.
  const owner = f.db.sqlite.prepare(
    "UPDATE engine_projects SET owner_id=? WHERE id=?",
  );
  owner.run("legacy-owner", f.projectId);
  const copy = ok(
    await local.call("/items", "POST", {
      assignNumber: false,
      details: { name: "Trial valve", part_number: "MX100", ...details },
      build: {
        quantity: 3,
        unit: "pairs",
        attention: true,
        attention_note: "Check bore",
      },
      parentId: parent.occurrenceId,
    }),
  );
  owner.run(f.owner.id, f.projectId);
  const data = async () => {
    const state = await local.state();
    return {
      sourceProjectId: f.projectId,
      sourceItemId: source.itemId,
      itemId: copy.itemId,
      sourceRevision: state.libraryItems.find((i) => i.itemId === source.itemId)
        ?.revision_level,
      libraryRevision: state.libraryRevision,
    };
  };
  const link = (body, options) =>
    local.call("/link-duplicate", "POST", body, options);
  return { f, source, local, copy, data, link };
}

async function responsibilityView(f, body) {
  const response = await handleProjectWorkspace(
    new Request(
      engineOrigin + "/api/project-engine/responsibilities",
      body && {
        method: "POST",
        headers: { origin: engineOrigin, "content-type": "application/json" },
        body: JSON.stringify({ operationId: crypto.randomUUID(), ...body }),
      },
    ),
    f.env,
    f.owner,
  );
  assert.equal(response.status, 200);
  return response.json();
}

async function responsibilities(f) {
  return (await responsibilityView(f)).records.filter(
    (r) => r.kind === "part" && r.number === "MX100",
  );
}

test("a local change stays with its original part even after a decline", async (t) => {
  const { local, copy, data, link } = await setup(t);
  const path = "/items/" + copy.itemId + "/changes";
  const { changeId } = ok(
    await local.call(path, "POST", {
      action: "request",
      what: "Smaller bore",
      why: "Fit check",
    }),
  );
  assert.equal((await link(await data())).status, 409);
  ok(
    await local.call(path, "POST", {
      action: "decline",
      changeId,
      note: "Keep original fit",
    }),
  );
  assert.equal((await link(await data())).status, 409);
  assert.equal(ok(await local.call(path)).records[0].state, "declined");
});

test("a released duplicate keeps its original identity even without files or steps", async (t) => {
  const { f, local, copy, data, link } = await setup(t);
  const { releaseId } = ok(
    await local.call("/items/" + copy.itemId + "/releases", "POST", {
      occurrenceId: copy.occurrenceId,
      whatChanged: "Finalize valve geometry",
      whyChanged: "Verify clearance",
    }),
  );
  const result = await link(await data());
  assert.equal(result.status, 409);
  assert.match(result.result.error, /dependencies/);
  const original = f.db.sqlite
    .prepare(
      "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    )
    .get(local.projectId, copy.itemId);
  const saved = ok(
    await local.call("/items/" + copy.itemId + "/releases/" + releaseId),
  );
  assert.equal(saved.partId, original.part_id);
});

test("a duplicate becomes a pinned use without replacing its placement, photo, note or prior revision", async (t) => {
  const { f, source, local, copy, data, link } = await setup(t);
  const { itemId, occurrenceId } = copy;
  const rev = ok(
    await local.call("/items/" + itemId + "/revisions", "POST", {
      details: {
        name: "Fixture valve",
        part_number: "MX100",
        fields: { purpose: "Fit check" },
      },
    }),
  );
  const note = ok(
    await local.call("/items/" + itemId + "/records", "POST", {
      record: { type: "note", fields: { text: "Initial fit" } },
    }),
  );
  const bytes = new Uint8Array(64);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const { fileId } = await upload(
    { ...f, ...local },
    "sample.png",
    bytes,
    "support",
    { contentType: "image/png" },
  );
  ok(await local.call("/media", "POST", { itemId, fileId }));
  const history = async (id) => ok(await local.call("/history/" + id));
  const oldRevision = await history(rev.eventId),
    oldNote = await history(note.eventId);
  const before = await local.state(),
    original = ok(await f.call("/state"));
  assert.equal(before.items.find((i) => i.id === itemId).revision_level, 2);
  const conflicts = await responsibilities(f);
  assert.equal(conflicts.length, 2);
  assert.ok(conflicts.every((r) => r.needsReview));
  const action = await data(),
    options = { revision: local.revision(), operationId: crypto.randomUUID() };
  const saved = ok(await link(action, options));
  assert.equal(saved.itemId, itemId);
  assert.equal(saved.occurrenceId, occurrenceId);
  assert.deepEqual(ok(await link(action, options)), saved);
  const after = await local.state();
  for (const field of [
    "occurrences",
    "records",
    "media",
    "files",
    "file_links",
  ])
    assert.deepEqual(after[field], before[field]);
  assert.deepEqual(after.libraryLinks, [
    {
      project_id: local.projectId,
      item_id: itemId,
      source_project_id: f.projectId,
      source_item_id: source.itemId,
      source_revision: 1,
    },
  ]);
  const pin = after.items.find((i) => i.id === itemId);
  assert.equal(pin.name, "Valve");
  assert.deepEqual(pin.fields, original.items[0].fields);
  assert.equal(pin.revision_level, 1);
  const current = ok(await f.call("/state"));
  for (const key of ["project", "items", "occurrences"])
    assert.deepEqual(current[key], original[key]);
  assert.deepEqual(
    (await history(rev.eventId)).configurations,
    oldRevision.configurations,
  );
  assert.deepEqual(
    (await history(note.eventId)).configurations,
    oldNote.configurations,
  );
  assert.equal(ok(await local.call("/history")).total, 3);
  const { event } = await history(saved.eventId);
  assert.equal(event.type, "part_linked");
  assert.equal(event.payload.snapshot.item.name, "Fixture valve");
  assert.equal(event.payload.snapshot.item.revision_level, 2);
  assert.deepEqual(event.payload.original, {
    projectId: f.projectId,
    itemId: source.itemId,
    revision: 1,
  });
  const parts = after.libraryItems.filter((i) => i.part_number === "MX100");
  assert.equal(parts.length, 1);
  assert.equal(parts[0].itemId, source.itemId);
  assert.equal(parts[0].numberConflict, false);
  assert.deepEqual(
    parts[0].uses.map((u) => u.occurrenceId).sort(),
    [source.occurrenceId, occurrenceId].sort(),
  );
  const review = await responsibilities(f);
  assert.equal(review.length, 1);
  assert.equal(
    review[0].id,
    conflicts.find((r) => r.itemId === source.itemId).id,
  );
  assert.equal(review[0].needsReview, false);
  assert.equal(review[0].uses.length, 2);
  assert.equal((await local.use(action)).status, 200);
  assert.equal((await local.state()).libraryLinks.length, 1);
});

test("linking checks the reviewed project versions and prevents chains or repeated conversion", async (t) => {
  const { f, source, local, copy, data, link } = await setup(t);
  const first = await data();
  ok(
    await f.call("/items/" + source.itemId + "/revisions", "POST", {
      details: { name: "Updated valve", part_number: "MX100" },
    }),
  );
  const fresh = await data();
  assert.equal(fresh.sourceRevision, 2);
  const before = await local.state();
  assert.equal(
    (await link({ ...fresh, libraryRevision: first.libraryRevision })).status,
    409,
  );
  assert.equal((await link({ ...fresh, sourceRevision: 1 })).status, 409);
  assert.deepEqual(await local.state(), before);
  ok(await link(fresh));
  const after = await local.state();
  assert.equal(after.items.find((i) => i.id === copy.itemId).revision_level, 2);
  assert.equal((await link(await data())).status, 409);
  const reversed = await f.call("/link-duplicate", "POST", {
    sourceProjectId: local.projectId,
    sourceItemId: copy.itemId,
    itemId: source.itemId,
    sourceRevision: 2,
    libraryRevision: after.libraryRevision,
  });
  assert.equal(reversed.status, 400);
  assert.deepEqual(await local.state(), after);
});

test("a concurrent source change cannot commit a partial conversion", async (t) => {
  const { f, local, data, link } = await setup(t);
  const request = await data(),
    before = await local.state();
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
  const reply = await link(request);
  assert.ok(changed);
  assert.equal(reply.status, 409);
  const after = await local.state();
  for (const key of ["project", "items", "occurrences", "libraryLinks"])
    assert.deepEqual(after[key], before[key]);
  assert.equal(ok(await local.call("/history")).total, 0);
});

test("a duplicate must be an exact number match in a different project belonging to the same owner", async (t) => {
  const { f, local, copy, data, link } = await setup(t);
  const foreign = await destination(f, { id: "another-owner" }, "ALT");
  const other = ok(
    await foreign.call("/items", "POST", {
      assignNumber: false,
      details: { name: "Private valve", part_number: "MX100" },
    }),
  );
  const mismatch = await f.add("Rod");
  const before = await local.state(),
    request = await data();
  assert.equal(
    (
      await link({
        ...request,
        sourceProjectId: foreign.projectId,
        sourceItemId: other.itemId,
      })
    ).status,
    404,
  );
  assert.equal(
    (await link({ ...request, sourceItemId: mismatch.itemId })).status,
    409,
  );
  assert.equal(
    (
      await link({
        ...request,
        sourceProjectId: local.projectId,
        sourceItemId: copy.itemId,
      })
    ).status,
    404,
  );
  assert.deepEqual(await local.state(), before);
});

test("assembly duplicates cannot be converted to leaf parts", async (t) => {
  const { local, data, link } = await setup(t, { is_assembly: true });
  const before = await local.state();
  assert.equal((await link(await data())).status, 409);
  assert.deepEqual(await local.state(), before);
});

test("a flag added after preview stays visible and prevents consolidation", async (t) => {
  const { f, local, copy, data, link } = await setup(t);
  const request = await data(),
    before = await local.state();
  const view = await responsibilityView(f);
  const id = view.records.find((r) => r.itemId === copy.itemId).id;
  await responsibilityView(f, {
    revision: view.revision,
    action: "flag",
    id,
    level: "now",
    note: "Review the fixture",
  });
  assert.equal((await link(request)).status, 409);
  assert.deepEqual(await local.state(), before);
  const row = (await responsibilities(f)).find((r) => r.id === id);
  assert.equal(row.flags[0].note, "Review the fixture");
});
