import {
  buildStockTotals,
  stockPosition,
} from "../../assets/work-order-stock.js";
import { projectNumber } from "../../assets/project-identity.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { statement } from "./project-state.js";
import { stockAliasesQuery } from "./inventory-source.js";

// Open projects contribute individual placements. Traverse assemblies before
// filtering to physical parts so different parent units and quantities still
// multiply correctly. Completion closes that branch alone. Hidden rows remain
// in the build, and a retired source project can still have active pins.
// CROSS JOIN keeps SQLite on the indexed children of eligible projects and
// the matching item keys instead of scanning the entire parts library.
const openPlacements = `WITH RECURSIVE demand(project_id,id,item_id,parent_id,quantity,unit) AS (
  SELECT o.project_id,o.id,o.item_id,o.parent_id,o.quantity,o.unit
  FROM engine_projects p CROSS JOIN engine_occurrences o ON o.project_id=p.id
  WHERE p.owner_id=? AND p.restore_job_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM engine_library_spaces l WHERE l.project_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id AND a.archived_at IS NOT NULL)
    AND o.parent_id IS NULL AND o.removed_at IS NULL AND o.quantity>0 AND o.build_status<>'complete'
  UNION ALL
  SELECT o.project_id,o.id,o.item_id,o.parent_id,o.quantity,o.unit
  FROM demand d JOIN engine_occurrences o ON o.project_id=d.project_id AND o.parent_id=d.id
  WHERE o.removed_at IS NULL AND o.quantity>0 AND o.build_status<>'complete'
)
SELECT d.project_id AS projectId,p.name AS projectName,n.project_number,
  d.item_id AS itemId,d.id AS occurrenceId,k.part_id AS partId,
  d.parent_id AS parentId, i.is_assembly AS assembly,
  s.id AS selectionId,coalesce(s.product_id,'') AS productId,
  i.part_number AS sku,i.name,d.unit,d.quantity,json_extract(i.fields,'$.supply') AS supply
FROM demand d CROSS JOIN engine_projects p ON p.id=d.project_id
CROSS JOIN engine_project_numbers n ON n.project_id=p.id
CROSS JOIN engine_items i ON i.project_id=d.project_id AND i.id=d.item_id
CROSS JOIN engine_part_keys k ON k.project_id=d.project_id AND k.item_id=d.item_id AND k.owner_id=p.owner_id
LEFT JOIN engine_selections s ON s.project_id=d.project_id AND s.id=d.item_id
WHERE i.kind='part' AND i.is_tool=0
ORDER BY n.project_number,i.part_number COLLATE NOCASE,d.unit,d.id`;

// Allocate finished assemblies once across all placements. Open builds
// already have material requirements in the ledger. Only the uncovered
// quantities still need to be exploded into their project BOM children.
function plannedRows(placements, state = {}) {
  const totals = buildStockTotals(state);
  const coverage = new Map();
  const key = (row) =>
    row.partId + "/" + row.unit.normalize("NFKC").trim().toLowerCase();
  for (const item of state.items || []) {
    if (item.archived || !item.partId) continue;
    const id = key(item);
    coverage.set(
      id,
      (coverage.get(id) || 0) + stockPosition(state, item, totals).projected,
    );
  }
  const byPlacement = new Map(
    placements.map((row) => [row.projectId + "/" + row.occurrenceId, row]),
  );
  // A component can sort before its parent, and a subassembly can appear
  // under several projects. Calculate each ancestor once per placement.
  const calculated = new Map();
  function plan(row) {
    if (!calculated.has(row)) {
      const parent =
        row.parentId && byPlacement.get(row.projectId + "/" + row.parentId);
      const quantity = row.quantity * (parent ? plan(parent).uncovered : 1);
      if (!Number.isFinite(quantity))
        throw Error("Nested quantity total is too large.");
      const id = key(row);
      const tracked = row.assembly && coverage.has(id);
      const covered = tracked
        ? Math.min(quantity, Math.max(0, coverage.get(id)))
        : 0;
      if (covered) coverage.set(id, coverage.get(id) - covered);
      calculated.set(row, {
        quantity,
        uncovered: quantity - covered,
        include: !row.assembly || tracked,
      });
    }
    return calculated.get(row);
  }
  return placements.flatMap((row) => {
    const { quantity, include } = plan(row);
    if (!include || !quantity) return [];
    const { parentId, assembly, ...fields } = row;
    return [{ ...fields, quantity }];
  });
}

// The first inventory read can precede the ledger itself. A listed original,
// its project pins and a separate Workshop selection already share demand.
async function missingAliases(db, ownerId, state) {
  if (state?.revision !== "empty-v1" || state.stockAliases) return null;
  const columns = await db
    .prepare("PRAGMA table_info(workshop_products)")
    .all();
  const names = new Set(columns.results.map((column) => column.name));
  return names.has("library_item_id") && names.has("library_project_id")
    ? stockAliasesQuery(db, ownerId)
    : null;
}

// Only Projects upgrades its own schema. Avoid reporting zero requirements
// for an existing workspace whose identities or production links need updating.
async function ready(db, ownerId) {
  if (!db || !ownerId) return false;
  if (await projectEngineSchemaReady(db)) return true;
  const projects = await db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_projects'",
    )
    .first();
  if (
    projects &&
    (await statement(
      db,
      "SELECT 1 FROM engine_projects WHERE owner_id=? LIMIT 1",
      ownerId,
    ).first())
  )
    throw Object.assign(
      Error(
        "Open Projects once, then refresh supply planning to include your project requirements.",
      ),
      { status: 409 },
    );
  return false;
}

export async function projectDemand(db, ownerId, state) {
  if (!(await ready(db, ownerId))) return [];
  const aliases = await missingAliases(db, ownerId, state);
  const [placements, matches] = await db.batch([
    statement(db, openPlacements, ownerId),
    ...(aliases ? [aliases] : []),
  ]);
  if (matches?.results.length)
    state.stockAliases = Object.fromEntries(
      matches.results.map(({ ref, product }) => [ref, product]),
    );
  // Keep each pin's own selection, even after its original changes.
  return plannedRows(placements.results, state).map(
    ({ project_number, supply, selectionId, ...row }) => {
      const source = itemSupply({ fields: { supply } }, selectionId);
      return {
        ...row,
        projectNumber: projectNumber({ project_number }),
        // A generic family describes a need but selects no specific product.
        made: selectionId && !row.productId ? null : source === "made",
      };
    },
  );
}
