import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectDirectory } from "../functions/api/project-directory.js";

const archive = (f, archived, options) =>
  f.call("/archive", "POST", { archived }, options);

test("project archive and restore are versioned, replayable and scoped to one project", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  await f.add("Bracket", { quantity: 3 });
  const other = await destination(f);
  const options = { operationId: crypto.randomUUID(), revision: f.revision() };
  const saved = ok(await archive(f, true, options));
  assert.notEqual(saved.revision, options.revision);
  assert.deepEqual(ok(await archive(f, true, options)), saved);
  const archived = ok(await f.call("/state")).project;
  assert.ok(archived.archived_at);
  assert.equal(archived.revision, saved.revision);
  const directory = await projectDirectory(f.db, f.owner.id);
  const project = directory.find((p) => p.id === f.projectId);
  assert.equal(project.archived_at, archived.archived_at);
  assert.equal(project.part_qty, 3);
  assert.equal(
    directory.find((p) => p.id === other.projectId).archived_at,
    null,
  );

  const noChange = ok(await archive(f, true));
  assert.equal(noChange.revision, saved.revision);
  assert.equal(noChange.noop, true);
  assert.equal(
    (await archive(f, false, { revision: options.revision })).status,
    409,
  );
  const restored = ok(await archive(f, false));
  assert.notEqual(restored.revision, saved.revision);
  assert.equal(ok(await f.call("/state")).project.archived_at, null);
});

test("project archive rejects invalid choices, another owner and private part storage", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  for (const flag of [undefined, null, "false", 1])
    assert.equal((await archive(f, flag)).status, 400);
  assert.equal(
    (await archive(f, true, { owner: { id: "someone-else" } })).status,
    404,
  );
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_library_spaces(project_id,owner_id) VALUES(?,?)",
    )
    .run(f.projectId, f.owner.id);
  assert.equal((await archive(f, true)).status, 404);
  assert.equal(
    f.db.sqlite
      .prepare("SELECT count(*) AS n FROM engine_project_archives")
      .get().n,
    0,
  );
});

test("a test and its parent can be archived separately without losing their link", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const child = await destination(f);
  const data = {
    developmentTest: { parentId: f.projectId, status: "in-progress" },
  };
  const children = async () =>
    ok(await f.call("/development")).projects.filter(
      (p) => p.id !== f.projectId,
    );
  ok(await archive(child, true));
  assert.equal((await child.call("", "PATCH", data)).status, 409);
  ok(await archive(child, false));
  ok(await archive(f, true));
  assert.equal((await child.call("", "PATCH", data)).status, 400);
  ok(await archive(f, false));
  ok(await child.call("", "PATCH", data));
  ok(await archive(f, true));
  data.developmentTest.status = "complete";
  ok(await child.call("", "PATCH", data));
  assert.equal((await children())[0].test.status, "complete");
  ok(await archive(child, true));
  assert.deepEqual(await children(), []);
  ok(await archive(f, false));
  assert.deepEqual(await children(), []);
  const row = (await projectDirectory(f.db, f.owner.id)).find(
    (p) => p.id === child.projectId,
  );
  assert.equal(row.test_parent_id, f.projectId);
  assert.ok(row.archived_at);
  ok(await archive(child, false));
  assert.equal((await children())[0].id, child.projectId);
});
