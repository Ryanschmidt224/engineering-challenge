// Hold physical pieces once. Outstanding requirements already include their
// reserved portion, so the projection must never subtract that portion twice.
export const scale = 10000;
export const units = (n) => Math.round((n ?? 0) * scale);

// Keep reservation and issue separate. All arithmetic uses the ledger's
// fixed precision, including requirements split across partial issues.
export function materialPosition(line, available = 0) {
  const remaining = units(line.required) - units(line.consumed);
  const open = Math.max(0, remaining - units(line.reserved));
  const reserve = Math.min(open, Math.max(0, units(available)));
  return {
    remaining: remaining / scale,
    unreserved: open / scale,
    reserve: reserve / scale,
    short: (open - reserve) / scale,
    release: line.reserved,
    consume: line.reserved,
  };
}

export function materialReadiness(order) {
  let shortage = false,
    issue = false;
  for (const line of order.materials || []) {
    const position = materialPosition(line);
    if (position.unreserved > 0) shortage = true;
    // Manual prototype stock can be returned unused on completion.
    if (position.remaining > 0 && (order.assembly || order.autoRelease))
      issue = true;
  }
  return { shortage, issue };
}

export function combinedStock(items) {
  const totals = { onHand: 0, onOrder: 0, reserved: 0, inProduction: 0 };
  for (const item of items)
    for (const key of Object.keys(totals)) totals[key] += units(item[key]);
  const available = (totals.onHand - totals.reserved) / scale;
  for (const key of Object.keys(totals)) totals[key] /= scale;
  return { ...totals, available, items };
}

// Trigger at the minimum itself. Order only whole lots until projected
// stock exceeds the minimum, using the same units as the inventory ledger.
export function replenishmentQuantity(item, projected) {
  const lot = units(item.reorderQty);
  const gap = units(item.minStock) - units(projected);
  return lot > 0 && gap >= 0 ? ((Math.floor(gap / lot) + 1) * lot) / scale : 0;
}

export const closed = (job) =>
  job.completedAt || job.cancelledAt || job.scrappedAt;

// A job can be released without stock tracking. Count orders by part,
// independently of the quantity being produced for an inventory bin.
export function openOrderCounts(jobs) {
  const counts = Object.create(null);
  for (const job of jobs) {
    if (job.partId && !closed(job))
      counts[job.partId] = (counts[job.partId] || 0) + 1;
  }
  return counts;
}

export function buildStockTotals(state) {
  const incoming = new Map(),
    ordered = new Map(),
    producing = new Map(),
    reserved = new Map(),
    required = new Map(),
    customerDemand = new Map(),
    customerReserved = new Map(),
    allocations = new Map(),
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
    if (closed(job)) continue;
    if (job.stockId) add(producing, job.stockId, units(job.quantity));
    for (const line of job.materials ?? []) {
      add(reserved, line.stockId, units(line.reserved));
      add(required, line.stockId, units(line.required) - units(line.consumed));
    }
  }
  // A work order already holding material keeps it. Assign the remaining
  // physical stock to outbound orders in receipt order. Sequence survives
  // backup restoration even when rows are reinserted in UUID order.
  if (state.customerOrders?.length) {
    const available = new Map(
      (state.items || []).map((item) => [
        item.id,
        Math.max(0, units(item.onHand) - (reserved.get(item.id) ?? 0)),
      ]),
    );
    for (const order of [...state.customerOrders].sort(
      (a, b) => a.sequence - b.sequence,
    )) {
      const id = order.stockId;
      const open =
        units(order.quantity) - units(order.fulfilled) - units(order.cancelled);
      if (open <= 0) continue;
      const allocated = Math.min(open, available.get(id) ?? 0);
      add(customerDemand, id, open);
      add(customerReserved, id, allocated);
      add(reserved, id, allocated);
      available.set(id, (available.get(id) ?? 0) - allocated);
      allocations.set(order.id, allocated / scale);
    }
  }
  return {
    incoming,
    ordered,
    producing,
    reserved,
    required,
    drafts,
    customerDemand,
    customerReserved,
    allocations,
  };
}

export function stockPosition(state, item, totals = buildStockTotals(state)) {
  const inProduction = totals.producing.get(item.id) ?? 0;
  const incoming = totals.incoming.get(item.id) ?? 0;
  const projected =
    units(item.onHand) +
    incoming +
    inProduction -
    units(item.committed) -
    (totals.customerDemand.get(item.id) ?? 0) -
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
    customerDemand: (totals.customerDemand.get(item.id) ?? 0) / scale,
    customerReserved: (totals.customerReserved.get(item.id) ?? 0) / scale,
    required: (totals.required.get(item.id) ?? 0) / scale,
    available: (units(item.onHand) - reserved) / scale,
    shortage: Math.max(0, -position.projected),
  };
}
