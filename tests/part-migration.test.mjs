import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  partMigration,
  isPartsOwner,
} from "../functions/api/part-migration.js";
import { partOrganization } from "../functions/api/part-organization.js";
import { listsKey } from "../functions/api/part-migration-store.js";
import { createProject } from "../functions/api/project-workspace-commands.js";
import {
  libraryDirectory,
  standaloneSpace,
} from "../functions/api/item-library.js";
import {
  database,
  siteBackupExcluded,
} from "../functions/api/site-data-backup.js";
import { engineOrigin, engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

const headers = { origin: engineOrigin, "content-type": "application/json" };
const endpoint = engineOrigin + "/api/project-engine/";
const input = (path, body, method = "POST") =>
  new globalThis.Request(
    endpoint + path,
    body === undefined ? {} : { method, headers, body: JSON.stringify(body) },
  );
async function result(response, expected = 200) {
  const res = await response;
  const body = await res.json();
  assert.equal(res.status, expected, JSON.stringify(body).slice(0, 200));
  assert.match(res.headers.get("cache-control"), /no-store/);
  return body;
}
async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { env, db } = f,
    owner = { ...f.owner, role: "admin" };
  const migrate = (body, status = 200, user = owner) =>
    result(partMigration(input("part-migration", body), env, user), status);
  const lists = (body, status = 200) =>
    result(
      partOrganization(
        input("part-organization", body, "PUT"),
        env.PHOTOS,
        owner.id,
        db,
      ),
      status,
    );
  const active = () => isPartsOwner(db, owner.id);
  const directory = () => libraryDirectory(db, owner.id);
  return { ...f, migrate, lists, owner, active, directory };
}

test("the review includes development tests, files and empty records, without double counting pinned parts or rewriting originals", async (t) => {
  const f = await setup(t);
  const linked = await destination(f),
    trial = await destination(f, f.owner, "TST"),
    archived = await destination(f, f.owner, "ARC");
  const other = await destination(f, { id: "other-owner" });
  const gearbox = await f.add("Gearbox", { assembly: true });
  const wheel = await f.add("Drive gear", {
    parent: gearbox.occurrenceId,
    quantity: 3,
  });
  const held = (await f.directory()).items.find(
    (i) => i.itemId === wheel.itemId,
  );
  ok(await linked.use({ sourcePartId: held.partId, build: { quantity: 9 } }));
  ok(
    await trial.call("", "PATCH", {
      developmentTest: {
        parentId: f.projectId,
        objective: "Calibrate",
        status: "in-progress",
      },
    }),
  );
  ok(await archived.call("/archive", "POST", { archived: true }));
  const fileKey = "project-engine/files/" + trial.projectId + "/sample";
  await f.env.PHOTOS.put(fileKey, "abc");
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_files(id,project_id,name,content_type,r2_key,state,size,sha256,created_at) VALUES(?,?,?,?,?,'ready',3,?,?)",
    )
    .run(
      randomUUID(),
      trial.projectId,
      "sample",
      "text/plain",
      fileKey,
      "a".repeat(64),
      new Date().toISOString(),
    );
  const tables = [
    "projects",
    "occurrences",
    "items",
    "part_keys",
    "events",
    "files",
    "item_links",
  ];
  const before = () =>
    tables.map((tab) =>
      f.db.sqlite.prepare("SELECT * FROM engine_" + tab).all(),
    );
  const originals = before();
  const review = await f.migrate();
  assert.equal(review.report.blocked, "");
  assert.equal(review.report.scopes.length, 4);
  assert.equal(review.report.archived, 1);
  assert.equal(review.report.items, 2);
  assert.equal(review.report.shared, 1);
  assert.equal(review.report.files, 1);
  assert.equal(review.report.bytes, 3);
  assert(!review.report.scopes.some((s) => s.id === other.projectId));
  const empty = review.report.scopes.find((s) => s.id === trial.projectId);
  assert.equal(empty.parentId, f.projectId);
  assert.equal(empty.empty, true);
  assert.equal(empty.hasEvidence, true);
  assert.equal(empty.testNotes, 1);
  assert.equal(empty.files, 1);
  assert.equal(await f.active(), false);
  assert.equal(await f.env.PHOTOS.head(listsKey(f.owner.id)), null);
  await f.migrate({ revision: review.revision }, 409, {
    id: "other-owner",
    role: "admin",
  });
  const moved = await f.migrate({ revision: review.revision });
  assert.equal(moved.migrated, true);
  assert.deepEqual(await f.migrate({ revision: review.revision }), moved);
  assert.deepEqual(await f.migrate(), moved);
  assert.equal(await isPartsOwner(f.db, "other-owner"), false);
  assert.deepEqual(before(), originals);
  const data = await f.lists();
  assert.equal(data.collections.length, 3);
  assert(!JSON.stringify(data).includes("workspace:"));
  assert.equal((await f.env.PHOTOS.get(fileKey)).size, 3);
  const dir = await f.directory();
  assert.equal(dir.items.filter((i) => i.partId === held.partId).length, 1);
  assert.equal(
    dir.items.find((i) => i.itemId === gearbox.itemId).components[0].quantity,
    3,
  );
  assert.deepEqual(f.db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
});

