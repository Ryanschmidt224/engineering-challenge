import { protectedChanges } from "./change-guards.js";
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
  // A final placement can own a definition or just a pinned copy. A plain
  // part ID protects its original, never every pin. A specific occurrence
  // protects only that placement. Resolve both kinds inside the write gate
  // to stay within D1's bind limit even when every module is installed.
  function ledger(source, kinds, ref, reason) {
    const field = (name) => `json_extract(${ref},'$.${name}')`;
    const placement = `(${field("occurrenceId")}=o.id AND
      (${field("projectId")}=o.project_id OR
        (${field("projectId")} IS NULL AND ${field("partId")}=k.part_id)))`;
    const definition = `(${field("projectId")}=o.project_id AND ${field("itemId")}=o.item_id)
      OR (${field("partId")}=k.part_id AND
        (k.source_project_id=o.project_id OR ${field("projectId")}=o.project_id))`;
    return {
      sql: `NOT EXISTS(SELECT 1 FROM engine_occurrences o
        JOIN engine_projects p ON p.id=o.project_id
        LEFT JOIN engine_part_keys k ON k.project_id=o.project_id AND k.item_id=o.item_id
        JOIN ${source}
        WHERE o.project_id=? AND o.id=? AND r.owner_id=p.owner_id AND r.kind IN (${kinds})
          AND (${placement}${eraseDefinition ? " OR " + definition : ""}))`,
      values: [project.id, row.id],
      reason,
    };
  }
  const conditions = [
    tables.includes("inventory_routes")
      ? ledger(
          "inventory_routes r",
          "'batches'",
          "r.payload",
          "A manufacturing batch or work order uses this part. Keep it to preserve production history.",
        )
      : missing("inventory_routes"),
    tables.includes("knowledge_links")
      ? {
          sql: `NOT EXISTS(SELECT 1 FROM knowledge_links WHERE
            ((target_project_id=? OR target_project_id IS NULL)
              AND target_id IN(SELECT value FROM json_each(?)))
            ${eraseDefinition ? "OR target_id IN (SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?)" : ""})`,
          values: [
            project.id,
            targets,
            ...(eraseDefinition ? [project.id, row.item_id] : []),
          ],
          reason:
            "A knowledge entry links to this part or its history. Archive the part to keep that link.",
        }
      : missing("knowledge_links"),
  ];
  if (eraseDefinition) {
    // Development stores references and historic release receipts by
    // permanent part ID, outside the project and its revision token.
    if (row.part_id)
      conditions.push({
        sql: "NOT EXISTS(SELECT 1 FROM development_workspaces WHERE owner=? AND instr(payload,?)>0)",
        values: [project.owner_id, row.part_id],
        reason: "A development collection or its history uses this part.",
      });
    // Both last-placement removal and conversion to a pin retire the
    // permanent company part ID. A released definition must keep that ID.
    conditions.push({
      sql: "NOT EXISTS(" + protectedChanges(true) + ")",
      values: [project.id, row.item_id],
      reason:
        "This part has a released revision or open change. Archive it to preserve the history.",
    });
    // Indexing a part alone creates no dependency. Only a recorded flag
    // or transfer on this definition or one of its operations protects it.
    conditions.push({
      sql: `NOT EXISTS(SELECT 1 FROM company_workspaces w
        JOIN company_activity a ON a.workspace_id=w.id
        JOIN json_each(a.payload,'$.targets') t
        JOIN company_records r ON r.workspace_id=w.id AND r.record_id=json_extract(t.value,'$.id')
        WHERE w.administrator_id=? AND json_extract(r.source_key,'$[1]')=?
          AND json_extract(r.source_key,'$[2]')=?)`,
      values: [project.owner_id, project.id, row.item_id],
      reason:
        "This part or an operation has ownership or flag history. Archive the part to keep that history.",
    });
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
  }
  if (tables.includes("inventory_records")) {
    conditions.push(
      ledger(
        "inventory_records r JOIN json_each(r.payload,'$.lines') line",
        "'orders'",
        "line.value",
        "A purchase order links to this part. Keep the part to preserve the order.",
      ),
      ledger(
        "inventory_records r",
        "'items','movements'",
        "r.payload",
        "Inventory links to this part. Archive the part to keep that link.",
      ),
    );
  } else conditions.push(missing("inventory_records"));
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
