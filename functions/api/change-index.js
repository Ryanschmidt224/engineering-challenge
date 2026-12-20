import { statement, rows } from "./project-state.js";

// Use the logical sequence, including after a restore that reordered rows.
// Keep the current head of each thread separate from imported evidence.
export const currentHeads = (where, imported = false) => `
 SELECT e.project_id,e.item_id,e.id,e.created_at,
        json_extract(e.payload,'$.sequence') AS sequence,
        row_number() OVER (PARTITION BY e.project_id,e.item_id,json_extract(e.payload,'$.changeId')
          ORDER BY json_extract(e.payload,'$.sequence') DESC,e.created_at DESC,e.id DESC) AS position
 FROM engine_events e JOIN engine_projects p ON p.id=e.project_id
 WHERE e.type='${imported ? "part_change_imported" : "part_change"}'
   AND p.restore_job_id IS NULL AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
   AND ${where}`;

export const headJoin = ` FROM heads h JOIN engine_events e
 ON e.project_id=h.project_id AND e.id=h.id AND h.position=1`;

export function changeCounts(db, ownerId) {
  return statement(
    db,
    `WITH heads AS (${currentHeads("p.owner_id=?")})
 SELECT h.project_id,h.item_id,
 sum(json_extract(e.payload,'$.record.state')='open') AS inquiries,
 sum(json_extract(e.payload,'$.record.state') IN ('requested','details','accepted')) AS changes
 ${headJoin} GROUP BY h.project_id,h.item_id`,
    ownerId,
  );
}
export function countIndex(results) {
  const map = new Map();
  for (const { project_id, item_id, inquiries, changes } of results)
    if (inquiries || changes)
      map.set(project_id + "/" + item_id, { inquiries, changes });
  return map;
}

export async function formalPending(db, projectId, itemId) {
  return !!(await statement(
    db,
    `WITH heads AS (${currentHeads("e.project_id=? AND e.item_id=?")})
 SELECT 1 ${headJoin} WHERE json_extract(e.payload,'$.record.state') IN ('requested','details','accepted') LIMIT 1`,
    projectId,
    itemId,
  ).first());
}

// A deferred action affects only work on the specific released design.
export async function pendingManufacture(db, projectId, itemId, releaseId) {
  return rows(
    db,
    `WITH heads AS (${currentHeads("e.project_id=? AND e.item_id=?")})
 SELECT json_extract(e.payload,'$.changeId') AS changeId,json_extract(a.value,'$.opId') AS opId,
 json_extract(a.value,'$.personId') AS personId,json_extract(a.value,'$.text') AS text
 ${headJoin} JOIN json_each(e.payload,'$.record.actions') a
 WHERE json_extract(e.payload,'$.record.issuedReleaseId')=? AND json_extract(e.payload,'$.record.state')='released'
 AND json_extract(a.value,'$.due')='manufacture' AND json_extract(a.value,'$.done') IS NOT 1`,
    projectId,
    itemId,
    releaseId,
  );
}
