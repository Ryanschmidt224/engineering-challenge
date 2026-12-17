// All quantities are stored to four places. A PO for material or an
// outside process feeds the job and cannot supply its finished parts.
const scale = 10000;
const units = (n) => Math.round((n ?? 0) * scale);

export function buildStockTotals(state) {
  const incoming = new Map(),
    producing = new Map();
  function add(map, id, amount) {
    map.set(id, (map.get(id) ?? 0) + amount);
  }
  for (const order of state.orders ?? []) {
    if (!["ordered", "partial"].includes(order.status)) continue;
    for (const line of order.lines) {
      if (
        !line.stockId ||
        line.service ||
        line.workOrderId ||
        line.batchId ||
        line.opId
      )
        continue;
      add(incoming, line.stockId, units(line.quantity) - units(line.received));
    }
  }
  for (const job of state.workOrders ?? []) {
    if (job.stockId && !job.completedAt && !job.cancelledAt)
      add(producing, job.stockId, units(job.quantity));
  }
  return { incoming, producing };
}

export function stockPosition(state, item, totals = buildStockTotals(state)) {
  const inProduction = totals.producing.get(item.id) ?? 0;
  const incoming = totals.incoming.get(item.id) ?? 0;
  const projected =
    units(item.onHand) + incoming + inProduction - units(item.committed);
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
