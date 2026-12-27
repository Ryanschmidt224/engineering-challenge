import { requireConcreteAssembly } from "./assembly-routing.js";
import { partStoreSQL, partsOnlySQL } from "./part-storage.js";
import { productionRef } from "./inventory-parts.js";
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

// Listing a library item does not rewrite any ledger row. Read its native
// key and each owner-visible pin as aliases of the same Workshop product,
// even after unlisting. A pin with its own selection keeps that selection.
export function stockAliasesQuery(db, ownerId) {
  return statement(
    db,
    `WITH native AS (
    SELECT w.id AS product,i.project_id,i.id AS item_id
    FROM workshop_products w
    JOIN engine_projects p ON p.id=w.library_project_id
    JOIN engine_items i ON i.project_id=p.id AND i.id=w.library_item_id
    WHERE p.owner_id=? AND p.restore_job_id IS NULL AND i.kind='part'
      AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
  )
  SELECT project_id || '/' || item_id AS ref, product FROM native
  UNION ALL
  SELECT l.project_id || '/' || l.item_id AS ref, n.product FROM native n
  JOIN engine_item_links l ON l.source_project_id=n.project_id AND l.source_item_id=n.item_id
  JOIN engine_projects p ON p.id=l.project_id
  LEFT JOIN engine_selections s ON s.project_id=l.project_id AND s.id=l.item_id
  WHERE p.owner_id=? AND p.restore_job_id IS NULL AND s.product_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`,
    ownerId,
    ownerId,
  );
}

// Traverse only from active roots. Filtering by item or unit during the
// traversal would drop assemblies with different units and lose their totals.
// A migrated source prefills one unit. Its historical placement totals
// describe independent BOMs, not a quantity anyone has ordered.
const projectSource = `WITH RECURSIVE active(project_id,id,item_id,quantity,unit) AS (
  SELECT o.project_id,o.id,o.item_id,o.quantity,o.unit
  FROM engine_projects p JOIN engine_occurrences o ON o.project_id=p.id
  WHERE ${ownedProjectFilter} AND o.parent_id IS NULL AND o.removed_at IS NULL
  UNION ALL
  SELECT o.project_id,o.id,o.item_id,a.quantity*o.quantity,o.unit
  FROM active a JOIN engine_occurrences o ON o.project_id=a.project_id AND o.parent_id=a.id
  WHERE o.removed_at IS NULL
), sources AS (
  SELECT project_id,item_id,quantity,unit,0 AS detached FROM active
  UNION ALL
  SELECT c.storage_id,c.item_id,0,coalesce(o.unit,'pcs'),1
  FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
  LEFT JOIN engine_occurrences o ON o.project_id=c.storage_id AND o.item_id=c.item_id
  LEFT JOIN engine_detached_parts d ON d.part_id=c.part_id
  WHERE ${ownedProjectFilter} AND (o.id IS NULL OR d.part_id IS NOT NULL)
  GROUP BY c.storage_id,c.item_id,o.unit
)
SELECT i.name,i.part_number,n.project_number,s.family_id,s.product_id,
  CASE WHEN ${partsOnlySQL("k.owner_id")} AND a.detached=0 THEN 1 ELSE SUM(a.quantity) END AS quantity,
  k.part_id, a2.archived_at, a.detached,
  json_type(src.fields,'$.assemblyConfig') AS master,
  ${partStoreSQL("i.project_id", "k.owner_id")} AS standalone
FROM sources a JOIN engine_items i ON i.project_id=a.project_id AND i.id=a.item_id
JOIN engine_project_numbers n ON n.project_id=i.project_id
JOIN engine_part_keys k ON k.project_id=i.project_id AND k.item_id=i.id
JOIN engine_items src ON src.project_id=k.source_project_id AND src.id=k.source_item_id
LEFT JOIN engine_project_archives a2 ON a2.project_id=i.project_id
LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
WHERE i.kind='part' AND i.id=? AND a.unit=?
GROUP BY i.project_id,i.id`;