test("retain edited lists and explicit removals, retire header shortcuts and preserve independent stock tags", async (t) => {
  const f = await setup(t);
  const removed = await destination(f);
  const used = await f.add("Pin");
  const id = (await f.directory()).items.find(
    (i) => i.itemId === used.itemId,
  ).partId;
  const initial = await f.lists();
  const group = initial.collections.find(
    (g) => g.id === "legacy-" + f.projectId,
  );
  const linked = "workspace:" + f.projectId;
  group.name = "An edited collection";
  group.description = "Preserve these notes";
  group.partIds = [linked, "catalog:cable"];
  const edited = await f.lists({
    ...initial,
    collections: [group],
    pinned: [linked, id],
    commonStock: [id],
  });
  const review = await f.migrate();
  const newer = await f.lists({ ...edited, commonStock: [id, "catalog:bolt"] });
  await f.migrate({ revision: review.revision }, 409);
  assert.equal(await f.active(), false);
  const current = await f.migrate();
  const moved = await f.migrate({ revision: current.revision });
  const first = moved.report.scopes.find((s) => s.id === f.projectId);
  assert.deepEqual(first.partIds, [id]);
  assert.equal(
    moved.report.scopes.find((s) => s.id === removed.projectId).collectionId,
    null,
  );
  assert.deepEqual(moved.report.shortcuts, [
    { id: f.projectId, list: "pinned" },
    { id: f.projectId, collectionId: group.id },
  ]);
  const saved = await f.lists();
  assert.deepEqual(saved.collections, [
    { ...group, partIds: ["catalog:cable"] },
  ]);
  assert.deepEqual(saved.pinned, [id]);
  assert.deepEqual(saved.commonStock, [id, "catalog:bolt"]);
  await f.lists(newer, 409);
  await f.lists({ ...saved, pinned: [linked] }, 409);
  const after = await f.lists({ ...saved, collections: [] });
  assert.deepEqual(await f.lists(), after);
  assert.deepEqual(await f.migrate(), moved);
});

test("a concurrent engineering edit after R2 staging cannot activate a stale review or lose an organization save", async (t) => {
  const f = await setup(t);
  await f.add("Base");
  const first = await f.lists();
  const review = await f.migrate();
  const bucket = f.env.PHOTOS;
  const put = bucket.put.bind(bucket);
  let raced = false;
  bucket.put = async (...args) => {
    const saved = await put(...args);
    if (!raced && args[0] === listsKey(f.owner.id)) {
      raced = true;
      await f.add("Another part");
    }
    return saved;
  };
  await f.migrate({ revision: review.revision }, 409);
  assert.equal(raced, true);
  assert.equal(await f.active(), false);
  const pending = await f.lists();
  assert.deepEqual(pending.collections, first.collections);
  assert.notEqual(pending.revision, first.revision);
  await f.lists({ ...pending, pinned: ["catalog:peg"] });
  const latest = await f.migrate();
  assert.equal(latest.report.items, 2);
  await f.migrate({ revision: latest.revision });
  assert.deepEqual((await f.lists()).pinned, ["catalog:peg"]);
  await f.lists(pending, 409);
});

test("failure after staging can retry from the same review and never revive a stale tab's shortcut", async (t) => {
  const f = await setup(t);
  await f.add("Part");
  const org = await f.lists();
  const review = await f.migrate();
  const bucket = f.env.PHOTOS,
    put = bucket.put.bind(bucket);
  bucket.put = async (...args) => {
    await put(...args);
    bucket.put = put;
    throw Error("Simulated lost response");
  };
  await f.migrate({ revision: review.revision }, 503);
  const interrupted = await f.lists();
  assert.deepEqual(interrupted.collections, org.collections);
  assert.equal(await f.active(), false);
  const retry = await f.migrate({ revision: review.revision });
  assert(retry.migrated);
  await f.lists(interrupted, 409);
  const saved = await f.lists();
  assert(!saved.collections[0].partIds.includes("workspace:" + f.projectId));
  await f.lists({ ...saved, pinned: saved.collections[0].partIds });
  assert.deepEqual(await f.migrate({ revision: review.revision }), retry);
  assert.deepEqual((await f.lists()).pinned, saved.collections[0].partIds);
});

