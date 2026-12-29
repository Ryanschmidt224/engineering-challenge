import { stockProduct } from "../../assets/inventory-client.js";
import { releasedDemand } from "./released-demand.js";
import { partStoreSQL, partsOnlySQL } from "./part-storage.js";
import {
  buildStockTotals,
  buildQuantity,
  scale,
  stockPosition,
  targetAt,
  units,
} from "../../assets/work-order-stock.js";
import { demandUnits } from "./supply-plan.js";
import { projectNumber } from "../../assets/project-identity.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { statement } from "./project-state.js";
import {
  resolveProductionStock,
  stockAliasesQuery,
} from "./inventory-source.js";

// Open projects contribute individual placements. Traverse assemblies before
// filtering to physical parts so different parent units and quantities still
// multiply correctly. Completion closes that branch alone. Hidden rows remain
// in the build, and a retired source project can still have active pins.
// CROSS JOIN keeps SQLite on the indexed children of eligible projects and
// the matching item keys instead of scanning the entire parts library.
const openPlacements = `WITH RECURSIVE demand(project_id,id,item_id,parent_id,quantity,unit,origin) AS (
  SELECT o.project_id,o.id,o.item_id,o.parent_id,o.quantity,o.unit,''
  FROM engine_projects p CROSS JOIN engine_occurrences o ON o.project_id=p.id
  WHERE p.owner_id=? AND p.restore_job_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
    AND NOT ${partStoreSQL()}
    AND NOT EXISTS (SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id AND a.archived_at IS NOT NULL)
    AND o.parent_id IS NULL AND o.removed_at IS NULL AND o.quantity>0 AND o.build_status<>'complete'
  UNION ALL
  SELECT o.project_id,o.id,o.item_id,o.parent_id,o.quantity,o.unit,d.origin
  FROM demand d JOIN engine_occurrences o ON o.project_id=d.project_id AND o.parent_id=d.id
  WHERE o.removed_at IS NULL AND o.quantity>0 AND o.build_status<>'complete'
)`;

// A customer can order another run after the original project is complete.
// The design remains useful as a BOM, but its old build quantity must stay
// closed. Seed the design with zero and expand just the stock shortfall.
const stockDesigns = `WITH RECURSIVE demand(project_id,id,item_id,parent_id,quantity,unit,origin) AS (
  SELECT o.project_id,o.id,o.item_id,NULL,0,o.unit,o.id
  FROM json_each(?) r
  JOIN engine_projects p ON p.id=json_extract(r.value,'$[0]') AND p.owner_id=? AND p.restore_job_id IS NULL
  JOIN engine_occurrences o ON o.project_id=p.id AND o.id=json_extract(r.value,'$[1]')
  JOIN engine_items i ON i.project_id=p.id AND i.id=o.item_id
  WHERE i.is_assembly=1 AND o.removed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
  UNION ALL
  SELECT o.project_id,o.id,o.item_id,o.parent_id,o.quantity,o.unit,d.origin
  FROM demand d JOIN engine_occurrences o ON o.project_id=d.project_id AND o.parent_id=d.id
  WHERE o.removed_at IS NULL AND o.quantity>0
)`;
const placementDetails = `
SELECT d.project_id AS projectId,p.name AS projectName,n.project_number,d.origin,
  ${partsOnlySQL()} AS parts_only,
  d.item_id AS itemId,d.id AS occurrenceId,k.part_id AS partId,
  d.parent_id AS parentId, i.is_assembly AS assembly,
  (json_type(src.fields,'$.assemblyConfig') IS NOT NULL
    OR (d.origin='' AND d.id=json_extract(i.fields,'$.assemblyBuild.occurrenceId'))) AS definitionOnly,
  s.id AS selectionId,coalesce(s.product_id,'') AS productId,
  i.part_number AS sku,i.name,d.unit,d.quantity,json_extract(i.fields,'$.supply') AS supply
FROM demand d CROSS JOIN engine_projects p ON p.id=d.project_id
CROSS JOIN engine_project_numbers n ON n.project_id=p.id
CROSS JOIN engine_items i ON i.project_id=d.project_id AND i.id=d.item_id
CROSS JOIN engine_part_keys k ON k.project_id=d.project_id AND k.item_id=d.item_id AND k.owner_id=p.owner_id
CROSS JOIN engine_items src ON src.project_id=k.source_project_id AND src.id=k.source_item_id
LEFT JOIN engine_selections s ON s.project_id=d.project_id AND s.id=d.item_id
WHERE i.kind='part' AND i.is_tool=0
ORDER BY n.project_number,i.part_number COLLATE NOCASE,d.unit,d.id`;

