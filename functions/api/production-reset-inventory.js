import { rows, statement } from "./project-state.js";

// Only ledger data belongs here. The parts and Workshop products referenced
// by stock records, the people directory and the source drawings stay put.
const categories = {
  items: "stockItems",
  movements: "movements",
  orders: "purchaseOrders",
  templates: "routeTemplates",
  batches: "batches",
  workOrder: "workOrders",
  customerOrder: "customerOrders",
  manufacturingOwner: "manufacturingOwners",
  reorderMaterial: "reorderMaterials",
  replenishment: "replenishment",
  inventory_commands: "inventoryCommands",
  vendor_portals: "vendorPortals",
  vendor_portal_operations: "vendorPortalOperations",
};
const tables = [
  "vendor_portal_operations",
  "vendor_portals",
  "inventory_commands",
  "inventory_routes",
  "inventory_records",
  "inventory_heads",
];

export async function resetInventory(db, ownerId) {
  const present = new Set(
    (
      await rows(
        db,
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN (SELECT value FROM json_each(?))",
        JSON.stringify(tables),
      )
    ).map((row) => row.name),
  );
  const counts = Object.fromEntries(
    Object.values(categories).map((name) => [name, 0]),
  );
  const statements = [],
    checks = [],
    values = [],
    queries = [];
  // A workspace may not have installed the ledger, routing or vendor tables
  // yet. If a first write installs one before commit, require a new preview.
  const absent = tables.filter((name) => !present.has(name));
  if (absent.length) {
    checks.push(
      "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name IN (SELECT value FROM json_each(?)))",
    );
    values.push(JSON.stringify(absent));
  }
  for (const table of tables) {
    if (!present.has(table)) continue;
    if (table === "inventory_heads") {
      // Rotate the revision to reject stale inventory edits. Keep next_number
      // so no external purchase order number can be issued a second time.
      statements.push([
        "UPDATE inventory_heads SET revision=? WHERE owner_id=?",
        crypto.randomUUID(),
        ownerId,
      ]);
      continue;
    }
    const kind =
      table === "inventory_records"
        ? "kind"
        : table === "inventory_routes"
          ? "coalesce(json_extract(payload,'$.recordType'),kind)"
          : "'" + table + "'";
    queries.push(
      `SELECT ${kind} AS category, count(*) AS total FROM ${table} WHERE owner_id=? GROUP BY 1`,
    );
    statements.push(["DELETE FROM " + table + " WHERE owner_id=?", ownerId]);
  }
  // Vendor replies have a separate revision from stock and order changes.
  const versions = [];
  if (present.has("inventory_heads"))
    versions.push(
      "SELECT revision AS version FROM inventory_heads WHERE owner_id=?",
    );
  if (present.has("vendor_portals"))
    versions.push(
      "SELECT json_group_array(revision) AS version FROM (SELECT revision FROM vendor_portals WHERE owner_id=? ORDER BY order_id)",
    );
  const reads = [...versions, ...queries].map((sql) =>
    statement(db, sql, ownerId),
  );
  const snapshot = reads.length ? await db.batch(reads) : [];
  for (const sql of versions) {
    checks.push("(" + sql + ") IS ?");
    values.push(ownerId, snapshot.shift().results[0]?.version ?? null);
  }
  for (const { results } of snapshot) {
    for (const { category, total } of results) {
      if (!Object.hasOwn(categories, category))
        throw Error("Unknown inventory record type.");
      counts[categories[category]] += total;
    }
  }
  return { counts, statements, guard: checks.join(" AND ") || "1", values };
}
