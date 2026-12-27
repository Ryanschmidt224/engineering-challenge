import { partStoreSQL } from "./part-storage.js";
import { ProjectNotFound, statement } from "./project-state.js";
import { CommandConflict } from "./project-command.js";

// Resolve to the original even if a newer, active project pins an old
// revision. The placement is a context for legacy files and edit commands.
// A project archive does not retire a part or change its edit context.
export async function resolveCompanyPart(db, ownerId, partId) {
  if (typeof partId !== "string" || !/^[a-f0-9]{32}$/.test(partId))
    throw new ProjectNotFound("This part is unavailable.");
  const row = await statement(
    db,
    `SELECT c.part_id AS partId,c.storage_id AS projectId,c.item_id AS itemId,o.id AS occurrenceId
     FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
     LEFT JOIN engine_occurrences o ON o.project_id=c.storage_id AND o.item_id=c.item_id
     WHERE c.part_id=? AND p.owner_id=? AND p.restore_job_id IS NULL
       AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
     ORDER BY o.removed_at IS NOT NULL,
       CASE WHEN o.removed_at IS NULL AND o.parent_id IS NOT NULL AND ${partStoreSQL()} THEN 1 ELSE 0 END,
       o.sort_order,o.id LIMIT 1`,
    partId,
    ownerId,
  ).first();
  if (!row) throw new ProjectNotFound("This part is unavailable.");
  return row;
}

// The old namespace still accepts engineering, history and file writes. A
// stale project tab must not create or move placements inside a closed build.
export function guardArchivedGroup(area, id, action) {
  if (
    !area ||
    [
      "overview",
      "renumber",
      "workshop-items",
      "library-items",
      "switch-part",
      "link-duplicate",
      "occurrences",
    ].includes(area) ||
    (area === "items" &&
      (!id ||
        [
          "duplicate",
          "placements",
          "archive",
          "restore",
          "assembly-configurations",
        ].includes(action)))
  )
    throw new CommandConflict(
      "Restore this project before changing its placements or settings.",
    );
}
