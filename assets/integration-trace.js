// A test is evidence for one physical set of traced components. It is not
// a stock movement. Only shipment spends those labels and its sign-off.
export function passedTests(order) {
  if (!order.integration || order.cancelledAt || order.completedAt) return [];
  const shipped = new Set(order.history.flatMap((e) => e.integrationIds || []));
  return order.history.filter(
    (e) => e.testId && e.result === "pass" && !shipped.has(e.testId),
  );
}

export function tracedIntegration(state, order) {
  if (order.configuration?.kind !== "Assembly") return false;
  const parts = new Set(order.configuration.parts.map((p) => p.stockId));
  return (state.workOrders || []).some(
    (job) => parts.has(job.stockId) && job.completedAt && job.good && job.trace,
  );
}

// A failed system does not prove which component needs repair. Keep its
// serials with this order for a retest. Repeating a failed test must not
// reserve the same piece twice.
export function unresolvedTests(order) {
  const pending = new Map();
  for (const event of order.history || []) {
    if (!event.testId) continue;
    for (const pick of event.testedPicks)
      for (const serial of pick.serials) {
        const key = JSON.stringify([pick.stockId, serial]);
        if (event.result === "pass") pending.delete(key);
        else pending.set(key, { ...pick, quantity: 1, serials: [serial] });
      }
  }
  return [...pending.values()];
}

// Exclude passed serials from other orders and from the next integration
// test, but keep them in physical stock until shipped or cancelled.
export function* testedStock(state, stockId, exemptOrderId, retestOrderId) {
  for (const order of state.customerOrders || []) {
    if (
      order.id === exemptOrderId ||
      !order.integration ||
      order.completedAt ||
      order.cancelledAt
    )
      continue;
    if (order.id !== retestOrderId)
      for (const pick of unresolvedTests(order))
        if (pick.stockId === stockId) yield pick;
    for (const event of passedTests(order))
      for (const pick of event.testedPicks)
        if (pick.stockId === stockId) yield pick;
  }
}

// Existing unlabelled sign-offs remain valid for ordinary purchased sets.
// A prior count cannot prove that a particular traced component was tested.
export function passedCount(state, order) {
  return tracedIntegration(state, order)
    ? passedTests(order).length
    : (order.integration?.accepted ?? order.fulfilled) - order.fulfilled;
}
