import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";

const path = (itemId) => "/state?workOrderItem=" + itemId;

async function photo(f, itemId = f.itemId) {
  const { fileId } = await upload(
    f,
    "setup.png",
    new Uint8Array([137, 80, 78, 71]),
    "support",
    { contentType: "image/png" },
  );
  ok(
    await f.call("/media", "POST", {
      role: "photo",
      itemId,
      fileId,
      caption: "Setup",
    }),
  );
  return fileId;
}

test("work order context is scoped to one owned part, its placements, drawings and photos", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = ok(
    await f.call("/items", "POST", { details: { name: "Other" } }),
  );
  await photo(f, other.itemId);
  const fileId = await photo(f);
  const drawing = await upload(
    f,
    "bracket.pdf",
    "%PDF-1.4\n% bracket\n%%EOF\n",
    "support",
    { contentType: "application/pdf" },
  );
  ok(
    await f.call("/media", "POST", {
      role: "drawing",
      itemId: f.itemId,
      fileId: drawing.fileId,
    }),
  );
  const full = ok(await f.call("/state"));
  assert.equal(full.items.length, 2);
  const scoped = ok(await f.call(path(f.itemId)));
  assert.deepEqual(scoped.project, {
    id: f.projectId,
    revision: full.project.revision,
  });
  assert.deepEqual(
    scoped.items,
    full.items.filter((i) => i.id === f.itemId),
  );
  assert.deepEqual(
    scoped.occurrences,
    full.occurrences
      .filter((o) => o.item_id === f.itemId)
      .map(({ id, item_id }) => ({ id, item_id })),
  );
  assert.deepEqual(
    scoped.files.map((f) => f.id).sort(),
    [fileId, drawing.fileId].sort(),
  );
  assert.equal(
    scoped.files.some((f) => "r2_key" in f),
    false,
  );
  assert.deepEqual(
    scoped.media.map((m) => m.file_id),
    [fileId],
  );
  assert.equal(scoped.media[0].caption, "Setup");
  assert.deepEqual(scoped.libraryLinks, []);
  assert.equal(scoped.libraryItems, undefined);
  assert.equal(scoped.records, undefined);
  for (const item of ["", "bad", crypto.randomUUID()])
    assert.equal((await f.call(path(item))).status, 404);
  assert.equal(
    (await f.call(path(f.itemId), "GET", {}, { owner: { id: "other" } }))
      .status,
    404,
  );
});

test("pinned work order context includes live original notes and gallery in the same read", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  const plan = {
    workOrders: true,
    builds: [],
    operations: [
      {
        id: crypto.randomUUID(),
        title: "Mill",
        source: "in-house",
        assignee: "Ryan",
        details: [],
        partNotes: "Use jaws",
      },
    ],
  };
  const save = async () =>
    ok(
      await f.call("/items/" + f.itemId + "/manufacturing", "PATCH", {
        occurrenceId,
        plan,
      }),
    );
  await save();
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 1 },
    }),
  );
  plan.partNotes = "For all orders";
  plan.operations[0].partNotes = "";
  await save();
  const fileId = await photo(f);
  const scoped = ok(await target.call(path(pin.itemId)));
  assert.equal(scoped.project.revision, target.revision());
  assert.equal(scoped.libraryLinks[0].source_project_id, f.projectId);
  assert.equal(scoped.libraryLinks[0].source_item_id, f.itemId);
  assert.deepEqual(
    scoped.manufacturingNotes,
    (await target.state()).manufacturingNotes,
  );
  assert.equal(
    scoped.manufacturingNotes[pin.itemId].notesRevision,
    f.revision(),
  );
  assert.equal(scoped.manufacturingNotes[pin.itemId].partNotes, plan.partNotes);
  assert.equal(scoped.sourceGallery.project.id, f.projectId);
  assert.deepEqual(
    scoped.sourceGallery.media.map((m) => m.file_id),
    [fileId],
  );
  assert.deepEqual(scoped.sourceGallery.files, [
    { id: fileId, name: "setup.png", content_type: "image/png" },
  ]);
  assert.equal(scoped.sourceGallery.items, undefined);
});
