import { PROJECT_ENGINE_SCHEMA_VERSION } from "./project-engine-migrations.js";
import {
  latestSchemaVersion,
  readSchemaVersion,
} from "./workshop-migrations.js";
import { backlinksOf } from "../../assets/lessons-model.js";
import { validId } from "../../assets/family-model.js";
// Leaf metadata only. Files, children and saved/project references block Delete.
const tables = {
  category: "workshop_categories",
  family: "workshop_families",
  product: "workshop_products",
  lesson: "lessons",
};
const blocked =
  "Cannot delete because other items or saved revisions use this item. Archive it instead.";
const condition = (sql, ...values) => ({ sql, values });
async function plan(db, kind, id) {
  if ((await readSchemaVersion(db)) !== latestSchemaVersion)
    throw Object.assign(
      Error("Update the website before deleting from this database version."),
      { status: 409 },
    );
  const table = tables[kind];
  if (!table || typeof id !== "string" || !id || id.length > 120)
    throw Object.assign(Error("Item not found."), { status: 404 });
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE id=?`)
    .bind(id)
    .first();
  if (!row) throw Object.assign(Error("Item not found."), { status: 404 });
  const conditions = [
    condition(
      "EXISTS(SELECT 1 FROM workshop_meta WHERE key='schema' AND CAST(value AS INTEGER)=?)",
      latestSchemaVersion,
    ),
  ];
  if (kind === "category") {
    conditions.push(
      condition(
        "NOT EXISTS(SELECT 1 FROM workshop_categories WHERE parent_id=?)",
        id,
      ),
    );
    conditions.push(
      condition(
        "NOT EXISTS(SELECT 1 FROM workshop_families WHERE category_id=?)",
        id,
      ),
    );
  }
  if (kind === "family")
    for (const [child, column] of [
      ["workshop_fields", "family_id"],
      ["workshop_products", "family_id"],
      ["workshop_uses", "family_id"],
      ["workshop_attachments", "family_id"],
    ])
      conditions.push(
        condition(`NOT EXISTS(SELECT 1 FROM ${child} WHERE ${column}=?)`, id),
      );
  if (kind === "product")
    for (const child of ["workshop_uses", "workshop_attachments"])
      conditions.push(
        condition(`NOT EXISTS(SELECT 1 FROM ${child} WHERE product_id=?)`, id),
      );
  if (kind === "lesson")
    conditions.push(
      condition("NOT EXISTS(SELECT 1 FROM lesson_photos WHERE bit_id=?)", id),
    );
  const engine = await db
    .prepare(
      "SELECT 1 AS yes FROM sqlite_master WHERE type='table' AND name='project_engine_migrations'",
    )
    .first();
  if (engine) {
    const version = await db
      .prepare("SELECT MAX(version) AS version FROM project_engine_migrations")
      .first();
    if (version.version !== PROJECT_ENGINE_SCHEMA_VERSION)
      throw Object.assign(
        Error("Update the website before deleting linked project data."),
        { status: 409 },
      );
    conditions.push(
      condition(
        "(SELECT MAX(version) FROM project_engine_migrations)=?",
        PROJECT_ENGINE_SCHEMA_VERSION,
      ),
    );
  } else
    conditions.push(
      condition(
        "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_engine_migrations')",
      ),
    );
  // Missing project tables are guarded too, so first-use initialization cannot
  // race admission and turn a checked-unused source into a referenced deletion.
  const optional = {
    ...(kind === "product"
      ? { inventory_records: [], inventory_routes: [] }
      : {}),
    engine_selections: ["snapshot", "requirements"],
    engine_configurations: ["snapshot"],
    engine_snapshot_values: ["snapshot"],
    engine_events: ["payload"],
    engine_records: ["fields", "step_snapshot"],
    engine_items: ["fields"],
    engine_restore_rows: ["data"],
  };
  for (const [name, columns] of Object.entries(optional)) {
    const exists = await db
      .prepare(
        "SELECT 1 AS yes FROM sqlite_master WHERE type='table' AND name=?",
      )
      .bind(name)
      .first();
    if (!exists) {
      conditions.push(
        condition(
          "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
          name,
        ),
      );
      continue;
    }
    for (const column of columns)
      conditions.push(
        condition(
          `NOT EXISTS(SELECT 1 FROM ${name} WHERE ${column} IS NOT NULL AND (NOT json_valid(${column}) OR instr(${column},?)>0))`,
          id,
        ),
      );
    if (name === "inventory_routes")
      conditions.push(
        condition(
          "NOT EXISTS(SELECT 1 FROM inventory_routes WHERE kind='batches' AND json_extract(payload,'$.recordType')='manufacturingOwner' AND json_extract(payload,'$.productId')=?)",
          id,
        ),
      );
    if (name === "inventory_records")
      conditions.push(
        condition(
          "NOT EXISTS(SELECT 1 FROM inventory_records WHERE kind='items' AND json_extract(payload,'$.productId')=?)",
          id,
        ),
      );
    if (name === "engine_selections")
      conditions.push(
        condition(
          "NOT EXISTS(SELECT 1 FROM engine_selections WHERE family_id=? OR product_id=?)",
          id,
          id,
        ),
      );
  }
  if (kind === "lesson") {
    const rows = (await db.prepare("SELECT * FROM lessons ORDER BY id").all())
      .results;
    const bits = rows.map((row) => ({
      ...row,
      steps: JSON.parse(row.steps),
      aliases: JSON.parse(row.aliases || "[]"),
      resolution:
        row.resolution === null
          ? null
          : { text: row.resolution, quality: row.quality },
    }));
    const target = bits.find((bit) => bit.id === id);
    if (!target)
      throw Object.assign(
        Error("This lesson changed. Reload before deleting."),
        { status: 409 },
      );
    const linked = backlinksOf(target, bits).length > 0;
    conditions.push(condition(linked ? "0" : "1"));
    const versions = JSON.stringify(
      rows.map((row) => ({ id: row.id, revision: row.revision })),
    );
    if (versions.length > 512000)
      throw Object.assign(
        Error(
          "This notebook needs a larger reference review before deleting. Archive the lesson instead.",
        ),
        { status: 409 },
      );
    conditions.push(
      condition(
        "(SELECT COUNT(*) FROM lessons)=? AND NOT EXISTS(SELECT 1 FROM lessons l LEFT JOIN json_each(?) j ON json_extract(j.value,'$.id')=l.id WHERE j.value IS NULL OR json_extract(j.value,'$.revision')<>l.revision)",
        rows.length,
        versions,
      ),
    );
  }
  const links = await db
    .prepare(
      "SELECT 1 AS yes FROM sqlite_master WHERE type='table' AND name='knowledge_links'",
    )
    .first();
  if (links)
    conditions.push(
      condition(
        "NOT EXISTS(SELECT 1 FROM knowledge_links WHERE target_id=?)",
        id,
      ),
    );
  else
    conditions.push(
      condition(
        "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='knowledge_links')",
      ),
    );
  const result = await db
    .prepare(
      "SELECT " +
        conditions.map((c) => "(" + c.sql + ")").join(" AND ") +
        " AS allowed",
    )
    .bind(...conditions.flatMap((c) => c.values))
    .first();
  return { table, row, conditions, allowed: !!result.allowed };
}
export async function catalogDeletePreview(db, kind, id) {
  const result = await plan(db, kind, id);
  return {
    allowed: result.allowed,
    reason: result.allowed ? "" : blocked,
    revision: result.row.revision,
  };
}
export async function deleteUnusedCatalogItem(db, kind, input) {
  if (!tables[kind] || !validId(input.id)) throw Error("Choose a valid item.");
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1)
    throw Error("Use the item revision you opened.");
  if (input.confirmed !== true)
    throw Error("Confirm permanent deletion first.");
  let result;
  try {
    result = await plan(db, kind, input.id);
  } catch (error) {
    if (error.status === 404) return { deleted: true };
    throw error;
  }
  if (input.expectedRevision !== result.row.revision)
    throw Object.assign(Error("This item changed. Reload before deleting."), {
      status: 409,
    });
  if (!result.allowed) throw Object.assign(Error(blocked), { status: 409 });
  const removed = await db
    .prepare(
      `DELETE FROM ${result.table} WHERE id=? AND revision=? AND ${result.conditions.map((c) => "(" + c.sql + ")").join(" AND ")}`,
    )
    .bind(
      input.id,
      input.expectedRevision,
      ...result.conditions.flatMap((c) => c.values),
    )
    .run();
  if (!removed.meta.changes)
    throw Object.assign(
      Error(
        "This item changed or acquired a connection. Reload before deleting.",
      ),
      { status: 409 },
    );
  return { deleted: true };
}
