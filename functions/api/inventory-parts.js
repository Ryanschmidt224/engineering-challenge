// The ledger stores the original placement as evidence. A company part can
// also have multiple pinned placements and pre-existing, separate balances.
import { productionRelease } from "./part-releases.js";
import { resolveCompanyPart } from "./company-parts.js";
import { statement } from "./project-state.js";

// A part-only command uses the owned definition, never an arbitrary pin.
// Legacy or project-specific builds still need their exact placement.
export async function productionRef(
  db,
  ownerId,
  { projectId, itemId, partId, occurrenceId },
) {
  if (projectId || itemId || !partId)
    return { projectId, itemId, occurrenceId };
  if (typeof partId !== "string" || !/^[a-f0-9]{32}$/.test(partId))
    throw Object.assign(Error("Invalid part ID."), { status: 400 });
  const key = await resolveCompanyPart(db, ownerId, partId);
  return {
    ...key,
    occurrenceId: occurrenceId ?? key.occurrenceId,
    fromParts: true,
  };
}

// Only the server chooses a job's design. The optional selection from the
// form detects a stale view (especially a pin owned by another workspace).
// A previously opened order keeps its evidence when a newer release arrives.
export async function productionDesign(db, project, item, revisions, command) {
  const release = await productionRelease(
    db,
    project,
    item,
    revisions,
    command,
  );
  if (
    command.expectedReleaseId !== undefined &&
    command.expectedReleaseId !== (release?.releaseId || "")
  )
    throw Object.assign(
      Error(
        "The released revision changed. Reload the part before starting work.",
      ),
      { status: 409 },
    );
  if (!release) return { item, stamp: { draftLevel: item.revision_level } };
  return {
    item: release.snapshot.item,
    release,
    stamp: {
      releaseId: release.releaseId,
      releaseLevel: release.level,
      releaseProjectId: release.projectId,
      releaseFiles: release.files.map(({ id, name, kind, content_type }) => ({
        id,
        name,
        kind,
        content_type,
      })),
    },
  };
}

export function partAliasesQuery(db, ownerId) {
  return statement(
    db,
    `SELECT project_id || '/' || item_id AS ref, part_id
       FROM engine_part_keys WHERE owner_id=?`,
    ownerId,
  );
}

// Run before taking the commit snapshot and again after a command. A read
// never rewrites legacy JSON. Only new or otherwise edited rows gain partId.
// Never reassign an existing stable ID from a reused local identifier.
export function attachPartKeys(state) {
  if (!state.partAliases) return;
  const key = (row) => state.partAliases[row.projectId + "/" + row.itemId];
  const stock = new Map();
  function attach(row, partId) {
    if (partId && !row.partId) row.partId = partId;
  }
  for (const row of state.items) {
    attach(row, key(row));
    stock.set(row.id, row.partId);
  }
  for (const row of state.movements) attach(row, stock.get(row.itemId));
  for (const row of [...state.workOrders, ...state.batches])
    attach(row, key(row));
  for (const order of state.orders)
    for (const line of order.lines)
      attach(line, line.projectId ? key(line) : stock.get(line.stockId));
}

