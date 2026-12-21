// Hold physical pieces once. Outstanding requirements already include their
// reserved portion, so the projection must never subtract that portion twice.
const scale = 10000;
const units = (n) => Math.round((n ?? 0) * scale);

export function buildStockTotals(state) {
  const incoming = new Map(),
    ordered = new Map(),
    producing = new Map(),
    reserved = new Map(),
    required = new Map(),
    drafts = new Map();
  function add(map, id, amount) {
    map.set(id, (map.get(id) ?? 0) + amount);
  }
  for (const order of state.orders ?? []) {
    if (!["ordered", "partial", "draft"].includes(order.status)) continue;
    for (const line of order.lines) {
      if (!line.stockId || line.service || line.workOrderId || line.batchId)
        continue;
      const amount = units(line.quantity) - units(line.received);
      if (order.status === "draft") {
        add(drafts, line.stockId, amount);
        continue;
      }
      add(ordered, line.stockId, amount);
      // A purchase for an operation cannot replace finished production.
      if (!line.opId) add(incoming, line.stockId, amount);
    }
  }
  for (const job of state.workOrders ?? []) {
    if (job.completedAt || job.cancelledAt) continue;
    if (job.stockId) add(producing, job.stockId, units(job.quantity));
    for (const line of job.materials ?? []) {
      add(reserved, line.stockId, units(line.reserved));
      add(required, line.stockId, units(line.required) - units(line.consumed));
    }
  }
  return { incoming, ordered, producing, reserved, required, drafts };
}

export function stockPosition(state, item, totals = buildStockTotals(state)) {
  const inProduction = totals.producing.get(item.id) ?? 0;
  const incoming = totals.incoming.get(item.id) ?? 0;
  const projected =
    units(item.onHand) +
    incoming +
    inProduction -
    units(item.committed) -
    (totals.required.get(item.id) ?? 0);
  return {
    inProduction: inProduction / scale,
    projected: projected / scale,
    needsReorder: !!(
      item.projectId &&
      item.itemId &&
      item.made !== false &&
      !item.archived &&
      item.reorderQty > 0 &&
      projected <= units(item.minStock)
    ),
  };
}

export function inventoryPosition(
  state,
  item,
  totals = buildStockTotals(state),
) {
  const position = stockPosition(state, item, totals);
  const reserved = totals.reserved.get(item.id) ?? 0;
  return {
    ...position,
    onOrder: (totals.ordered.get(item.id) ?? 0) / scale,
    reserved: reserved / scale,
    required: (totals.required.get(item.id) ?? 0) / scale,
    available: (units(item.onHand) - reserved) / scale,
    shortage: Math.max(0, -position.projected),
  };
}
