import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initializeProjectEngine,
  PROJECT_ENGINE_SCHEMA_VERSION,
} from "../functions/api/project-engine-migrations.js";
import {
  migrateWorkshop,
  migrations,
  latestSchemaVersion,
} from "../functions/api/workshop-migrations.js";
import { checkRecoveryMigration } from "../scripts/recovery/migration-check.mjs";
import { workspaceState } from "../functions/api/company-store.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

async function installThrough(t, db, version) {
  let batch = 0;
  const log = t.mock.method(console, "error", () => {});
  await assert.rejects(
    initializeProjectEngine({
      prepare: (sql) => db.prepare(sql),
      batch: (statements) => {
        if (++batch > version) throw Error("Stop at target version");
        return db.batch(statements);
      },
    }),
    /Stop at target version/,
  );
  log.mock.restore();
}

test("a populated older schema survives migration and a second run", async (t) => {
  const db = new TestD1(),
    bucket = new TestR2();
  t.after(() => db.close());
  // Before the occurrence table rebuild, number assignment and extra step columns.
  await installThrough(t, db, 14);
  await migrateWorkshop(
    db,
    migrations.filter((m) => m.version <= 7),
  );
  db.sqlite.exec(`
    INSERT INTO engine_projects(id, owner_id, name, revision, created_at)
      VALUES('project', 'owner', 'Synthetic project', 'revision', '2026-01-01');
    INSERT INTO engine_items(id, project_id, name, part_number, kind, source, fields, created_at, revision_level)
      VALUES('part', 'project', 'Bracket', 'B-1', 'part', 'custom', '{}', '2026-01-01', 2);
    INSERT INTO engine_occurrences(id, project_id, item_id, quantity)
      VALUES('first', 'project', 'part', 3), ('second', 'project', 'part', 2);
    INSERT INTO engine_steps(id, project_id, item_id, title, body, created_at)
      VALUES('step', 'project', 'part', 'Drill', 'Use fixture', '2026-01-01');
    INSERT INTO engine_events(id, project_id, item_id, type, title, payload, created_at)
      VALUES('event', 'project', 'part', 'revision', 'Revision 1', '{"level":1}', '2026-01-01');
  `);
  const report = await checkRecoveryMigration(db, bucket);
  assert.deepEqual(report.before.versions, { projects: 14, workshop: 7 });
  assert.deepEqual(report.after.versions, {
    projects: PROJECT_ENGINE_SCHEMA_VERSION,
    workshop: latestSchemaVersion,
  });
  assert.deepEqual(report.before.counts, report.after.counts);
  assert.equal(report.after.counts.placements, 2);
  assert.equal(report.after.counts.revisions, 1);
  assert.equal(report.after.counts.balances, 0);
  assert.equal((await checkRecoveryMigration(db, bucket)).matched, true);
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("UPDATE engine_projects SET prefix='BAD'"),
    ),
    /engine_projects/,
  );
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec(
        "INSERT INTO engine_project_numbers VALUES('phantom', 9999)",
      ),
    ),
    /engine_project_numbers/,
  );
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("UPDATE engine_occurrences SET quantity=5-quantity"),
    ),
    /engine_occurrences/,
  ); // Same count and total, different placements.
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("UPDATE engine_items SET revision_level=3"),
    ),
    /engine_items/,
  );
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("DELETE FROM engine_events"),
    ),
    /engine_events/,
  );
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("DROP TABLE engine_snapshot_values"),
    ),
    /Migration removed/,
  );
});