// Admission shares the inventory command gate. Prevent a delete, reassignment
// or project archive racing a build release, without blocking the completion
// of a previously released job or receipts for an existing order.
export function guardPartKeys(sync, ownerId, state, snapshot) {
  if (!state.partAliases) return;
  const refs = [];
  function check(kind, row, build = false) {
    const old = snapshot.get(kind + row.id);
    if (old && old === JSON.stringify(row)) return;
    const lines = kind === "orders" ? row.lines : [row];
    for (const ref of lines) {
      if (ref.projectId && ref.itemId && ref.partId)
        refs.push([
          ref.projectId,
          ref.itemId,
          ref.partId,
          build && !old && !ref.fromParts ? 1 : 0,
          // A template can be enabled between loading Parts and the stock
          // write. Recheck the original for both direct and pinned sources.
          kind === "items" && !old ? 1 : 0,
        ]);
    }
  }
  for (const row of state.items) check("items", row);
  for (const row of state.workOrders) check("workOrders", row, true);
  for (const row of state.plannedOrders || [])
    check("plannedOrders", row, true);
  for (const row of state.batches) check("batches", row, true);
  for (const row of state.orders) check("orders", row);
  if (!refs.length) return;
  sync.guard += ` AND (SELECT COUNT(*) FROM json_each(?) r
    JOIN engine_part_keys k ON k.project_id=json_extract(r.value,'$[0]')
      AND k.item_id=json_extract(r.value,'$[1]')
      AND k.part_id=json_extract(r.value,'$[2]') AND k.owner_id=?
    LEFT JOIN engine_project_archives a ON a.project_id=k.project_id
    JOIN engine_items src ON src.project_id=k.source_project_id AND src.id=k.source_item_id
    WHERE (json_extract(r.value,'$[3]')=0 OR a.archived_at IS NULL)
      AND (json_extract(r.value,'$[4]')=0 OR json_type(src.fields,'$.assemblyConfig') IS NULL))=?`;
  sync.values.push(JSON.stringify(refs), ownerId, refs.length);
}

// A catalog product carries its own assignment until its first numbered
// import. Project pins share their source. Independent originals must never
// silently inherit an assignment when the product alone is ambiguous.
const numberedProducts = `SELECT s.product_id AS productId, k.part_id AS partId
 FROM engine_selections s JOIN engine_part_keys k
 ON k.project_id=s.project_id AND k.item_id=s.id
 WHERE k.project_id=k.source_project_id AND k.item_id=k.source_item_id
 AND k.owner_id=?`;

export async function linkWorkshopOwners(db, ownerId, owners, guard) {
  const catalog = owners.filter((row) => row.productId && !row.partId);
  if (!catalog.length) return;
  // A second numbered import can make a legacy assignment ambiguous without
  // changing the inventory revision. Recheck the projection in the write.
  const projection = `SELECT json_group_object(productId,partId) AS value FROM (
      ${numberedProducts} AND s.product_id IN (SELECT value FROM json_each(?))
      GROUP BY s.product_id HAVING count(*)=1 ORDER BY s.product_id)`;
  const products = JSON.stringify(catalog.map((row) => row.productId));
  const { value } = await statement(db, projection, ownerId, products).first();
  if (guard) {
    guard.guard += ` AND (${projection})=?`;
    guard.values.push(ownerId, products, value);
  }
  const matches = new Map(Object.entries(JSON.parse(value)));
  const existing = new Set(owners.map((row) => row.partId));
  for (const row of catalog) {
    const partId = matches.get(row.productId);
    if (!partId || existing.has(partId)) continue;
    // This is a read projection. Saving a subsequent individual assignment
    // updates the original ledger row by ID and binds it to that specific part.
    row.partId = partId;
    delete row.productId;
  }
}

// Run this check inside the inventory command's existing conditional write.
// Recheck the product revision, its active family and absence of a numbered
// source in case another tab placed it while the picker was still open.
export function guardWorkshopOwner(sync, ownerId, command) {
  const targets =
    command.action === "setManufacturingOwners"
      ? command.targets
      : command.action === "setManufacturingOwner"
        ? [command]
        : [];
  const products = targets
    .filter((t) => t.productId !== undefined)
    .map((t) => [t.productId, t.expectedProductRevision]);
  if (!products.length) return;
  sync.guard += ` AND (WITH numbered AS (${numberedProducts})
    SELECT count(*) FROM json_each(?) r JOIN workshop_products w ON w.id=json_extract(r.value,'$[0]')
    JOIN workshop_families f ON w.family_id=f.id
    WHERE w.revision=json_extract(r.value,'$[1]') AND w.archived=0 AND f.archived=0
      AND w.library_project_id IS NULL
      AND w.id NOT IN (SELECT productId FROM numbered WHERE productId IS NOT NULL))=?`;
  sync.values.push(ownerId, JSON.stringify(products), products.length);
}
