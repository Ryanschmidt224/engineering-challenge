import { statement } from "./project-state.js";

export function libraryStockQuery(db, ownerId) {
  return statement(
    db,
    `SELECT id AS stockId,
    json_extract(payload,'$.partId') AS partId,
    json_extract(payload,'$.projectId') AS projectId,
    json_extract(payload,'$.itemId') AS itemId,
    json_extract(payload,'$.productId') AS productId,
    json_extract(payload,'$.unit') AS unit,
    json_extract(payload,'$.onHand') AS quantity
    FROM inventory_records
    WHERE owner_id=? AND kind='items' AND coalesce(json_extract(payload,'$.archived'),0)=0
    ORDER BY id`,
    ownerId,
  );
}

// Match inventory's product-first identity. A Workshop balance may be shared
// by several distinct items. A stale product in a pinned revision must not be
// added to the original item's newer product. Never match a name or SKU.
export function attachLibraryStock(definitions, items, key, balances) {
  if (!balances.length) return;
  const products = new Map(),
    native = new Map(),
    parts = new Map();
  for (const item of items.values())
    if (item.projectId === null) products.set(item.productId, [item]);
  for (const row of definitions) {
    if (row.source_item_id || row.kind !== "part") continue;
    const id = key(row.projectId, row.id);
    const item = items.get(id);
    const productId = row.library_product_id || row.product_id;
    if (productId) {
      if (!products.has(productId)) products.set(productId, []);
      products.get(productId).push(item);
    }
    // Listing a native part adds a Workshop alias. Keep the existing native
    // and pin keys valid, sharing each balance with the same product group.
    if (!row.product_id || row.library_product_id) {
      const group = productId ? products.get(productId) : [item];
      native.set(id, group);
      if (item.partId) parts.set(item.partId, group);
    }
  }
  for (const row of definitions) {
    if (!row.source_item_id || row.product_id || row.kind !== "part") continue;
    const group = native.get(key(row.source_project_id, row.source_item_id));
    if (group) native.set(key(row.projectId, row.id), group);
  }

  // Each owner stock record occurs once in the query, independent of how
  // many placements use its source. Match unit spelling like matchStock and
  // accumulate on-hand values in inventory's fixed four decimal places.
  const totals = new Map();
  function add(item, { unit, quantity, stockId }) {
    // Stable ledger IDs let Parts join availability and order commitments
    // without repeating the selection, unit or pin matching rules.
    (item.stockIds ??= []).push(stockId);
    const normalized = unit.normalize("NFKC").trim().toLowerCase();
    if (!totals.has(item)) totals.set(item, new Map());
    const units = totals.get(item);
    if (!units.has(normalized))
      units.set(normalized, {
        unit: normalized === "pcs" ? "pcs" : unit,
        quantity: 0,
      });
    units.get(normalized).quantity += Math.round(quantity * 10000);
  }
  for (const row of balances) {
    if (!Number.isFinite(row.quantity) || !row.unit) continue;
    if (row.productId) {
      for (const item of products.get(row.productId) || []) add(item, row);
    } else if (row.partId || (row.projectId && row.itemId)) {
      const group = row.partId
        ? parts.get(row.partId)
        : native.get(key(row.projectId, row.itemId));
      for (const item of group || []) add(item, row);
    }
  }
  for (const [item, units] of totals)
    item.stock = [...units.values()].map(({ quantity, unit }) => ({
      quantity: quantity / 10000,
      unit,
    }));
}
