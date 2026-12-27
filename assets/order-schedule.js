// Compare promised dates as local calendar days. A UTC timestamp would
// mark a job overdue the evening before its due date in the US.
export function shopDate(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function dateStatus(job, today = shopDate()) {
  if (
    job.completedAt ||
    job.cancelledAt ||
    job.scrappedAt ||
    (job.recordType === "plannedWorkOrder" && job.releasedAt)
  )
    return "";
  if (job.dueDate && job.dueDate < today) return "Overdue";
  if (job.targetDate && job.targetDate < today) return "Past target";
  return "";
}

export function usesStock(order, stockId) {
  return (
    !!stockId &&
    (order.stockId === stockId ||
      !!order.configuration?.parts.some((part) => part.stockId === stockId))
  );
}

// Every unit sold by configuration consumes a fixed selection. Allocate each
// component in its own stock queue, but keep one customer order, promise and
// invoice. Only the allocation key is synthetic and never goes into storage.
export function orderStockLines(order) {
  if (order.serviceOnly) return [];
  if (!order.configuration) return [order];
  return order.configuration.parts.map(
    ({ stockId, quantity, unit, sku, name, partRevision }) => {
      // System quantities are whole. Multiplying scaled component quantities
      // preserves fractional requirements at the stock ledger's precision.
      const per = Math.round(quantity * 10000);
      return {
        id: order.id,
        allocationKey: order.id + "/" + stockId,
        sequence: order.sequence,
        source: order.source,
        reference: order.reference,
        dueDate: order.dueDate,
        priority: order.priority,
        stockId,
        unit,
        sku,
        partRevision,
        description: name,
        per: quantity,
        quantity: (per * order.quantity) / 10000,
        fulfilled: (per * order.fulfilled) / 10000,
        cancelled: (per * order.cancelled) / 10000,
      };
    },
  );
}

// Coverage is recalculated, never booked as a second customer reservation.
// A shipment, a cancellation or a new stock count can change which build
// is needed. The original reason for the build stays on its record.
export function customerCoverage(state, allocations) {
  const units = (n) => Math.round((n || 0) * 10000);
  const sales = (state.customerOrders || [])
    .flatMap(orderStockLines)
    .filter(
      (order) =>
        order.source === "customer" &&
        !order.serviceOnly &&
        units(order.quantity) >
          units(order.fulfilled) +
            units(order.cancelled) +
            units(allocations.get(order.allocationKey ?? order.id)),
    )
    .sort(
      (a, b) =>
        (a.dueDate || "9999").localeCompare(b.dueDate || "9999") ||
        a.sequence - b.sequence,
    );
  const coverage = new Map();
  if (!sales.length) return coverage;
  const planned = new Set(
    (state.plannedOrders || []).filter((row) => !row.releasedAt),
  );
  const jobs = [...(state.workOrders || []), ...planned]
    .filter(
      (job) =>
        job.stockId &&
        !job.completedAt &&
        !job.cancelledAt &&
        !job.scrappedAt &&
        job.buildReason !== "internal",
    )
    .sort(
      (a, b) =>
        Number(planned.has(a)) - Number(planned.has(b)) ||
        (a.createdAt || "").localeCompare(b.createdAt || "") ||
        a.id.localeCompare(b.id),
    );
  // Pop the oldest released work first. Indexing by stock and optional
  // customer keeps a large order list from rescanning every job per sale.
  const queues = new Map();
  for (const job of jobs.reverse()) {
    const key = job.stockId + "/" + (job.customerOrderId || "");
    const queue = queues.get(key) || [];
    queue.push({ id: job.id, remaining: units(job.quantity) });
    queues.set(key, queue);
  }
  for (const order of sales) {
    let need =
      units(order.quantity) -
      units(order.fulfilled) -
      units(order.cancelled) -
      units(allocations.get(order.allocationKey ?? order.id));
    if (need <= 0) continue;
    // Never silently redirect a job that names a different customer.
    for (const id of [order.id, ""]) {
      const queue = queues.get(order.stockId + "/" + id);
      while (need > 0 && queue?.length) {
        const job = queue.at(-1);
        const quantity = Math.min(need, job.remaining);
        const rows = coverage.get(job.id) || [];
        rows.push({
          customerOrderId: order.id,
          reference: order.reference,
          dueDate: order.dueDate || "",
          quantity: quantity / 10000,
        });
        coverage.set(job.id, rows);
        job.remaining -= quantity;
        if (!job.remaining) queue.pop();
        need -= quantity;
      }
    }
  }
  return coverage;
}