// Allocate finished assemblies once across all placements. Open builds
// already have material requirements in the ledger. Only the uncovered
// quantities still need to be exploded into their project BOM children.
const key = (row) =>
  row.partId + "/" + row.unit.normalize("NFKC").trim().toLowerCase();

function stockCoverage(
  state = {},
  features = {},
  totals = buildStockTotals(state),
) {
  const coverage = new Map();
  // A sale can consume the last finished piece and trigger an automatic
  // restock even though that customer's own shortage is zero.
  const waiting = new Set(
    (state.replenishment || [])
      .filter((r) => r.quantity > 0)
      .map((r) => r.stockId),
  );
  for (const item of state.items || []) {
    if (item.archived || !item.partId) continue;
    const id = key(item);
    const incoming = totals.incoming.get(item.id) || 0;
    // Hidden purchasing must not suppress component demand. When production
    // is paused, only the stock already reserved remains unavailable.
    const balance =
      (features.production === false
        ? units(item.onHand) - (totals.reserved.get(item.id) || 0) + incoming
        : units(stockPosition(state, item, totals).projected)) -
      (features.purchasing === false ? incoming : 0);
    const prior = coverage.get(id);
    // A legacy pair of aliases can share stock, but may have conflicting
    // order rules. Ask for review in the plan instead of picking one.
    if (prior) {
      prior.balance += balance;
      prior.item = { unit: item.unit };
    } else
      coverage.set(id, {
        balance,
        item,
        needed: 0,
        building: 0,
        automatic: features.automation !== false,
        pending: features.automation !== false && waiting.has(item.id),
      });
  }
  return coverage;
}

async function stockOnlyRows(db, ownerId, coverage, placements) {
  const active = new Set(placements.filter((row) => row.assembly).map(key));
  const candidates = [];
  for (const [id, { item, balance, pending }] of coverage) {
    if (
      active.has(id) ||
      !item.projectId ||
      !item.itemId ||
      item.made === false
    )
      continue;
    if (pending || balance < 0 || targetAt(item, balance / scale))
      candidates.push({ ...item });
  }
  // Writes verify a shortage against the raw ledger. Resolve the same
  // production placement as a read, on copies that won't be persisted.
  const missing = candidates.filter((item) => !item.productionOccurrenceId);
  if (missing.length)
    await resolveProductionStock(
      db,
      ownerId,
      { items: missing },
      undefined,
      undefined,
      () => true,
    );
  const roots = candidates
    .filter((i) => i.made && i.productionOccurrenceId)
    .map((i) => [i.projectId, i.productionOccurrenceId]);
  if (!roots.length) return [];
  return (
    await statement(
      db,
      stockDesigns + placementDetails,
      JSON.stringify(roots),
      ownerId,
    ).all()
  ).results;
}

const placementKey = (row, id) => [row.projectId, row.origin, id].join("/");

// The template and the root created for each published part describe what
// can be made. Neither is an order. Suppress their descendants too, even if
// a component sorts before its parent or was pinned before configuration.
// A real placement or a stock shortage can still request that exact build.
function physicalRows(placements) {
  if (!placements.some((r) => r.definitionOnly)) return placements;
  const parents = new Map(
    placements.map((r) => [placementKey(r, r.occurrenceId), r]),
  );
  return placements.filter((row) => {
    for (
      let r = row;
      r;
      r = r.parentId && parents.get(placementKey(r, r.parentId))
    ) {
      if (r.definitionOnly) return false;
    }
    return true;
  });
}