// Workshop is a site-wide catalog. The route authorizes catalog access and
// passes the authenticated owner's ID, never a project owner from the client.
export async function inventorySource(
  db,
  ownerId,
  source,
  {
    projectBuild = false,
    projectReady = () => projectEngineSchemaReady(db),
  } = {},
) {
  if (!source || typeof source !== "object" || Array.isArray(source)) invalid();
  let projectId = field(source.projectId),
    itemId = field(source.itemId);
  const requestedPart = field(source.partId),
    requestedProduct = field(source.productId),
    unit = field(source.unit, 40) || "pcs";
  if (
    !!projectId !== !!itemId ||
    (!projectId && !requestedProduct && !requestedPart)
  )
    invalid();
  if (requestedPart && !/^[a-f0-9]{32}$/.test(requestedPart)) invalid();
  if (!db || typeof ownerId !== "string" || !ownerId.trim()) unavailable();

  let item;
  if (projectId || requestedPart) {
    if (!(await projectReady())) unavailable();
    if (!projectId) {
      ({ projectId, itemId } = await productionRef(db, ownerId, {
        partId: requestedPart,
      }));
    }
    item = await statement(
      db,
      projectSource,
      projectId,
      ownerId,
      projectId,
      ownerId,
      itemId,
      unit,
    ).first();
    if (
      !item ||
      (item.detached && (projectBuild || !requestedPart)) ||
      (requestedPart && requestedPart !== item.part_id) ||
      (requestedProduct && requestedProduct !== item.product_id)
    )
      unavailable();
    if (projectBuild && item.archived_at)
      throw Object.assign(
        Error("This project is archived. Start work from Parts instead."),
        { status: 409 },
      );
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
      `SELECT p.* FROM workshop_products p
       JOIN workshop_families f ON f.id=p.family_id
       WHERE p.id=? AND p.archived=0 AND f.archived=0`,
      productId,
    ).first();
    if (!product || (item && item.family_id !== product.family_id))
      unavailable();
    // A direct Workshop link can prefill the owner's native stock source.
    // The catalog is shared, so never expose a different owner's project keys.
    if (
      !item &&
      product.library_project_id &&
      product.library_item_id &&
      (await projectReady())
    ) {
      const native = await statement(
        db,
        projectSource,
        product.library_project_id,
        ownerId,
        product.library_project_id,
        ownerId,
        product.library_item_id,
        unit,
      ).first();
      if (native && !native.product_id) {
        if (!Number.isFinite(native.quantity)) invalid();
        item = native;
        projectId = product.library_project_id;
        itemId = product.library_item_id;
        product = null;
      }
    }
  } else if (item.family_id) {
    const active = await statement(
      db,
      "SELECT 1 FROM workshop_families WHERE id=? AND archived=0",
      item.family_id,
    ).first();
    if (!active) unavailable();
  }

  if (item) requireConcreteAssembly(item, item.master);
  return {
    sku: product
      ? product.mpn || ""
      : item.standalone || item.detached || item.archived_at
        ? item.part_number || ""
        : projectNumber(item) + "-" + item.part_number,
    name: item ? item.name : product.name,
    ...(item && { partId: item.part_id }),
    ...((item?.standalone || item?.archived_at || item?.detached) && {
      standalone: true,
    }),
    unit,
    productId: product ? productId : "",
    projectId,
    itemId,
    quantity: item ? item.quantity : 1,
  };
}