test("a competing organization PUT wins against a stale migration at the R2 precondition", async (t) => {
  const f = await setup(t);
  const org = await f.lists();
  const { revision } = await f.migrate();
  const bucket = f.env.PHOTOS,
    put = bucket.put.bind(bucket);
  bucket.put = async (...args) => {
    bucket.put = put;
    await f.lists({ ...org, pinned: ["catalog:winning"] });
    return put(...args);
  };
  await f.migrate({ revision }, 409);
  assert.equal(await f.active(), false);
  assert.deepEqual((await f.lists()).pinned, ["catalog:winning"]);
  const current = await f.migrate();
  await f.migrate({ revision: current.revision });
  assert.deepEqual((await f.lists()).pinned, ["catalog:winning"]);
});

test("owner, origin, review body, unknown links, deletions and recoveries are checked before moves", async (t) => {
  const f = await setup(t);
  await f.migrate(undefined, 401, { ...f.owner, role: "member" });
  const { revision } = await f.migrate();
  const req = input("part-migration", { revision });
  req.headers.set("origin", "https://cross-site.example.test");
  await result(partMigration(req, f.env, f.owner), 403);
  await f.migrate({ revision, scopes: [] }, 400);
  await f.migrate({ revision: "bad" }, 400);
  let data = await f.lists();
  const unknown = await f.lists({
    ...data,
    pinned: ["workspace:" + randomUUID()],
  });
  let review = await f.migrate();
  assert.match(review.report.blocked, /shortcut/);
  await f.migrate({ revision: review.revision }, 409);
  await f.lists({ ...unknown, pinned: [] });
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_restore_jobs(id,project_id,actor_id,operation_id,state,row_count,created_at) VALUES(?,?,?,?, 'staging',0,?)",
    )
    .run(
      randomUUID(),
      randomUUID(),
      f.owner.id,
      randomUUID(),
      new Date().toISOString(),
    );
  review = await f.migrate();
  assert.match(review.report.blocked, /recovery/);
  await f.migrate({ revision: review.revision }, 409);
  assert.equal(await f.active(), false);
});

test("the admission fence prevents old build creation or erasure and still permits private Parts storage", async (t) => {
  const f = await setup(t);
  const { revision } = await f.migrate();
  await f.migrate({ revision });
  const id = randomUUID();
  await assert.rejects(
    createProject(
      f.db,
      {
        actorId: f.owner.id,
        projectId: id,
        expectedRevision: null,
        operationId: randomUUID(),
        payload: { name: "Stale" },
      },
      { name: "Stale" },
      f.env,
    ),
    (e) => e.status === 409,
  );
  assert.throws(
    () =>
      f.db.sqlite
        .prepare(
          "INSERT INTO engine_project_deletions(id,project_id,actor_id,expected_revision,request_hash,created_at) VALUES(?,?,?,?,?,?)",
        )
        .run(
          randomUUID(),
          f.projectId,
          f.owner.id,
          f.revision(),
          "a".repeat(64),
          new Date().toISOString(),
        ),
    /PARTS_STORAGE_IN_USE/,
  );
  const library = await standaloneSpace(f.db, f.owner.id, f.env);
  assert.ok(library);
  assert.equal(await f.active(), true);
});

test("whole-site backups include the active and preparation schema, the conversion receipt and the R2 list", async (t) => {
  const f = await setup(t);
  await f.add("Jaw");
  const { revision } = await f.migrate();
  const saved = await f.migrate({ revision });
  for (const automatic of [false, true]) {
    const rows = await Array.fromAsync(database(f.db, { automatic }));
    const schema = rows[0].objects;
    for (const name of [
      "engine_parts_preparations",
      "engine_parts_owners",
      "engine_parts_stop_restore",
      "engine_parts_protect_storage",
    ])
      assert(schema.some((obj) => obj.name === name));
    const record = rows.find(
      (row) => row.table === "engine_parts_owners",
    ).value;
    assert.deepEqual(JSON.parse(record.report), saved.report);
    const key = listsKey(f.owner.id);
    assert.equal(siteBackupExcluded(key, automatic), false);
    assert.ok(await f.env.PHOTOS.get(key));
  }
});

