import { protectedChanges } from "./change-guards.js";
import { CommandConflict } from "./project-command.js";
import { statement } from "./project-state.js";

// A project can own storage for independent parts, or just use a part from
// elsewhere. Protect its own definitions by permanent identity and its own
// placements by project ID. Never match a local item UUID across projects.
const originalIds =
  "SELECT part_id FROM engine_company_parts WHERE storage_id=?";
const refersToProject = (row) =>
  `(json_extract(${row},'$.projectId')=? OR json_extract(${row},'$.partId') IN (${originalIds}))`;

// These modules are installed on demand. If one was absent at preflight,
// require that it is still absent when admitting the deletion. Its writer
// can change dependencies without advancing the project revision.
export async function projectDeletionGuard(db, projectId, ownerId) {
  const optional = [
    "inventory_records",
    "inventory_routes",
    "knowledge_links",
    "company_activity",
    "workshop_uses",
    "workshop_membership_receipts",
  ];
  const tables = await statement(
    db,
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN(SELECT value FROM json_each(?))",
    JSON.stringify(optional),
  ).all();
  const present = new Set(tables.results.map((row) => row.name));
  const checks = [];
  function protect(reason, query, ...values) {
    checks.push({ sql: `NOT EXISTS(${query})`, values, reason });
  }
  protect(
    "The parts library cannot be deleted as a project.",
    "SELECT 1 FROM engine_library_spaces WHERE project_id=?",
    projectId,
  );
  protect(
    "Restore the archived project before considering permanent deletion.",
    "SELECT 1 FROM engine_project_archives WHERE project_id=? AND archived_at IS NOT NULL",
    projectId,
  );
  protect(
    "This project stores a released revision or an open change. Archive it to preserve the history.",
    protectedChanges(),
    projectId,
  );
  const shared =
    "Other projects use items from this project. Check linked placements and modified parts before deleting the project.";
  protect(
    shared,
    "SELECT 1 FROM engine_item_links WHERE source_project_id=?",
    projectId,
  );
  protect(
    shared,
    `SELECT 1 FROM engine_items d JOIN engine_projects p ON p.id=d.project_id
     WHERE d.project_id<>? AND p.owner_id=?
     AND json_extract(d.fields,'$.variant.original.projectId')=?`,
    projectId,
    ownerId,
    projectId,
  );
  protect(
    "Move this project’s development tests out first or archive the project.",
    `SELECT 1 FROM engine_projects p WHERE p.owner_id=? AND p.id<>?
       AND p.restore_job_id IS NULL AND json_extract(p.overview,'$.developmentTest.parentId')=?
       AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`,
    ownerId,
    projectId,
    projectId,
  );
  if (present.has("workshop_membership_receipts"))
    protect(
      "Workshop stores products for items from this project. Review those products before deleting the project.",
      "SELECT 1 FROM workshop_products WHERE library_project_id=?",
      projectId,
    );
  if (present.has("workshop_uses"))
    protect(
      "This project has legacy Workshop uses. Review those references before permanently deleting it.",
      "SELECT 1 FROM workshop_uses WHERE project_id=?",
      projectId,
    );
  if (present.has("inventory_records")) {
    protect(
      "Inventory references this project or one of its parts. Archive the project to preserve stock history.",
      `SELECT 1 FROM inventory_records WHERE owner_id=? AND kind IN ('items','movements')
        AND ${refersToProject("payload")}`,
      ownerId,
      projectId,
      projectId,
    );
    protect(
      "A purchase order references this project or one of its parts. Archive the project to keep the order history.",
      `SELECT 1 FROM inventory_records r, json_each(r.payload,'$.lines') line
       WHERE r.owner_id=? AND r.kind='orders' AND ${refersToProject("line.value")}`,
      ownerId,
      projectId,
      projectId,
    );
  }
  if (present.has("inventory_routes"))
    protect(
      "A manufacturing batch or work order references this project. Archive the project to keep its production history.",
      `SELECT 1 FROM inventory_routes WHERE owner_id=? AND kind='batches'
       AND ${refersToProject("payload")}`,
      ownerId,
      projectId,
      projectId,
    );
  if (present.has("knowledge_links"))
    protect(
      "A Knowledge entry references this project or its contents. Archive the project to keep the link.",
      `SELECT 1 FROM knowledge_links WHERE target_project_id=?
        OR (target_project_id IS NULL AND (target_id=? OR target_id IN (${originalIds})
        OR target_id IN (SELECT id FROM engine_items WHERE project_id=?)
        OR target_id IN (SELECT id FROM engine_records WHERE project_id=?)))`,
      projectId,
      projectId,
      projectId,
      projectId,
      projectId,
    );
  if (present.has("company_activity"))
    protect(
      "This project or one of its parts has ownership or flag history. Archive the project to keep this history.",
      `SELECT 1 FROM company_workspaces w
        JOIN company_activity a ON a.workspace_id=w.id
        JOIN json_each(a.payload,'$.targets') t
        JOIN company_records r ON r.workspace_id=w.id AND r.record_id=json_extract(t.value,'$.id')
        WHERE w.administrator_id=? AND json_extract(r.source_key,'$[1]')=?`,
      ownerId,
      projectId,
    );
  const missing = optional.filter((name) => !present.has(name));
  if (missing.length)
    protect(
      "Related records changed. Review the project again before deleting it.",
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name IN(SELECT value FROM json_each(?))",
      JSON.stringify(missing),
    );
  const result = await statement(
    db,
    "SELECT CASE " +
      checks.map((c, i) => `WHEN NOT (${c.sql}) THEN ${i}`).join(" ") +
      " END AS blocker",
    ...checks.flatMap((c) => c.values),
  ).first();
  if (result.blocker !== null)
    throw new CommandConflict(checks[result.blocker].reason);
  return (writer) => {
    for (const check of checks) writer.require(check.sql, ...check.values);
  };
}