test("v20 migration preserves existing company and stock IDs and covers private, pinned and unpublished parts", async (t) => {
  const db = new TestD1(),
    bucket = new TestR2();
  t.after(() => db.close());
  await installThrough(t, db, 20);
  await migrateWorkshop(db);
  db.sqlite.exec(`
    INSERT INTO engine_projects(id,owner_id,name,revision,created_at,restore_job_id) VALUES
      ('source','owner','First','rev','2026-01-01',NULL),
      ('use','owner','Second','rev','2026-01-01',NULL),
      ('library','owner','Private','rev','2026-01-01',NULL),
      ('copy','other','Separate owner','rev','2026-01-01',NULL),
      ('staging','owner','Restoring','rev','2026-01-01','job'),
      ('deleting','owner','Deleting','rev','2026-01-01',NULL);
    INSERT INTO engine_library_spaces(project_id,owner_id) VALUES('library','owner');
    INSERT INTO engine_items(project_id,id,name,part_number,kind,source,fields,created_at)
      SELECT id,'item','Bracket','BR100','part','custom','{}','2026-01-01' FROM engine_projects;
    INSERT INTO engine_item_links(project_id,item_id,source_project_id,source_item_id,source_revision)
      VALUES('use','item','source','item',1);
    INSERT INTO engine_project_deletions(id,project_id,actor_id,expected_revision,request_hash,created_at)
      VALUES('job','deleting','owner','rev',hex(zeroblob(32)),'2026-01-01');
  `);
  const company = await workspaceState(db, "owner");
  const existingId = "ab".repeat(16);
  db.sqlite
    .prepare(
      `INSERT INTO company_records(workspace_id,record_id,source_key)
    VALUES(?,?,json_array('part','source','item',''))`,
    )
    .run(company.id, existingId);
  const stock = { id: "balance", projectId: "use", itemId: "item", onHand: 7 };
  await commitInventory(
    db,
    { ownerId: "owner", userId: "owner", admin: true },
    {
      operationId: crypto.randomUUID(),
      expectedRevision: "empty-v1",
      action: "saveItem",
    },
    (data) => {
      data.items.push(stock);
    },
  );
  const report = await checkRecoveryMigration(db, bucket);
  assert.equal(report.before.versions.projects, 20);
  assert.deepEqual(report.registry, {
    originals: 5,
    pins: 1,
    published: 4,
    archivedProjects: 0,
  });
  const resolved = () =>
    db.sqlite
      .prepare(
        "SELECT project_id,part_id FROM engine_part_keys ORDER BY project_id",
      )
      .all();
  const keys = Object.fromEntries(
    resolved().map((row) => [row.project_id, row.part_id]),
  );
  assert.deepEqual(Object.keys(keys), ["copy", "library", "source", "use"]);
  assert.equal(keys.source, existingId);
  assert.equal(keys.use, existingId);
  assert.equal(new Set(Object.values(keys)).size, 3);
  assert.deepEqual((await loadInventory(db, "owner")).items, [
    { ...stock, partId: existingId },
  ]);

  db.sqlite.exec(
    "INSERT INTO engine_project_archives(project_id,archived_at) VALUES('source','2026-02-01')",
  );
  const again = await checkRecoveryMigration(db, bucket);
  assert.deepEqual(again.registry, { ...report.registry, archivedProjects: 1 });
  assert.equal(
    db.sqlite.prepare("SELECT payload FROM inventory_records").get().payload,
    JSON.stringify(stock),
  );
  assert.equal(
    db.sqlite.prepare("SELECT record_id FROM company_records").get().record_id,
    existingId,
  );
  // Keep the row count identical but point a project pin back at itself.
  db.sqlite.exec(`
    CREATE TEMP VIEW engine_part_keys AS
      SELECT project_id,item_id,part_id,owner_id,project_id AS source_project_id,
        item_id AS source_item_id FROM main.engine_part_keys
  `);
  await assert.rejects(
    checkRecoveryMigration(db, bucket),
    /published originals and pins/,
  );
  db.sqlite.exec("DROP VIEW temp.engine_part_keys");
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec("UPDATE inventory_records SET id='unrelated'"),
    ),
    /inventory_records/,
  );
  await assert.rejects(
    checkRecoveryMigration(db, bucket, () =>
      db.sqlite.exec(
        "UPDATE engine_company_parts SET part_id=lower(hex(randomblob(16))) WHERE storage_id='source'",
      ),
    ),
    /engine_company_parts/,
  );
  db.sqlite.exec("DELETE FROM engine_company_parts WHERE storage_id='staging'");
  await assert.rejects(
    checkRecoveryMigration(db, bucket),
    /part registry entries/,
  );
});
