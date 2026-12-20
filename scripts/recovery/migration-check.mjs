// Offline rehearsal only. Never persist row data, object keys or individual hashes.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  initializeProjectEngine,
  projectEngineSchemaReady,
} from "../../functions/api/project-engine-migrations.js";
import {
  latestSchemaVersion,
  migrateWorkshop,
  readSchemaVersion,
} from "../../functions/api/workshop-migrations.js";

// Compare every pre-existing column, allowing additive schema changes.
// Optional modules can be absent in older archives.
const protectedTables = [
  "company_workspaces",
  "company_records",
  "company_activity",
  "engine_projects",
  "engine_project_numbers",
  "engine_project_deletions",
  "engine_instruction_deletions",
  "engine_items",
  "engine_item_links",
  "engine_library_spaces",
  "engine_occurrences",
  "engine_selections",
  "engine_configurations",
  "engine_events",
  "engine_steps",
  "engine_records",
  "engine_snapshot_values",
  "engine_files",
  "engine_file_links",
  "engine_media",
  "workshop_products",
  "workshop_uses",
  "workshop_attachments",
  "inventory_heads",
  "inventory_records",
  "inventory_routes",
];

function digest(values) {
  return createHash("sha256")
    .update(JSON.stringify(values.sort()))
    .digest("hex");
}

async function objectInventory(bucket) {
  const entries = [];
  let cursor,
    bytes = 0;
  do {
    const page = await bucket.list({ cursor });
    for (const { key } of page.objects) {
      const object = await bucket.get(key);
      if (!object) throw Error("A recovery object is missing.");
      const hash = createHash("sha256");
      for await (const chunk of object.body) hash.update(chunk);
      entries.push(
        JSON.stringify([
          key,
          object.size,
          hash.digest("hex"),
          Object.entries(object.httpMetadata).sort(),
          Object.entries(object.customMetadata).sort(),
        ]),
      );
      bytes += object.size;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { objects: entries.length, bytes, digest: digest(entries) };
}

async function snapshot(db, bucket, baseline) {
  const rows = async (sql) => (await db.prepare(sql).all()).results;
  if ((await rows("PRAGMA foreign_key_check")).length)
    throw Error("Recovery migration check found broken foreign keys.");
  const names = new Set(
    (await rows("SELECT name FROM sqlite_master WHERE type='table'")).map(
      (row) => row.name,
    ),
  );
  const versions = {
    projects: names.has("project_engine_migrations")
      ? (
          await db
            .prepare(
              "SELECT MAX(version) AS version FROM project_engine_migrations",
            )
            .first()
        ).version
      : 0,
    workshop: await readSchemaVersion(db),
  };
  const tables = {},
    counts = {};
  for (const name of protectedTables) {
    if (!names.has(name)) {
      if (baseline?.tables[name])
        throw Error("Migration removed " + name + ".");
      continue;
    }
    const available = (await rows("PRAGMA table_info(" + name + ")")).map(
      (col) => col.name,
    );
    const columns = baseline?.tables[name]?.columns ?? available;
    // Project migration 15 preserves the original field under this name
    // even for fenced projects that cannot receive the new owner value.
    const fields =
      name === "engine_projects" && baseline?.versions.projects < 15
        ? columns.map((key) =>
            key === "owner_name" ? "legacy_owner_name" : key,
          )
        : columns;
    if (fields.some((key) => !available.includes(key)))
      throw Error("Migration removed a protected column from " + name + ".");
    const records = await rows("SELECT * FROM " + name);
    tables[name] = {
      columns,
      size: records.length,
      digest: digest(
        records.map((row) => JSON.stringify(fields.map((key) => row[key]))),
      ),
    };
    if (name === "engine_events")
      counts.revisions = records.filter(
        (row) => row.type === "revision",
      ).length;
    if (name === "inventory_records") {
      const balances = records.filter((row) => row.kind === "items");
      counts.balances = balances.length;
      counts.nonzeroBalances = balances.filter(
        (row) => JSON.parse(row.payload).onHand !== 0,
      ).length;
      counts.movements = records.filter(
        (row) => row.kind === "movements",
      ).length;
      counts.purchaseOrders = records.filter(
        (row) => row.kind === "orders",
      ).length;
    }
    if (name === "inventory_routes")
      counts.workOrders = records.filter(
        (row) =>
          row.kind === "batches" &&
          JSON.parse(row.payload).recordType === "workOrder",
      ).length;
  }
  const {
    objects,
    bytes,
    digest: objectDigest,
  } = await objectInventory(bucket);
  return {
    versions,
    tables,
    objectDigest,
    counts: {
      items: tables.engine_items?.size ?? 0,
      itemLinks: tables.engine_item_links?.size ?? 0,
      placements: tables.engine_occurrences?.size ?? 0,
      revisions: counts.revisions ?? 0,
      configurations: tables.engine_configurations?.size ?? 0,
      files: tables.engine_files?.size ?? 0,
      fileLinks: tables.engine_file_links?.size ?? 0,
      media: tables.engine_media?.size ?? 0,
      balances: counts.balances ?? 0,
      nonzeroBalances: counts.nonzeroBalances ?? 0,
      movements: counts.movements ?? 0,
      purchaseOrders: counts.purchaseOrders ?? 0,
      workOrders: counts.workOrders ?? 0,
      objects,
      bytes,
    },
  };
}

// Call only on a disposable restored copy, before any application reads or probes.
export async function checkRecoveryMigration(
  db,
  bucket,
  migrate = async () => {
    await initializeProjectEngine(db);
    await migrateWorkshop(db);
  },
) {
  const before = await snapshot(db, bucket);
  await migrate();
  const after = await snapshot(db, bucket, before);
  if (
    !(await projectEngineSchemaReady(db)) ||
    after.versions.workshop !== latestSchemaVersion
  )
    throw Error("Recovery did not reach the expected schema versions.");
  for (const [name, table] of Object.entries(before.tables)) {
    if (!isDeepStrictEqual(table, after.tables[name]))
      throw Error("Recovery migration changed protected data in " + name + ".");
  }
  if (before.objectDigest !== after.objectDigest)
    throw Error("Recovery migration changed object keys, bytes or metadata.");
  if (!isDeepStrictEqual(before.counts, after.counts))
    throw Error("Recovery migration changed domain counts.");
  const summary = ({ versions, counts }) => ({ versions, counts });
  return {
    before: summary(before),
    after: summary(after),
    matched: true,
    foreignKeyErrors: 0,
  };
}
