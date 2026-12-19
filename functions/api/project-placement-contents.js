import { statement } from "./project-state.js";

// This runs only for the last placement. Follow ownership, never arbitrary
// references in notes or revisions. A revision may also include child parts.
// Only the root's frozen rows are candidates, and files remain project-owned.
export async function placementContents(db, projectId, row) {
  const itemId = row.item_id;
  const owned = ["steps", "records", "events", "configurations", "media"];
  const results = await db.batch([
    ...owned.map((table) =>
      statement(
        db,
        `SELECT id FROM engine_${table} WHERE project_id=? AND item_id=?`,
        projectId,
        itemId,
      ),
    ),
    statement(
      db,
      `SELECT id FROM engine_file_links
      WHERE project_id=? AND (item_id=?
        OR record_id IN (SELECT id FROM engine_records WHERE project_id=? AND item_id=?)
        OR event_id IN (SELECT id FROM engine_events WHERE project_id=? AND item_id=?)
        OR configuration_id IN (SELECT id FROM engine_configurations WHERE project_id=? AND item_id=?))`,
      projectId,
      itemId,
      projectId,
      itemId,
      projectId,
      itemId,
      projectId,
      itemId,
    ),
    statement(
      db,
      `SELECT id FROM engine_archive_groups
      WHERE project_id=? AND root_occurrence_id=?
        AND json_array_length(members)=1 AND json_extract(members,'$[0].id')=?`,
      projectId,
      row.id,
      row.id,
    ),
    statement(
      db,
      `SELECT DISTINCT v.id FROM engine_events e
      JOIN json_tree(e.payload,'$.snapshot.references') ref
      JOIN engine_snapshot_values v ON v.project_id=e.project_id AND v.id=ref.atom
      WHERE e.project_id=? AND e.item_id=? AND ref.type='text'
        AND json_extract(e.payload,'$.snapshot.format')=5
        AND json_extract(e.payload,'$.snapshot.item.id')=e.item_id
        AND v.kind<>'file'`,
      projectId,
      itemId,
    ),
  ]);
  const tables = [...owned, "file_links", "archive_groups", "snapshot_values"];
  const ids = Object.fromEntries(
    tables.map((table, i) => [table, results[i].results.map((r) => r.id)]),
  );
  return {
    ...ids,
    items: [itemId],
    selections: [itemId],
    occurrences: [row.id],
  };
}

export async function outsideProjectConditions(
  db,
  project,
  row,
  targets,
  eraseDefinition,
) {
  // Inventory and knowledge tables are installed on first use and have independent revisions.
  // Recheck their presence or their actual links at command admission.
  const tables = (
    await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('inventory_records','inventory_routes','knowledge_links','workshop_membership_receipts')",
      )
      .all()
  ).results.map((r) => r.name);
  const missing = (name) => ({
    sql: "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
    values: [name],
  });
  // Stock belongs to a part. Batches and order lines can also point
  // directly to one placement, even when other placements will remain.
  const link = eraseDefinition ? "$.itemId" : "$.occurrenceId";
  const values = [
    project.owner_id,
    project.id,
    eraseDefinition ? row.item_id : row.id,
  ];
  const conditions = [
    tables.includes("inventory_routes")
      ? {
          sql: `NOT EXISTS(SELECT 1 FROM inventory_routes WHERE owner_id=? AND kind='batches'
            AND json_extract(payload,'$.projectId')=? AND json_extract(payload,'${link}')=?)`,
          values,
          reason:
            "A manufacturing batch uses this part. Keep the part to preserve the batch.",
        }
      : missing("inventory_routes"),
    tables.includes("knowledge_links")
      ? {
          sql: `NOT EXISTS(SELECT 1 FROM knowledge_links WHERE (target_project_id=? OR target_project_id IS NULL)
        AND target_id IN(SELECT value FROM json_each(?)))`,
          values: [project.id, targets],
          reason:
            "A knowledge entry links to this part or its history. Archive the part to keep that link.",
        }
      : missing("knowledge_links"),
  ];
  if (eraseDefinition)
    conditions.push(
      tables.includes("workshop_membership_receipts")
        ? {
            sql: "NOT EXISTS(SELECT 1 FROM workshop_products WHERE library_project_id=? AND library_item_id=?)",
            values: [project.id, row.item_id],
            reason:
              "Workshop stores a product for this part. Archive the part to keep the link, or delete the unused product first.",
          }
        : missing("workshop_membership_receipts"),
    );
  if (!tables.includes("inventory_records")) {
    conditions.push(missing("inventory_records"));
    return conditions;
  }
  conditions.push({
    sql: `NOT EXISTS(SELECT 1 FROM inventory_records r, json_each(r.payload,'$.lines') line
      WHERE r.owner_id=? AND r.kind='orders' AND json_extract(line.value,'$.projectId')=?
      AND json_extract(line.value,'${link}')=?)`,
    values,
    reason:
      "A purchase order links to this part. Keep the part to preserve the order.",
  });
  if (eraseDefinition)
    conditions.push({
      sql: `NOT EXISTS(SELECT 1 FROM inventory_records WHERE owner_id=? AND kind='items'
        AND json_extract(payload,'$.projectId')=? AND json_extract(payload,'$.itemId')=?)`,
      values,
      reason:
        "Inventory links to this part. Archive the part to keep that link.",
    });
  return conditions;
}

export function removePartOverview(writer, project, itemId) {
  const overview = JSON.parse(project.overview || "{}");
  const price = Object.hasOwn(overview.prices || {}, itemId);
  const flags = overview.fieldAttention?.some((flag) => flag.itemId === itemId);
  if (!price && !flags) return;
  if (price) delete overview.prices[itemId];
  if (flags) {
    overview.fieldAttention = overview.fieldAttention.filter(
      (flag) => flag.itemId !== itemId,
    );
    if (!overview.fieldAttention.length) delete overview.fieldAttention;
  }
  writer.update(
    "engine_projects",
    { overview: JSON.stringify(overview) },
    { id: project.id, owner_id: project.owner_id },
  );
}
