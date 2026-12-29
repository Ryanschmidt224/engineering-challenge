import { rows } from "./project-state.js";

// A release freezes an entire composition, including repeated occurrences,
// nested assemblies and vendor selections. Replace the whole draft branch:
// patching quantities in place would miss deleted or substituted children.
export async function releasedDemand(db, ownerId, placements) {
  const roots = placements.filter((row) => !row.parentId && row.assembly);
  if (!roots.length) return placements;
  // Match production's latest local release or the exact project pin. Read
  // only the BOM fields, never the attached instructions, files or evidence.
  const saved = await rows(
    db,
    `SELECT r.key AS idx,
        json_extract(e.payload,'$.snapshot.occurrence.id') AS root,
        json_extract(e.payload,'$.snapshot.composition') AS composition,
        (SELECT json_group_array(json_object(
          'occurrenceId',json_extract(p.value,'$.occurrence.id'),
          'itemId',k.item_id,'partId',k.part_id,
          'level',json_extract(p.value,'$.item.revision_level'),
          'sku',json_extract(p.value,'$.item.part_number'),
          'name',json_extract(p.value,'$.item.name'),
          'assembly',json_extract(p.value,'$.item.is_assembly'),
          'supply',json_extract(p.value,'$.item.fields.supply'),
          'selectionId',s.id, 'productId',coalesce(json_extract(s.snapshot,'$.product_id'),'')
        )) FROM json_each(e.payload,'$.snapshot.parts') p
        JOIN engine_part_keys k ON k.project_id=e.project_id AND k.owner_id=src.owner_id
          AND k.item_id=json_extract(p.value,'$.item.id')
        LEFT JOIN engine_snapshot_values s ON s.project_id=e.project_id AND s.kind='selection'
          AND s.id=json_extract(p.value,'$.references.selection')
        WHERE json_extract(p.value,'$.item.kind')='part' AND NOT json_extract(p.value,'$.item.is_tool')
        ) AS definitions
      FROM json_each(?) r CROSS JOIN engine_part_keys src
       ON src.project_id=json_extract(r.value,'$[0]') AND src.item_id=json_extract(r.value,'$[1]') AND src.owner_id=?
      LEFT JOIN engine_item_links l ON l.project_id=src.project_id AND l.item_id=src.item_id
      JOIN engine_events e ON e.id=(SELECT id FROM engine_events
        WHERE project_id=src.source_project_id AND item_id=src.source_item_id AND type='part_released'
          AND (l.source_revision IS NULL OR json_extract(payload,'$.level')=l.source_revision)
        ORDER BY json_extract(payload,'$.level') DESC, created_at DESC,id DESC LIMIT 1)
        AND e.project_id=src.source_project_id`,
    JSON.stringify(roots.map((r) => [r.projectId, r.itemId])),
    ownerId,
  );
  if (!saved.length) return placements;
  const replaced = new Set();
  const frozen = [];
  for (const release of saved) {
    const parent = roots[release.idx];
    replaced.add(parent.projectId + "/" + parent.origin);
    const definitions = JSON.parse(release.definitions);
    const byOccurrence = new Map(definitions.map((d) => [d.occurrenceId, d]));
    // Identical occurrences share a single stored definition and revision.
    const byRevision = new Map(
      definitions.map((d) => [d.itemId + "/" + d.level, d]),
    );
    const included = new Set([release.root]);
    for (const child of JSON.parse(release.composition) || []) {
      const definition =
        byOccurrence.get(child.id) ||
        byRevision.get(child.item.id + "/" + child.item.revision_level);
      if (!definition || !child.quantity || !included.has(child.parent_id))
        continue;
      included.add(child.id);
      const { level, ...fields } = definition;
      frozen.push({
        ...parent,
        ...fields,
        occurrenceId: child.id,
        parentId:
          child.parent_id === release.root
            ? parent.occurrenceId
            : child.parent_id,
        quantity: child.quantity,
        unit: child.unit,
      });
    }
  }
  return placements
    .filter((r) => !r.parentId || !replaced.has(r.projectId + "/" + r.origin))
    .concat(frozen);
}