function plannedRows(placements, coverage) {
  const byPlacement = new Map(
    placements.map((row) => [placementKey(row, row.occurrenceId), row]),
  );
  // A component can sort before its parent, and a subassembly can appear
  // under several projects. Calculate each ancestor once per placement.
  const calculated = new Map();
  function plan(row) {
    if (!calculated.has(row)) {
      const parent =
        row.parentId && byPlacement.get(placementKey(row, row.parentId));
      const quantity = row.quantity * (parent ? plan(parent).uncovered : 1);
      if (!Number.isFinite(quantity))
        throw Error("Nested quantity total is too large.");
      const id = key(row);
      const tracked = row.assembly && coverage.has(id);
      let uncovered = quantity;
      if (tracked) {
        // A negative opening balance includes customer or work-order demand
        // without an open build. Count it on the first placement only. Grow
        // one rounded lot across placements so a shared minimum applies once.
        const pool = coverage.get(id);
        pool.needed += quantity;
        const remaining = (pool.balance - demandUnits(pool.needed)) / scale;
        const building = buildQuantity(pool.item, -remaining, pool.automatic);
        uncovered = building - pool.building;
        pool.building = building;
      }
      calculated.set(row, {
        quantity,
        uncovered,
        include: !row.assembly || tracked,
      });
    }
    return calculated.get(row);
  }
  return placements.flatMap((row) => {
    const { quantity, include } = plan(row);
    if (!include || !quantity) return [];
    const { parentId, assembly, origin, ...fields } = row;
    return [{ ...fields, quantity, ...(origin && { stockDemand: true }) }];
  });
}

// Simulate only the earlier uncovered builds, independent of legacy project
// demand. Read all eligible BOMs in one batch per sales review. Other lines
// reuse those immutable rows, but calculate their own net component demand.
export async function earlierMaterials(
  db,
  ownerId,
  state,
  context,
  requests,
  included,
) {
  const { features, totals } = context;
  const coverage = stockCoverage(state, features, totals);
  const queued = new Map();
  const excluded = new Set();
  for (const [id, pool] of coverage) {
    const { item } = pool;
    const quantity = requests.get(item.id);
    if (!quantity || !item.made || !item.productionOccurrenceId) {
      pool.balance = Math.max(0, pool.balance);
      continue;
    }
    const incoming = features.purchasing
      ? totals.incoming.get(item.id) || 0
      : 0;
    if (quantity <= incoming) {
      pool.balance = incoming - quantity;
      continue;
    }
    if (included.has(item.id)) {
      // This assembly's backlog is already in the current estimate.
      pool.balance = 0;
      excluded.add(item.productionOccurrenceId);
    } else pool.balance = incoming - quantity;
    queued.set(id, { ...pool, balance: incoming - quantity });
  }
  if (queued.size === excluded.size) return;
  const placements = (context.queuedBoms ??= physicalRows(
    await releasedDemand(
      db,
      ownerId,
      await stockOnlyRows(db, ownerId, queued, []),
    ),
  ));
  const materials = new Map();
  const source = (row) => {
    const product = stockProduct(row, state.stockAliases);
    return product ? key({ ...row, partId: "product-" + product }) : key(row);
  };
  for (const row of plannedRows(
    placements.filter((r) => !excluded.has(r.origin)),
    coverage,
  )) {
    const id = source(row);
    materials.set(id, (materials.get(id) || 0) + row.quantity);
  }
  return (stock) => demandUnits(materials.get(source(stock)) || 0);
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

export async function projectDemand(db, ownerId, state, features) {
  if (!(await ready(db, ownerId))) return [];
  const aliases = await missingAliases(db, ownerId, state);
  const [placements, matches] = await db.batch([
    statement(db, openPlacements + placementDetails, ownerId),
    ...(aliases ? [aliases] : []),
  ]);
  if (matches?.results.length)
    state.stockAliases = Object.fromEntries(
      matches.results.map(({ ref, product }) => [ref, product]),
    );
  // Keep each pin's own selection, even after its original changes.
  const coverage = stockCoverage(state, features);
  const active = physicalRows(placements.results);
  const extra = await releasedDemand(
    db,
    ownerId,
    await stockOnlyRows(db, ownerId, coverage, active),
  );
  return plannedRows([...active, ...physicalRows(extra)], coverage).map(
    ({
      project_number,
      parts_only,
      supply,
      selectionId,
      definitionOnly,
      ...row
    }) => {
      const source = itemSupply({ fields: { supply } }, selectionId);
      return {
        ...row,
        projectName: parts_only ? "Parts" : row.projectName,
        projectNumber: parts_only ? "" : projectNumber({ project_number }),
        // A generic family describes a need but selects no specific product.
        made: selectionId && !row.productId ? null : source === "made",
      };
    },
  );
}
