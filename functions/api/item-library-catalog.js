import { libraryStockQuery } from "./item-library-stock.js";
import { visibleFeatures } from "../../assets/website-settings-model.js";

// Workshop has no per-product gallery order. Match the stable attachment ID
// order used when copying a selection. Group once across the catalog and
// exclude remote links so the directory never fetches third-party images.
const productPhotos = `LEFT JOIN (
  SELECT product_id,min(id) AS attachment_id FROM workshop_attachments
  WHERE product_id IS NOT NULL AND archived=0 AND kind='photo'
    AND r2_key IS NOT NULL AND media_type IN ('image/png','image/jpeg','image/webp','image/gif')
  GROUP BY product_id
) photo ON photo.product_id=p.id`;

// Both subsystems install their own tables lazily. Check the schema in the
// same round trip without installing or upgrading Workshop on an Items read.
export async function directorySources(db, ownerId) {
  const [site, columns] = await db.batch([
    db.prepare(
      `SELECT
    value AS settings,
    EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='workshop_attachments') AS attachments,
    EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_records') AS inventory,
    (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN('company_workspaces','company_activity','company_records')) AS company,
    (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN('workshop_products','workshop_families')) AS catalog
    FROM website_settings WHERE id='global'`,
    ),
    db.prepare("PRAGMA table_info(workshop_products)"),
  ]);
  const settings = site.results[0];
  const names = new Set(columns.results.map((column) => column.name));
  const membership =
    settings?.catalog === 2 &&
    ["library_project_id", "library_item_id", "listed"].every((name) =>
      names.has(name),
    );
  const visibility = visibleFeatures(JSON.parse(settings?.settings || "null"));
  const inventoryVisible = visibility.inventory;
  return {
    inventoryVisible,
    visibility,
    membership,
    // Part ownership follows explicit transfers only. Do not inherit the
    // project's owner or the operation assignee. Avoid installing company
    // tables or returning activity, flags and private notes to the directory.
    transfers:
      settings?.company === 3
        ? db
            .prepare(
              `SELECT r.source_key AS ref,
      json_extract(a.payload,'$.to.id') AS id,
      json_extract(a.payload,'$.to.name') AS name
      FROM company_workspaces w
      JOIN company_activity a ON a.workspace_id=w.id AND a.sequence<=w.version
      JOIN json_each(a.payload,'$.targets') t
      JOIN company_records r ON r.workspace_id=w.id AND r.record_id=json_extract(t.value,'$.id')
      WHERE w.administrator_id=? AND json_extract(a.payload,'$.action')='transfer'
      AND json_extract(r.source_key,'$[0]')='part'
      ORDER BY a.sequence`,
            )
            .bind(ownerId)
        : null,
    balances:
      inventoryVisible && settings?.inventory
        ? libraryStockQuery(db, ownerId)
        : null,
    // The Workshop catalog is site-wide. Project uses and stock are always
    // resolved separately using the signed-in owner's ID.
    catalog:
      settings?.catalog === 2
        ? db.prepare(`SELECT
      p.id AS productId,p.name AS productName,p.manufacturer,p.mpn,
      p.revision AS expectedProductRevision,f.id AS familyId,
      ${settings.attachments ? "photo.attachment_id" : "NULL"} AS attachment_id,
      ${membership ? "p.listed" : "1"} AS workshopListed,
      ${membership ? "p.library_project_id IS NOT NULL" : "0"} AS hasSource,
      f.name AS familyName,f.kind AS familyKind,f.revision AS expectedFamilyRevision
      FROM workshop_products p JOIN workshop_families f ON f.id=p.family_id
      ${settings.attachments ? productPhotos : ""}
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
