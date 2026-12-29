import { claimStock, releasedStock, scale, units } from "./revision-stock.js";
export { scale, units };
import {
  customerCoverage,
  linkedReceipts,
  orderStockLines,
} from "./order-schedule.js";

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
    if (
      position.remaining > 0 &&
      (order.assembly || order.autoRelease || order.plannedMaterial)
    )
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

// Round the net gap once, after all parents have shared the available stock.
// A minimum order never creates demand by itself.
export function orderQuantity(item, shortage) {
  const gap = units(shortage);
  if (gap <= 0) return 0;
  const whole = item.unit?.trim().toLowerCase() === "pcs";
  const multiple = units(item.orderMultiple) || (whole ? scale : 1);
  return (
    (Math.ceil(Math.max(gap, units(item.minOrderQty)) / multiple) * multiple) /
    scale
  );
}

export const targetAt = (item, projected) =>
  item?.targetStock && units(projected) <= units(item.minStock)
    ? item.targetStock
    : 0;

// An explicit target switches from fixed lots to a single top-up. A positive
// reorder quantity remains the opt-in, so adding pack sizes cannot start work.
export function reorderLot(item, projected) {
  if (!item?.reorderQty) return 0;
  const target = targetAt(item, projected);
  const gap = target
    ? (units(target) - units(projected)) / scale
    : item.reorderQty;
  return orderQuantity(item, gap);
}

export function replenishmentQuantity(item, projected) {
  const lot = units(reorderLot(item, projected));
  const gap = units(item.minStock) - units(projected);
  return lot > 0 && gap >= 0 ? ((Math.floor(gap / lot) + 1) * lot) / scale : 0;
}

// A linked order must wait for each whole lot it needs. For example, two
// pieces from a three-piece lot require materials for three. A separate lot
// that only protects the reorder point has no customer deadline. Purchasing
// and the confirmation preview still include those extra replenishment lots.
export function customerBuildQuantity(item, deficit) {
  const need = units(deficit);
  if (need <= 0) return 0;
  const lot = units(reorderLot(item, -deficit));
  return lot
    ? (Math.ceil(need / lot) * lot) / scale
    : orderQuantity(item, deficit);
}

// A manual build covers the deficit. Automatic replenishment can release
// whole additional batches until projected stock is above the reorder point.
// The net deficit here excludes the target, which the rule applies once.
export function buildQuantity(item, deficit, automatic = true) {
  if (automatic && item.reorderQty && item.made !== false)
    return replenishmentQuantity(item, -deficit);
  return orderQuantity(item, deficit + targetAt(item, -deficit));
}

// Drafts reduce only a proposed purchase. Check the target trigger against
// firm receipts, otherwise even a small draft could hide a large target gap.
export function purchaseQuantity(item, projected, drafts = 0) {
  if (!item.purchaseQty) return 0;
  const target = targetAt(item, projected);
  return target
    ? orderQuantity(item, target - projected - drafts)
    : replenishmentQuantity(
        { ...item, reorderQty: item.purchaseQty },
        projected + drafts,
      );
}

export const closed = (job) =>
  job.completedAt || job.cancelledAt || job.scrappedAt;

// Plans are replaceable claims. Recalculate after hard allocations, never
// write an issue or change on-hand stock to satisfy a plan.
function allocatePlans(state, totals) {
  const plans = (state.plannedOrders || []).filter(
    (p) => !p.releasedAt && !closed(p),
  );
  if (!plans.length) return;
  const free = new Map(
    (state.items || []).map((item) => [
      item.id,
      Math.max(0, units(item.onHand) - (totals.reserved.get(item.id) || 0)),
    ]),
  );
  // Soft reservations must not change what is available to an incoming
  // confirmed sale. Store a second balance for plan projections.
  const soft = new Map();
  for (const [id, pool] of totals.revisionStock)
    soft.set(id, {
      ...pool,
      sources: pool.sources.map((source) => ({ ...source })),
    });
  totals.softStock = soft;
  const rank = { p1: 0, p2: 1, standard: 2, filler: 3 };
  const coverage = customerCoverage(state, totals.allocations);
  const score = (p) =>
    coverage.has(p.id) ? 0 : p.buildReason === "stock" ? 2 : 1;
  const date = (p) =>
    coverage.get(p.id)?.[0].dueDate ||
    p.dueDate ||
    p.targetDate ||
    "9999-12-31";
  plans.sort(
    (a, b) =>
      score(a) - score(b) ||
      (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2) ||
      date(a).localeCompare(date(b)) ||
      (a.createdAt || "").localeCompare(b.createdAt || "") ||
      a.id.localeCompare(b.id),
  );
  function add(map, id, value) {
    map.set(id, (map.get(id) || 0) + value);
  }
  for (const plan of plans) {
    if (plan.stockId) add(totals.planned, plan.stockId, units(plan.quantity));
    const allocation = new Map();
    totals.planAllocations.set(plan.id, allocation);
    for (const line of plan.materials || []) {
      const id = line.stockId;
      const needed = units(line.required) - units(line.consumed);
      const held = claimStock(
        soft.get(id),
        line,
        Math.min(needed, free.get(id) || 0),
      );
      add(totals.required, id, needed);
      add(totals.softReserved, id, held);
      allocation.set(id, (units(allocation.get(id)) + held) / scale);
      free.set(id, (free.get(id) || 0) - held);
    }
  }
}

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

