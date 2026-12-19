import { libraryStockQuery } from "./item-library-stock.js";

// Both subsystems install their own tables lazily. One metadata check keeps
// this list read-only, including for a site that has never opened Workshop.
export async function directorySources(db, ownerId) {
  const settings = await db
    .prepare(
      `SELECT
    coalesce(json_extract(value,'$.showInventory'),1) AS enabled,
    EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_records') AS inventory,
    (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN('workshop_products','workshop_families')) AS catalog
    FROM website_settings WHERE id='global'`,
    )
    .first();
  const inventoryVisible = !!settings?.enabled;
  return {
    inventoryVisible,
    balances:
      inventoryVisible && settings.inventory
        ? libraryStockQuery(db, ownerId)
        : null,
    // The Workshop catalog is site-wide. Project uses and stock are always
    // resolved separately using the signed-in owner's ID.
    catalog:
      settings?.catalog === 2
        ? db.prepare(`SELECT
      p.id AS productId,p.name AS productName,p.manufacturer,p.mpn,
      p.revision AS expectedProductRevision,f.id AS familyId,
      f.name AS familyName,f.kind AS familyKind,f.revision AS expectedFamilyRevision
      FROM workshop_products p JOIN workshop_families f ON f.id=p.family_id
      WHERE p.archived=0 AND f.archived=0 ORDER BY p.name COLLATE NOCASE,p.id`)
        : null,
  };
}

// Catalog-only products do not yet have a project or an assigned number.
// Their manufacturer reference never participates in part-number allocation.
export function catalogItem(product) {
  return {
    ...product,
    itemId: product.productId,
    projectId: null,
    occurrenceId: null,
    part_number: product.mpn || "—",
    name: product.productName,
    short_name: product.familyName,
    kind: "part",
    is_tool: product.familyKind === "tool",
    is_assembly: false,
    revision_level: product.expectedProductRevision,
    sourceProjectName: "",
    sourceProjectNumber: null,
    standalone: true,
    archived: false,
    numberConflict: false,
    uses: [],
  };
}
