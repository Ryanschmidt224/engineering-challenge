import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { businessAccess } from "./business-access.js";

// Workshop is shared. Only its owner can use the original project identifiers.
export async function scopeWorkshopOrigins(db, ownerId, products) {
  const ids = [
    ...new Set(products.map((p) => p.library_project_id).filter(Boolean)),
  ];
  if (!ids.length) return;
  const visible = new Set(
    ownerId
      ? (
          await db
            .prepare(
              `SELECT id FROM engine_projects p WHERE p.owner_id=? AND p.restore_job_id IS NULL
     AND p.id IN (SELECT value FROM json_each(?))
     AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=p.id)`,
            )
            .bind(ownerId, JSON.stringify(ids))
            .all()
        ).results.map((row) => row.id)
      : [],
  );
  for (const product of products) {
    if (
      product.library_project_id &&
      !visible.has(product.library_project_id)
    ) {
      delete product.library_project_id;
      delete product.library_item_id;
    }
  }
}

// Resolve live links and frozen selections from project placements, never
// count a standalone item's storage location as a real project use.
export async function projectSelectionUses(request, env, products) {
  const owner = await businessAccess(request, env);
  const db = env.WORKSHOP_DB;
  const ready = !!owner && (await projectEngineSchemaReady(db));
  if (products)
    await scopeWorkshopOrigins(db, ready ? owner.ownerId : null, products);
  if (!ready) return [];
  const linked = products?.some((p) => p.library_project_id);
  return (
    await db
      .prepare(
        `SELECT o.id AS occurrence_id,i.id AS item_id,i.name,i.part_number,
      ${linked ? "coalesce(s.family_id,w.family_id) AS family_id,coalesce(s.product_id,w.id) AS product_id" : "s.family_id,s.product_id"},
      p.id AS project_id,
      CASE WHEN po.owner_id IS NULL THEN p.name ELSE parent.name END AS project_name,
      CASE WHEN po.owner_id IS NOT NULL THEN k.part_id END AS parent_part_id,
      o.quantity,o.unit,o.removed_at,
      CASE WHEN o.removed_at IS NULL THEN 0 ELSE 1 END AS archived
      FROM engine_projects p
      JOIN engine_items i ON p.id=i.project_id
      JOIN engine_occurrences o ON o.project_id=i.project_id AND o.item_id=i.id
      ${
        linked
          ? `LEFT JOIN engine_item_links l ON l.project_id=i.project_id AND l.item_id=i.id
      LEFT JOIN workshop_products w ON w.library_project_id=coalesce(l.source_project_id,i.project_id)
        AND w.library_item_id=coalesce(l.source_item_id,i.id)
      LEFT`
          : ""
      }
      JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
      LEFT JOIN engine_parts_owners po ON po.owner_id=p.owner_id
      LEFT JOIN engine_occurrences a ON a.project_id=p.id AND a.id=o.parent_id AND po.owner_id IS NOT NULL
      LEFT JOIN engine_items parent ON parent.project_id=p.id AND parent.id=a.item_id
      LEFT JOIN engine_part_keys k ON k.owner_id=p.owner_id AND k.project_id=p.id AND k.item_id=a.item_id
      WHERE p.owner_id=? AND p.restore_job_id IS NULL
      ${linked ? "AND (s.id IS NOT NULL OR w.id IS NOT NULL)" : ""}
      AND ((po.owner_id IS NULL AND NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=p.id))
        OR (po.owner_id IS NOT NULL AND k.part_id IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM engine_project_archives ar WHERE ar.project_id=p.id AND ar.archived_at IS NOT NULL)))
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=p.id)
      ORDER BY project_name,i.name,o.id LIMIT 1001`,
      )
      .bind(owner.ownerId)
      .all()
  ).results;
}
