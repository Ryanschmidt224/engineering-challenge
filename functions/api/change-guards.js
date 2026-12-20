// A draft, inquiry and open manufacturing action belong to a permanent part.
// Also keep the original when a request on another part needs its context.
// The explicit sequence works after whole-site restores in a different row order.
// The last-placement command already uses D1's full bind allowance. The
// same two target parameters check issued revisions and open requests.
export function protectedChanges(itemOnly = false) {
  return `WITH targets AS (
      SELECT c.part_id,c.storage_id,c.item_id,p.owner_id
      FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
      WHERE c.storage_id=? ${itemOnly ? "AND c.item_id=?" : ""}
    )
    SELECT 1 FROM engine_events e JOIN targets t ON e.project_id=t.storage_id AND e.item_id=t.item_id
    WHERE e.type='part_released'
    UNION ALL
    SELECT 1 FROM engine_events e JOIN engine_projects p ON p.id=e.project_id
    WHERE e.type='part_change' AND EXISTS (
      SELECT 1 FROM targets t WHERE p.owner_id=t.owner_id
      AND ((e.project_id=t.storage_id AND e.item_id=t.item_id)
        OR json_extract(e.payload,'$.record.linkedFrom.partId')=t.part_id)
    ) AND (
      json_extract(e.payload,'$.record.state') IN ('open','requested','details','accepted')
      OR (json_extract(e.payload,'$.record.state')='released' AND EXISTS (
        SELECT 1 FROM json_each(e.payload,'$.record.actions') a
        WHERE json_extract(a.value,'$.due')='manufacture'
          AND json_extract(a.value,'$.done') IS NOT 1
      ))
    ) AND NOT EXISTS (
      SELECT 1 FROM engine_events newer
      WHERE newer.project_id=e.project_id AND newer.item_id=e.item_id
        AND newer.type='part_change'
        AND json_extract(newer.payload,'$.changeId')=json_extract(e.payload,'$.changeId')
        AND json_extract(newer.payload,'$.sequence')>json_extract(e.payload,'$.sequence')
    )`;
}