// Resolve supply from today's project parts. A saved stock record may
// predate work orders, have a different source now or belong to an archived
// assembly. Walk up from just the requested placements to active roots.
// The Parts editor and stock plan must open the same BOM when the same
// design has several placements. Prefer an active original root, then tree
// order. Preserve the previous ID ordering for unmigrated project stock.
const productionSources = `WITH RECURSIVE
  requested(idx, project_id, item_id, unit, product_id) AS (
    SELECT key, json_extract(value,'$[0]'), json_extract(value,'$[1]'),
      json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?)
  ),
  parents(idx, project_id, placement, parent_id, supply, revision, child, storage_order) AS (
    SELECT r.idx, i.project_id, o.id, CASE WHEN detached.part_id IS NULL THEN o.parent_id END,
      COALESCE(json_extract(i.fields,'$.supply'), CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END),p.revision,
      o.parent_id IS NOT NULL AND o.removed_at IS NULL,
      CASE WHEN ${partStoreSQL()} THEN o.sort_order END FROM requested r
    JOIN engine_projects p ON p.id=r.project_id AND p.owner_id=? AND p.restore_job_id IS NULL
    JOIN engine_items i ON i.project_id=p.id AND i.id=r.item_id
    LEFT JOIN engine_occurrences o ON o.project_id=p.id AND o.item_id=i.id AND o.unit=r.unit
    LEFT JOIN engine_selections s ON s.project_id=p.id AND s.id=i.id
    LEFT JOIN engine_detached_parts detached ON detached.project_id=p.id AND detached.item_id=i.id
    WHERE i.kind='part' AND (o.removed_at IS NULL OR detached.part_id IS NOT NULL)
      AND (o.id IS NOT NULL OR (r.unit='pcs'
        AND EXISTS(SELECT 1 FROM engine_company_parts c WHERE c.storage_id=p.id AND c.item_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM engine_occurrences x WHERE x.project_id=p.id AND x.item_id=i.id)))
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
      AND COALESCE(s.product_id,'')=r.product_id
    UNION
    SELECT a.idx, a.project_id, a.placement, o.parent_id, a.supply, a.revision, a.child, a.storage_order FROM parents a
    JOIN engine_occurrences o ON o.project_id=a.project_id AND o.id=a.parent_id
    WHERE o.removed_at IS NULL
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY idx ORDER BY
      CASE WHEN storage_order IS NOT NULL THEN child END,storage_order,placement) AS position
    FROM parents WHERE parent_id IS NULL
  )
  SELECT idx, placement, supply, revision FROM ranked WHERE position=1`;

export async function resolveProductionStock(
  db,
  ownerId,
  data,
  source,
  revisions,
  projectReady = () => projectEngineSchemaReady(db),
) {
  const linked = data.items.filter((item) => item.projectId && item.itemId);
  if (source?.projectId) linked.push(source);
  if (!linked.length) return;
  for (const item of linked) {
    item.made = false;
    delete item.purchased;
    delete item.productionOccurrenceId;
  }
  if (!(await projectReady())) return;
  const refs = linked.map((item) => [
    item.projectId,
    item.itemId,
    item.unit,
    item.productId || "",
  ]);
  const { results } = await statement(
    db,
    productionSources,
    JSON.stringify(refs),
    ownerId,
  ).all();
  for (const { idx, placement, supply, revision } of results) {
    const item = linked[idx];
    if (supply === "made") {
      item.made = true;
      item.productionOccurrenceId = placement;
    } else if (supply === "purchased") {
      item.purchased = true;
      if (revisions) {
        const prior = revisions.get(item.projectId);
        if (prior && prior !== revision) unavailable();
        revisions.set(item.projectId, revision);
      }
    }
  }
}

export async function validateReorderSettings(
  db,
  ownerId,
  state,
  item,
  revisions,
  projectReady,
) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return;
  const prior = item.id && state.items.find((s) => s.id === item.id);
  if (prior && item.partId && item.partId !== prior.partId) unavailable();
  if (
    !item.id &&
    (item.projectId || item.itemId || item.productId || item.partId)
  ) {
    const source = await inventorySource(db, ownerId, item, { projectReady });
    for (const key of ["projectId", "productId", "itemId", "partId", "unit"])
      item[key] = source[key];
  }
  // Do not trust a supply flag sent by a stock editor. Existing archived
  // links can still be relabeled or have planning turned off.
  item.made = false;
  delete item.purchased;
  const buy = item.purchaseQty ?? prior?.purchaseQty;
  if (item.reorderQty || item.committed || buy) {
    const ref = { ...(prior || item) };
    await resolveProductionStock(
      db,
      ownerId,
      { items: [ref] },
      undefined,
      buy ? revisions : undefined,
      projectReady,
    );
    if (ref.purchased === true && ref.projectId) item.purchased = true;
    item.made = ref.made === true;
  }
}
