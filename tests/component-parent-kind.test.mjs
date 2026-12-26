import test from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { libraryDirectory } from "../functions/api/item-library.js";

test("automatic assembly status follows active children through detach, undo, archive, restore and backup", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const explicit = await f.add("Reserved empty assembly", { assembly: true });
  const original = await f.add("Hub");
  const parentId = original.occurrenceId;
  const getPart = async (
    id = original.itemId,
    projectId = f.projectId,
    context = null,
  ) =>
    (await libraryDirectory(f.db, f.owner.id, context)).items.find(
      (r) => r.projectId === projectId && r.itemId === id,
    );
  const before = await getPart();
  const first = await f.call("/items", "POST", {
    parentId,
    autoAssembly: true,
    details: { name: "Insert" },
  });
  assert.equal(first.status, 200, JSON.stringify(first.result));
  const source = await getPart();
  assert.equal(source.part_number, before.part_number);
  assert.equal(source.effectiveAssembly, true);
  assert.equal(source.revision_level, before.revision_level);
  const id = first.result.occurrenceId;
  const move = await f.call("/occurrences/move", "POST", {
    ids: [id],
    parentId: null,
  });
  assert.equal(move.status, 200);
  const detached = await getPart();
  assert.equal(detached.effectiveAssembly, false);
  assert.equal(detached.is_assembly, true);
  assert.deepEqual(detached.components, []);
  assert.equal(
    (await getPart(original.itemId, f.projectId, f.projectId))
      .effectiveAssembly,
    false,
  );
  const undo = await f.call("/occurrences/undo-move", "POST", {
    moveId: move.result.moveId,
  });
  assert.equal(undo.status, 200);
  assert.equal((await getPart()).effectiveAssembly, true);
  const path = "/occurrences/" + id;
  const archive = await f.call(path + "/archive", "POST", {});
  assert.equal(archive.status, 200);
  assert.equal((await getPart()).effectiveAssembly, false);
  assert.equal((await getPart()).is_assembly, true);
  const reserved = await getPart(explicit.itemId);
  assert.equal(reserved.is_assembly, true);
  assert.equal(reserved.effectiveAssembly, undefined);
  const root = engineOrigin + "/api/project-engine/projects/";
  const backup = await handleProjectWorkspace(
    new Request(root + f.projectId + "/export"),
    f.env,
    f.owner,
  );
  assert.equal(backup.status, 200);
  const copy = crypto.randomUUID();
  const imported = await handleProjectWorkspace(
    new Request(root + copy + "/import-copy?name=Recovered%20parts", {
      method: "POST",
      headers: {
        origin: engineOrigin,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": "new",
      },
      body: await backup.text(),
    }),
    f.env,
    f.owner,
  );
  assert.equal(imported.ok, true, await imported.text());
  const copied = await getPart(original.itemId, copy);
  assert.equal(copied.effectiveAssembly, false);
  assert.equal(copied.is_assembly, true);
  assert.equal((await f.call(path + "/restore", "POST", {})).status, 200);
  assert.equal((await getPart()).effectiveAssembly, true);
  assert.equal((await getPart(original.itemId, copy)).effectiveAssembly, false);
  const second = await f.call("/items", "POST", {
    parentId,
    autoAssembly: true,
    details: { name: "Seal" },
  });
  assert.equal(second.status, 200);
  assert.equal((await f.call(path + "/archive", "POST", {})).status, 200);
  assert.equal((await getPart()).effectiveAssembly, true);
  const events = f.db.sqlite
    .prepare("SELECT type FROM engine_events WHERE item_id=? AND project_id=?")
    .all(original.itemId, f.projectId);
  assert.deepEqual(
    events.map((row) => row.type),
    ["component_parent"],
  );
});
