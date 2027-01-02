import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import {
  deletionJob,
  projectDeletionPrefixes,
} from "../functions/api/project-delete-status.js";

const id = () => crypto.randomUUID();
const origin = "https://preview.example.test";
const projects = "/projects/";
const api = (f, path, options) =>
  handleProjectWorkspace(
    new Request(origin + "/api/project-engine" + path, options),
    f.env,
    f.owner,
  );

async function command(f, path, revision, data, status = 200) {
  const response = await api(f, path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({
      ...data,
      operationId: id(),
      expectedRevision: revision,
    }),
  });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

async function destination(f) {
  const path = projects + id();
  const created = await command(f, path, null, { name: "Another build" });
  const link = () =>
    command(f, path + "/library-items", created.revision, {
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
    });
  return { path, link };
}

test("only the last source placement is protected, including archived links", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const original = (await f.call("/state")).result.occurrences[0].id;
  const second = (await f.call("/items/" + f.itemId + "/placements", "POST"))
    .result;
  const { path, link } = await destination(f);
  const pin = await link();
  const archived = await command(
    f,
    path + "/occurrences/" + pin.occurrenceId + "/archive",
    pin.revision,
    {},
  );
  const erase = (occurrence) =>
    f.call("/occurrences/" + occurrence + "/delete", "POST", {
      title: "Bracket",
    });
  assert.equal((await erase(second.occurrenceId)).status, 200);
  const preview = (await f.call("/occurrences/" + original + "/delete-preview"))
    .result;
  assert.equal(preview.allowed, false);
  assert.match(preview.reason, /another project/i);
  assert.equal((await erase(original)).status, 409);
  await command(
    f,
    path + "/occurrences/" + pin.occurrenceId + "/delete",
    archived.revision,
    { title: "Bracket" },
  );
  assert.equal((await erase(original)).status, 200);
  assert.deepEqual(f.db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
});

test("a link won before deletion admission protects source objects and metadata", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const { path, link } = await destination(f);
  const key = projectDeletionPrefixes(f.projectId)[0] + id();
  await f.env.PHOTOS.put(key, "owned bytes");
  const batch = f.db.batch.bind(f.db);
  let pin;
  f.db.batch = async (statements) => {
    // The command's preflight read is complete, but its receipt has not yet
    // been admitted. Pinning a part does not bump the source project revision.
    f.db.batch = batch;
    pin = await link();
    return batch(statements);
  };
  const remove = () => f.call("/delete", "POST", { name: "Bracket build" });
  assert.equal((await remove()).status, 409);
  assert.ok(pin);
  const conflict = await remove();
  assert.equal(conflict.status, 409);
  assert.match(conflict.result.error, /other projects/i);
  assert.equal(await deletionJob(f.db, f.projectId), null);
  assert.equal(await (await f.env.PHOTOS.get(key)).text(), "owned bytes");
  assert.equal(
    (
      await command(f, path + "/delete", pin.revision, {
        name: "Another build",
      })
    ).deleted,
    true,
  );
  assert.equal((await remove()).status, 200);
});

test("an admitted deletion rejects late links before metadata cleanup", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const { path } = await destination(f);
  const proxyProject = path.slice(projects.length);
  const proxyId = id();
  f.db.sqlite
    .prepare(
      `INSERT INTO engine_items(project_id,id,name,part_number,kind,source,fields,created_at)
    SELECT ?,?,name,part_number,kind,source,fields,created_at FROM engine_items WHERE project_id=? AND id=?`,
    )
    .run(proxyProject, proxyId, f.projectId, f.itemId);
  await f.env.PHOTOS.put(
    projectDeletionPrefixes(f.projectId)[0] + id(),
    "one page",
  );
  const start = await f.call("/delete", "POST", { name: "Bracket build" });
  assert.equal(start.result.deleting, true);
  assert.throws(
    () =>
      f.db.sqlite
        .prepare(
          "INSERT INTO engine_item_links(project_id,item_id,source_project_id,source_item_id,source_revision) VALUES(?,?,?,?,1)",
        )
        .run(proxyProject, proxyId, f.projectId, f.itemId),
    /PROJECT_DELETING/,
  );
  assert.throws(
    () =>
      f.db.sqlite
        .prepare(
          "INSERT INTO engine_library_spaces(project_id,owner_id) VALUES(?,?)",
        )
        .run(f.projectId, f.owner.id),
    /PROJECT_DELETING/,
  );
});

test("library storage cannot be erased or used as a restore target, but unused items can be deleted", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const item = await command(f, "/library", null, { details: { name: "Jig" } });
  const path = projects + item.projectId;
  const state = await (await api(f, path + "/state")).json();
  const blocked = await command(
    f,
    path + "/delete",
    state.project.revision,
    { name: state.project.name },
    409,
  );
  assert.match(blocked.error, /library/i);
  assert.equal(await deletionJob(f.db, item.projectId), null);
  const backup = await (
    await api(f, projects + f.projectId + "/export")
  ).text();
  const failed = await restore(f, path, backup, id());
  assert.equal(failed.status, 409);
  assert.equal(
    f.db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM engine_restore_jobs WHERE project_id=?",
      )
      .get(item.projectId).n,
    0,
  );
  const removal = path + "/occurrences/" + item.occurrenceId + "/delete";
  const { partId } = state.libraryItems.find((i) => i.itemId === item.itemId);
  await command(
    f,
    removal,
    item.revision,
    { title: "Jig", partId: "stale" },
    409,
  );
  const receipt = await command(f, removal, item.revision, {
    title: "Jig",
    partId,
  });
  assert.equal(receipt.itemDeleted, true);
  assert.equal((await (await api(f, path + "/state")).json()).items.length, 0);
});

function restore(f, path, body, operationId) {
  return api(f, path + "/import-copy?name=Recovered", {
    method: "POST",
    headers: {
      origin,
      "x-project-revision": "new",
      "x-operation-id": operationId,
    },
    body,
  });
}

test("project-only recovery reports detached pins and duplicate numbers without linking to a source", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const { path, link } = await destination(f);
  const pin = await link();
  const backup = await (await api(f, path + "/export")).text();
  const copy = projects + id(),
    operation = id();
  const result = await (await restore(f, copy, backup, operation)).json();
  assert.equal(result.recovery.detachedItems, 1);
  assert.equal(result.recovery.duplicatePartNumbers, 1);
  const state = await (await api(f, copy + "/state")).json();
  assert.deepEqual(state.libraryLinks, []);
  assert.equal(state.items[0].id, pin.itemId);
  assert.equal(
    state.items[0].part_number,
    (await f.call("/state")).result.items[0].part_number,
  );
  assert.deepEqual(
    await (await restore(f, copy, backup, operation)).json(),
    result,
  );
  assert.equal(
    (await (await api(f, path + "/state")).json()).libraryLinks.length,
    1,
  );
});