export function buildStockTotals(state, recordClaim) {
  const revisionStock = releasedStock(state),
    incoming = new Map(),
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
  if (recordClaim)
    for (const pool of revisionStock.values()) pool.recordClaim = recordClaim;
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
      const component = job.assembly?.components.find(
        (c) => c.stockId === line.stockId,
      );
      claimStock(
        revisionStock.get(line.stockId),
        component || line,
        units(line.reserved),
      );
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
    const linked = linkedReceipts(state);
    // Protect named builds before walking the general FIFO queue. Stock
    // corrections can limit the hold, but cannot create physical pieces.
    if (linked.size)
      for (const line of state.customerOrders.flatMap(orderStockLines)) {
        const key = line.allocationKey ?? line.id;
        if (!linked.has(key)) continue;
        const free = available.get(line.stockId) ?? 0;
        const held = claimStock(
          revisionStock.get(line.stockId),
          line,
          Math.min(linked.get(key), free),
          true,
        );
        linked.set(key, held);
        available.set(line.stockId, free - held);
      }
    for (const order of [...state.customerOrders].sort(
      (a, b) => a.sequence - b.sequence,
    )) {
      let sets = Infinity;
      for (const line of orderStockLines(order)) {
        const id = line.stockId;
        const open =
          units(line.quantity) - units(line.fulfilled) - units(line.cancelled);
        if (open <= 0) continue;
        const held = linked.get(line.allocationKey ?? order.id) || 0;
        const allocated =
          held +
          claimStock(
            revisionStock.get(id),
            line,
            Math.min(open - held, available.get(id) ?? 0),
          );
        add(customerDemand, id, open);
        add(customerReserved, id, allocated);
        add(reserved, id, allocated);
        available.set(id, (available.get(id) ?? 0) - allocated + held);
        allocations.set(line.allocationKey ?? order.id, allocated / scale);
        if (line.per)
          sets = Math.min(sets, Math.floor(allocated / units(line.per)));
      }
      // A shortage on one choice holds back only incomplete systems. The
      // other choices stay committed so a later order cannot take them.
      if (sets !== Infinity) allocations.set(order.id, sets);
    }
  }
  const totals = {
    revisionStock,
    incoming,
    ordered,
    producing,
    reserved,
    required,
    drafts,
    customerDemand,
    customerReserved,
    allocations,
    planned: new Map(),
    softReserved: new Map(),
    planAllocations: new Map(),
  };
  allocatePlans(state, totals);
  return totals;
}

export function stockPosition(state, item, totals = buildStockTotals(state)) {
  const inProduction = totals.producing.get(item.id) ?? 0;
  const incoming = totals.incoming.get(item.id) ?? 0;
  // Open requirements already include their reservations. Subtract each just once.
  const projected =
    units(item.onHand) -
    (totals.revisionStock?.get(item.id)?.held || 0) +
    incoming +
    (totals.planned.get(item.id) ?? 0) +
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
  const softReserved = totals.softReserved.get(item.id) ?? 0;
  const held = totals.revisionStock?.get(item.id)?.held || 0;
  return {
    ...position,
    onOrder: (totals.ordered.get(item.id) ?? 0) / scale,
    reserved: reserved / scale,
    hardReserved: reserved / scale,
    planned: (totals.planned.get(item.id) || 0) / scale,
    softReserved: softReserved / scale,
    ...(held && { qualityHeld: held / scale }),
    unallocated: (units(item.onHand) - held - reserved - softReserved) / scale,
    customerDemand: (totals.customerDemand.get(item.id) ?? 0) / scale,
    customerReserved: (totals.customerReserved.get(item.id) ?? 0) / scale,
    required: (totals.required.get(item.id) ?? 0) / scale,
    available: (units(item.onHand) - held - reserved) / scale,
    shortage: Math.max(0, -position.projected),
  };
}
