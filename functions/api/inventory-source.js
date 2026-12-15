import { projectNumber } from "../../assets/project-identity.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { ownedProjectFilter, statement } from "./project-state.js";

function invalid() {
  throw Object.assign(Error("Invalid inventory source."), { status: 400 });
}

function unavailable() {
  throw Object.assign(Error("Inventory source not found."), { status: 404 });
}

function field(value, limit = 180) {
  if (value == null) return "";
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) invalid();
  const clean = value.trim();
  if (clean.length > limit) invalid();
  return clean;
}

// Traverse only from active roots. Filtering by item or unit during the
// traversal would drop assemblies with different units and lose their totals.
const projectSource = `WITH RECURSIVE active(project_id,id,item_id,quantity,unit) AS (
  SELECT o.project_id,o.id,o.item_id,o.quantity,o.unit
  FROM engine_projects p JOIN engine_occurrences o ON o.project_id=p.id
  WHERE ${ownedProjectFilter} AND o.parent_id IS NULL AND o.removed_at IS NULL
  UNION ALL
  SELECT o.project_id,o.id,o.item_id,a.quantity*o.quantity,o.unit
  FROM active a JOIN engine_occurrences o ON o.project_id=a.project_id AND o.parent_id=a.id
  WHERE o.removed_at IS NULL
)
SELECT i.name,i.part_number,n.project_number,s.family_id,s.product_id,SUM(a.quantity) AS quantity
FROM active a JOIN engine_items i ON i.project_id=a.project_id AND i.id=a.item_id
JOIN engine_project_numbers n ON n.project_id=i.project_id
LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
WHERE i.kind='part' AND i.id=? AND a.unit=?
GROUP BY i.project_id,i.id`;

// Workshop is a site-wide catalog. The route authorizes catalog access and
// passes the authenticated owner's ID, never a project owner from the client.
export async function inventorySource(db, ownerId, source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) invalid();
  const projectId = field(source.projectId),
    itemId = field(source.itemId),
    requestedProduct = field(source.productId),
    unit = field(source.unit, 40) || "pcs";
  if (!!projectId !== !!itemId || (!projectId && !requestedProduct)) invalid();
  if (!db || typeof ownerId !== "string" || !ownerId.trim()) unavailable();

  let item;
  if (projectId) {
    if (!(await projectEngineSchemaReady(db))) unavailable();
    item = await statement(
      db,
      projectSource,
      projectId,
      ownerId,
      itemId,
      unit,
    ).first();
    if (!item || (requestedProduct && requestedProduct !== item.product_id))
      unavailable();
    if (!Number.isFinite(item.quantity)) invalid();
  }
  // A caller cannot omit a linked product to create a second, project-only
  // identity, or substitute another product from the same family.
  const productId = item ? item.product_id || "" : requestedProduct;
  if (productId || item?.family_id) {
    const tables = await db
      .prepare(
        `SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table'
         AND name IN ('workshop_products','workshop_families')`,
      )
      .first();
    if (tables.count !== 2) unavailable();
  }
  let product;
  if (productId) {
    product = await statement(
      db,
      `SELECT p.name,p.mpn,p.family_id FROM workshop_products p
       JOIN workshop_families f ON f.id=p.family_id
       WHERE p.id=? AND p.archived=0 AND f.archived=0`,
      productId,
    ).first();
    if (!product || (item && item.family_id !== product.family_id))
      unavailable();
  } else if (item.family_id) {
    const active = await statement(
      db,
      "SELECT 1 FROM workshop_families WHERE id=? AND archived=0",
      item.family_id,
    ).first();
    if (!active) unavailable();
  }

  return {
    sku: product
      ? product.mpn || ""
      : projectNumber(item) + "-" + item.part_number,
    name: item ? item.name : product.name,
    unit,
    productId,
    projectId,
    itemId,
    quantity: item ? item.quantity : 1,
  };
}
