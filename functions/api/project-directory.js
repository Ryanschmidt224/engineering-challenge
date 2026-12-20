import { rows } from "./project-state.js";

// One owner-scoped read. The recursive step multiplies each placement by its
// active parents. Assemblies, tools, files and lengths are not individual parts.
export function projectDirectory(db, ownerId) {
  return rows(
    db,
    `WITH RECURSIVE visible AS (
      SELECT p.id,p.owner_id,p.owner_name,p.name,n.project_number,p.revision,p.prefix,p.digits,p.created_at,
        json_extract(p.overview,'$.shortSummary') AS short_summary,
        json_extract(p.overview,'$.description') AS description,
        coalesce(json_extract(p.overview,'$.category'),'') AS category,
        (SELECT parent.id FROM engine_projects parent
         WHERE parent.id=json_extract(p.overview,'$.developmentTest.parentId')
           AND parent.owner_id=p.owner_id AND parent.restore_job_id IS NULL
           AND parent.id<>p.id AND json_extract(parent.overview,'$.developmentTest.parentId') IS NULL
           AND NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=parent.id)
           AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=parent.id)
        ) AS test_parent_id,
        json_extract(p.overview,'$.developmentTest.status') AS test_status,
        a.archived_at,d.id AS deletion_operation_id,d.expected_revision AS deletion_expected_revision,d.state AS deletion_state
      FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
      LEFT JOIN engine_project_archives a ON a.project_id=p.id
      LEFT JOIN engine_project_deletions d ON d.project_id=p.id AND d.actor_id=p.owner_id
      WHERE p.owner_id=? AND p.restore_job_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM engine_library_spaces ls WHERE ls.project_id=p.id)
    ), active(project_id,id,item_id,qty,unit) AS (
      SELECT o.project_id,o.id,o.item_id,o.quantity,o.unit
      FROM visible p JOIN engine_occurrences o ON p.id=o.project_id
      WHERE o.parent_id IS NULL AND o.removed_at IS NULL
      UNION ALL
      SELECT o.project_id,o.id,o.item_id,o.quantity*a.qty,o.unit
      FROM active a JOIN engine_occurrences o ON o.project_id=a.project_id AND o.parent_id=a.id
      WHERE o.removed_at IS NULL
    ), counts AS (
      SELECT a.project_id,sum(a.qty) AS qty,count(DISTINCT a.item_id) AS unique_parts
      FROM active a JOIN engine_items i ON i.project_id=a.project_id AND i.id=a.item_id
      WHERE i.kind='part' AND i.is_tool=0 AND i.is_assembly=0
        AND lower(trim(a.unit)) IN ('pcs','pc','ea','each','piece','pieces')
      GROUP BY a.project_id
    )
    SELECT p.*,coalesce(c.qty,0) AS part_qty,coalesce(c.unique_parts,0) AS unique_parts,
      coalesce((SELECT max(o.created_at) FROM engine_operations o
        WHERE o.project_id=p.id AND o.actor_id=p.owner_id),p.created_at) AS modified_at,
      (SELECT coalesce(sum(f.size),0) FROM engine_files f
        WHERE f.project_id=p.id AND f.state='ready') AS size_bytes,
      (SELECT m.file_id FROM engine_media m WHERE m.project_id=p.id AND m.item_id IS NULL
        AND m.role='photo' AND m.active=1 ORDER BY m.sort_order,m.id LIMIT 1) AS cover_file_id
    FROM visible p LEFT JOIN counts c ON c.project_id=p.id ORDER BY p.name,p.id`,
    ownerId,
  );
}
