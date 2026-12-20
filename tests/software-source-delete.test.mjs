import assert from "node:assert/strict";
import test from "node:test";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";

const shortcut = {
  name: "Workspace",
  role: "Source",
  kind: "folder",
  localPath: "Software/App",
};
const download = {
  name: "Release",
  role: "Build output",
  url: "https://www.dropbox.com/scl/fi/test/App.zip?dl=1",
};

async function setup(t, sources = []) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const code = { target: "Controller", sources };
  const { itemId, occurrenceId } = await f.add("App", {
    kind: "code",
    fields: { code },
  });
  const path = "/items/" + itemId;
  const remove = (index, source, opts) =>
    f.call(
      path + "/delete-source",
      "POST",
      { index, source, occurrenceId },
      opts,
    );
  const state = async () => ok(await f.call("/state"));
  const edit = async (sources) =>
    ok(
      await f.call(path, "PATCH", {
        details: {
          name: "App",
          kind: "code",
          part_number: (await state()).items[0].part_number,
          fields: { code: { ...code, sources } },
        },
      }),
    );
  const history = async (id) => ok(await f.call("/history/" + id));
  return { ...f, itemId, occurrenceId, remove, state, edit, history };
}

test("deleting a software link requires the saved identity, keeps setup and history, and retries once", async (t) => {
  const f = await setup(t, [shortcut, download]);
  const before = await f.state();
  const [first, second] = before.items[0].fields.code.sources;
  const opts = { revision: f.revision(), operationId: crypto.randomUUID() };
  for (const [index, source] of [
    [1, first],
    [0, { ...first, localPath: "Other" }],
    [-1, first],
    [2, second],
    [null, second],
  ])
    assert.equal((await f.remove(index, source)).status, 409);
  assert.equal(
    (await f.remove(0, first, { owner: { id: "other" } })).status,
    404,
  );
  assert.deepEqual(await f.state(), before);
  const saved = ok(await f.remove(1, second, opts));
  assert.deepEqual(ok(await f.remove(1, second, opts)), saved);
  assert.equal(
    (await f.remove(0, first, { revision: opts.revision })).status,
    409,
  );
  const state = await f.state();
  assert.deepEqual(state.items[0].fields.code, {
    target: "Controller",
    sources: [first],
  });
  assert.deepEqual(state.occurrences, before.occurrences);
  const { configurations, event } = await f.history(saved.eventId);
  assert.equal(event.type, "software_source_removed");
  assert.deepEqual(
    configurations[0].snapshot.item.fields.code,
    before.items[0].fields.code,
  );
  assert.deepEqual(
    configurations[1].snapshot.item.fields.code,
    state.items[0].fields.code,
  );
  assert.equal(ok(await f.call("/history?type=changes")).total, 1);
  ok(await f.remove(0, first));
  assert.deepEqual((await f.state()).items[0].fields.code, {
    target: "Controller",
  });
});

test("removing a renamed upload leaves its bytes in history and clears duplicate attachment rows only on that item", async (t) => {
  const f = await setup(t);
  const { fileId } = await upload(f, "app.c", new Uint8Array([1, 2, 3]));
  const source = { fileId, role: "Source", name: "Firmware" };
  await f.edit([source, shortcut]);
  const other = await f.add("Other", { kind: "code" });
  const addLegacy = f.db.sqlite.prepare(
    "INSERT INTO engine_media(id,project_id,item_id,file_id,role,created_at) VALUES(?,?,?,?,?,?)",
  );
  for (const [id, role] of [
    [f.itemId, "part_file"],
    [f.itemId, "code"],
    [f.itemId, "webpage"],
    [other.itemId, "code"],
  ])
    addLegacy.run(
      crypto.randomUUID(),
      f.projectId,
      id,
      fileId,
      role,
      new Date().toISOString(),
    );
  assert.equal((await f.remove(-1, { ...source, name: "app.c" })).status, 409);
  const { eventId } = ok(await f.remove(0, source));
  const state = await f.state();
  assert.deepEqual(
    state.items.find((i) => i.id === f.itemId).fields.code.sources,
    [shortcut],
  );
  assert.equal(
    state.file_links.some((l) => l.item_id === f.itemId && l.active),
    false,
  );
  for (const media of state.media) {
    const keep = media.item_id !== f.itemId || media.role === "webpage";
    assert.equal(!!media.active, keep);
    assert.equal(!!media.removed_at, !keep);
  }
  const { attachments, configurations } = await f.history(eventId);
  assert.deepEqual(
    attachments.map((file) => file.id),
    [fileId],
  );
  assert.deepEqual(
    new Uint8Array(
      await (await f.env.PHOTOS.get(attachments[0].r2_key)).arrayBuffer(),
    ),
    new Uint8Array([1, 2, 3]),
  );
  assert.equal(configurations[0].snapshot.file.id, fileId);
  assert.equal(configurations[1].snapshot.file, null);
  assert.equal((await f.remove(-1, { ...source, name: "app.c" })).status, 409);
});