test("migration reads never create the engineering schema on first access", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  await result(
    partMigration(
      input("part-migration"),
      { WORKSHOP_DB: db, PHOTOS: new TestR2() },
      { id: "fresh", role: "admin" },
    ),
    409,
  );
  assert.equal(
    db.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master").get().n,
    0,
  );
});

test("a user save after staging cancels the switch and survives retry", async (t) => {
  const f = await setup(t);
  const before = await f.lists();
  const { revision } = await f.migrate();
  const bucket = f.env.PHOTOS,
    put = bucket.put.bind(bucket);
  bucket.put = async (...args) => {
    const staged = await put(...args);
    bucket.put = put;
    const during = await f.lists();
    assert.deepEqual(during.collections, before.collections);
    await f.lists({ ...during, pinned: ["catalog:winner"] });
    return staged;
  };
  await f.migrate({ revision }, 409);
  assert.equal(await f.active(), false);
  assert.deepEqual((await f.lists()).pinned, ["catalog:winner"]);
  const current = await f.migrate();
  await f.migrate({ revision: current.revision });
  assert.deepEqual((await f.lists()).pinned, ["catalog:winner"]);
});

test("a late migration response cannot overwrite a competing switch or an edit made after it", async (t) => {
  const f = await setup(t);
  const { revision } = await f.migrate();
  const bucket = f.env.PHOTOS,
    put = bucket.put.bind(bucket);
  let committed;
  bucket.put = async (...args) => {
    const staged = await put(...args);
    bucket.put = put;
    committed = await f.migrate({ revision });
    const current = await f.lists();
    await f.lists({ ...current, pinned: ["catalog:committed"] });
    return staged;
  };
  const late = await f.migrate({ revision });
  assert.deepEqual(late, committed);
  assert.deepEqual((await f.lists()).pinned, ["catalog:committed"]);
  assert.equal(
    f.db.sqlite.prepare("SELECT count(*) AS n FROM engine_parts_owners").get()
      .n,
    1,
  );
});

test("a deletion already in progress bars activation before any R2 preparation", async (t) => {
  const f = await setup(t);
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_project_deletions(id,project_id,actor_id,expected_revision,request_hash,created_at) VALUES(?,?,?,?,?,?)",
    )
    .run(
      randomUUID(),
      f.projectId,
      f.owner.id,
      f.revision(),
      "a".repeat(64),
      new Date().toISOString(),
    );
  const review = await f.migrate();
  assert.match(review.report.blocked, /deletion/);
  await f.migrate({ revision: review.revision }, 409);
  assert.equal(await f.active(), false);
  assert.equal(await f.env.PHOTOS.get(listsKey(f.owner.id)), null);
});

test("new builds created after the last list save can be seeded without reviving an older removal", async (t) => {
  const f = await setup(t);
  const initial = await f.lists();
  await f.lists({ ...initial, collections: [] });
  // The small R2 fixture returns upload dates only on head(). Reproduce a
  // save between two creations without relying on wall-clock resolution.
  const savedAt = new Date();
  f.db.sqlite
    .prepare("UPDATE engine_projects SET created_at=? WHERE id=?")
    .run(new Date(savedAt.getTime() - 1000).toISOString(), f.projectId);
  const newer = await destination(f);
  f.db.sqlite
    .prepare("UPDATE engine_projects SET created_at=? WHERE id=?")
    .run(new Date(savedAt.getTime() + 1000).toISOString(), newer.projectId);
  const bucket = f.env.PHOTOS,
    get = bucket.get.bind(bucket);
  bucket.get = async (...args) => ({
    ...(await get(...args)),
    uploaded: savedAt,
  });
  const { revision } = await f.migrate();
  await f.migrate({ revision });
  assert.deepEqual(
    (await f.lists()).collections.map((c) => c.id),
    ["legacy-" + newer.projectId],
  );
});

test("a review racing with an activation sees the frozen receipt", async (t) => {
  const f = await setup(t);
  const { revision } = await f.migrate();
  const bucket = f.env.PHOTOS,
    get = bucket.get.bind(bucket);
  let committed;
  bucket.get = async (...args) => {
    bucket.get = get;
    committed = await f.migrate({ revision });
    return get(...args);
  };
  const during = await f.migrate();
  assert.deepEqual(during, committed);
});
