import { matchesRelease } from "./revision-stock.js";
import { traceIssues } from "./trace-issues.js";
import { qualityHeld } from "./trace-quality.js";
import { testedStock } from "./integration-trace.js";
export { traceIssues };
import { linkedReceipts, orderStockLines } from "./order-schedule.js";
import { scale, units } from "./work-order-stock.js";

const key = (value) => value.normalize("NFKC").trim().toLowerCase();

// The same calculation drives the picker and the authoritative ledger check.
// Include an explicit no-label choice only for the physical balance in excess
// of all remaining traced output, e.g. opening stock or outside purchases.
export function shipmentChoices(state, order, quantity, mode = "ship") {
  const result = [];
  const linked = linkedReceipts(state);
  for (const line of orderStockLines(order)) {
    const { stockId } = line;
    const builds = (state.workOrders || []).filter(
      (job) =>
        job.stockId === stockId && job.completedAt && job.good && job.trace,
    );
    if (!builds.length) continue;
    const spent = new Map();
    const taken = new Set();
    for (const row of traceIssues(state, stockId)) {
      const id = row.sourceWorkOrderId;
      spent.set(id, (spent.get(id) || 0) + units(row.quantity));
      for (const serial of row.serials || []) taken.add(key(serial));
    }
    const item = state.items.find((row) => row.id === stockId);
    const tested = new Map();
    for (const row of testedStock(
      state,
      stockId,
      mode === "ship" ? order.id : null,
      mode === "test" ? order.id : null,
    )) {
      const id = row.sourceWorkOrderId;
      tested.set(id, (tested.get(id) || 0) + units(row.quantity));
      for (const serial of row.serials || []) taken.add(key(serial));
    }
    let other = units(item.onHand);
    const sources = [];
    for (const job of builds) {
      const available = units(job.good) - (spent.get(job.id) || 0);
      if (available <= 0) continue;
      other -= available;
      const owner = job.customerOrderId;
      const reservedKey = linked.has(owner) ? owner : owner + "/" + stockId;
      const held = Math.min(available, linked.get(reservedKey) || 0);
      linked.set(reservedKey, (linked.get(reservedKey) || 0) - held);
      const serials = job.trace.serials.filter(
        (serial) =>
          !taken.has(key(serial)) &&
          (mode === "adjust" || !qualityHeld(job, serial)),
      );
      // A hold reduces pickable quantity, never the physical balance. Treating
      // the difference as outside stock would defeat the same check.
      if (mode !== "adjust" && !job.trace.serials.length && qualityHeld(job))
        continue;
      const free = Math.min(
        available - (tested.get(job.id) || 0),
        available - (owner === order.id ? 0 : held),
      );
      const max = job.trace.serials.length
        ? Math.min(serials.length, free / scale)
        : free / scale;
      if (max <= 0 || !matchesRelease(line, job)) continue;
      sources.push({
        sourceWorkOrderId: job.id,
        number: job.number,
        lot: job.trace.lot,
        serials,
        max,
      });
    }
    if (other < 0) sources.length = 0;
    other -= tested.get("") || 0;
    if (other > 0)
      sources.push({ sourceWorkOrderId: "", serials: [], max: other / scale });
    const required = line.per ? (units(line.per) * quantity) / scale : quantity;
    const all =
      sources.reduce((n, s) => n + units(s.max), 0) === units(required);
    // Only infer labels when the physical choice is unambiguous.
    for (const source of sources) {
      const count = all ? source.max : sources.length === 1 ? required : 0;
      source.initial =
        source.serials.length && source.serials.length !== count ? 0 : count;
      if (
        !source.sourceWorkOrderId &&
        item.traceWithdrawals?.length &&
        mode !== "adjust"
      )
        source.initial = 0;
    }
    result.push({ stockId, sku: item.sku, required, sources });
  }
  return result;
}