test("legacy file-only sources require an active matching software attachment", async (t) => {
  const f = await setup(t);
  const { fileId } = await upload(f, "lib.h", new Uint8Array([4]), "support");
  const source = { fileId, name: "lib.h", role: "Source" };
  assert.equal((await f.remove(-1, source)).status, 409);
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_media(id,project_id,item_id,file_id,role,created_at) VALUES(?,?,?,?,'code',?)",
    )
    .run(
      crypto.randomUUID(),
      f.projectId,
      f.itemId,
      fileId,
      new Date().toISOString(),
    );
  assert.equal(
    (await f.remove(-1, { ...source, name: "other.h" })).status,
    409,
  );
  const media = ok(await f.remove(-1, source));
  assert.equal((await f.state()).media[0].active, 0);
  const detail = await f.history(media.eventId);
  assert.equal(detail.attachments[0].id, fileId);
  assert.equal(detail.event.payload.before, detail.event.payload.after);
  const engineering = await upload(f, "app.c", new Uint8Array([5]));
  ok(
    await f.remove(-1, {
      ...source,
      name: "app.c",
      fileId: engineering.fileId,
    }),
  );
  assert.equal(
    (await f.state()).file_links.some(
      (l) => l.item_id === f.itemId && l.active,
    ),
    false,
  );
});

test("linked placements cannot remove the original software shortcut", async (t) => {
  const f = await setup(t, [shortcut]);
  const target = await destination(f);
  const part = ok(
    await target.use({ sourceProjectId: f.projectId, sourceItemId: f.itemId }),
  );
  const before = await target.state();
  const reply = await target.call(
    "/items/" + part.itemId + "/delete-source",
    "POST",
    { index: 0, source: shortcut, occurrenceId: part.occurrenceId },
  );
  assert.equal(reply.status, 409);
  assert.deepEqual(await target.state(), before);
  assert.deepEqual((await f.state()).items[0].fields.code.sources, [shortcut]);
});

test("new software links accept a Dropbox download or internal shortcut, never both", async (t) => {
  const f = await setup(t, [download]);
  const state = await f.state(),
    item = state.items[0];
  const write = (path, method, sources) =>
    f.call(path, method, {
      details: {
        name: "Release",
        kind: "code",
        part_number: item.part_number,
        fields: { code: { sources } },
      },
    });
  for (const source of [
    { ...download, ...shortcut },
    { ...download, url: "https://dropbox.com.example.test/s/file/zip" },
    { ...download, url: "http://www.dropbox.com/s/id/file.exe" },
  ]) {
    assert.equal((await write("/items", "POST", [source])).status, 400);
    assert.equal(
      (await write("/items/" + item.id, "PATCH", [source])).status,
      400,
    );
  }
  assert.deepEqual(await f.state(), state);
  await f.edit([download, shortcut]);
  assert.deepEqual((await f.state()).items[0].fields.code.sources, [
    download,
    shortcut,
  ]);
});

test("existing combined links survive other edits but cannot be added again", async (t) => {
  const f = await setup(t, [download]);
  const legacy = { ...shortcut, url: "https://example.test/releases" };
  f.db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.code.sources',json(?)) WHERE project_id=? AND id=?",
    )
    .run(JSON.stringify([legacy]), f.projectId, f.itemId);
  await f.edit([download, legacy]);
  const state = await f.state(),
    item = state.items[0];
  assert.deepEqual(item.fields.code.sources, [download, legacy]);
  const reply = await f.call("/items/" + item.id, "PATCH", {
    details: {
      name: item.name,
      kind: item.kind,
      part_number: item.part_number,
      fields: { code: { sources: [legacy, legacy] } },
    },
  });
  assert.equal(reply.status, 400);
  await f.edit([download, shortcut]);
  assert.deepEqual((await f.state()).items[0].fields.code.sources, [
    download,
    shortcut,
  ]);
});
