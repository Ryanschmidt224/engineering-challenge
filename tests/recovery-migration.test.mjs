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
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

test("a populated older schema survives migration and a second run", async (t) => {
  const db = new TestD1(),
    bucket = new TestR2();
  t.after(() => db.close());
  // Install the released project migrations up to v14, before the occurrence
  // table rebuild, project number assignment and extra step columns.
  let batch = 0;
  const log = t.mock.method(console, "error", () => {});
  await assert.rejects(
    initializeProjectEngine({
      prepare: (sql) => db.prepare(sql),
      batch: (statements) => {
        if (++batch === 15) throw Error("Stop at v14");
        return db.batch(statements);
      },
    }),
    /Stop at v14/,
  );
  log.mock.restore();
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
