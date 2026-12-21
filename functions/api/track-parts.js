// Create opening balances from the same original parts shown in Parts. Do
// not accept a client-supplied source project, item, SKU or purchasing setup.
import { libraryDirectory } from "./item-library.js";
import { applyInventory } from "./inventory-model.js";
import { projectNumber } from "../../assets/project-identity.js";

function conflict() {
  throw Object.assign(
    Error(
      "Parts or inventory changed. Refresh Parts and review your selection.",
    ),
    { status: 409 },
  );
}

const key = (row) =>
  row.partId ? "part:" + row.partId : "product:" + row.productId;

export async function startTracking(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
) {
  const { targets } = command;
  if (!Array.isArray(targets) || !targets.length)
    throw Object.assign(Error("Choose at least one part."), { status: 400 });
  // One snapshot covers the entire selection, including standalone parts,
  // Workshop products and shared project placements across every page.
  const directory = await libraryDirectory(db, identity.ownerId);
  if (!directory.inventoryVisible) conflict();
  const byKey = new Map(directory.items.map((item) => [key(item), item]));
  for (const target of targets) {
    if (
      !target ||
      typeof target !== "object" ||
      !Number.isFinite(target.initialQuantity)
    )
      throw Object.assign(Error("Enter each starting quantity."), {
        status: 400,
      });
    const item = byKey.get(key(target));
    if (
      !item?.tracking ||
      item.archived ||
      item.stockIds?.length ||
      (item.partId || "") !== target.partId ||
      (item.productId || "") !== target.productId ||
      (item.expectedProductRevision ?? null) !==
        target.expectedProductRevision ||
      item.tracking.revision !== target.revision ||
      item.tracking.unit !== target.unit ||
      (item.tracking.familyId || "") !== target.familyId
    )
      conflict();
    byKey.delete(key(target));
    if (item.projectId) revisions.set(item.projectId, item.tracking.revision);
    const project = projectNumber({ project_number: item.sourceProjectNumber });
    const sku = item.tracking.productId
      ? item.mpn || ""
      : (project ? project + "-" : "") + item.part_number;
    applyInventory(
      state,
      {
        action: "saveItem",
        item: {
          sku,
          name: item.name,
          unit: item.tracking.unit,
          partId: item.partId,
          projectId: item.projectId || "",
          itemId: item.projectId ? item.itemId : "",
          productId: item.tracking.productId,
          initialQuantity: target.initialQuantity,
        },
      },
      team,
      now,
    );
  }
  return { trackedCount: targets.length };
}

// Project revisions and stock versions are already guarded by the ledger.
// Pin the separate Workshop records in the very same conditional write.
export function guardTracking(sync, command) {
  if (command.action !== "startTracking") return;
  const catalog = command.targets
    .filter((t) => t.productId || t.familyId)
    .map((t) => [t.productId, t.expectedProductRevision, t.familyId]);
  if (!catalog.length) return;
  sync.guard += ` AND (SELECT COUNT(*) FROM json_each(?) ref
    LEFT JOIN workshop_products w ON w.id=json_extract(ref.value,'$[0]') AND w.archived=0
    JOIN workshop_families f ON f.id=COALESCE(w.family_id,json_extract(ref.value,'$[2]')) AND f.archived=0
    WHERE (json_extract(ref.value,'$[0]')='' OR w.revision=json_extract(ref.value,'$[1]'))
      AND (json_extract(ref.value,'$[2]')='' OR f.id=json_extract(ref.value,'$[2]')))=?`;
  sync.values.push(JSON.stringify(catalog), catalog.length);
}
